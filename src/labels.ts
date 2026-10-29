import type { CodeActions, DataTypes, Microflows, StudioProApi } from "@mendix/extensions-api";
import { endEventLabelName, FlowDocument, MfObject, VariableLabel, variableName } from "./core/graph";

/**
 * Works out the label Studio Pro shows under each activity: the variable name and its type, written the way Studio Pro
 * writes it ("Order", "List of Order", "Integer/Long", ...). When a type cannot be determined, the longest likely text
 * is used, so arrows come out slightly long rather than letting labels overlap; `guess: false` leaves it unknown
 * instead (for naming, which needs the actual type).
 */
export async function buildLabels(api: StudioProApi, doc: FlowDocument, { guess = true } = {}): Promise<Map<string, VariableLabel>> {
    const studioPro = remembering(api);
    const activities: Microflows.ActionActivity[] = [];
    const loops: Microflows.LoopedActivity[] = [];
    const variables = new Map<string, string | null | undefined>();
    const collect = (objects: MfObject[]) => {
        for (const obj of objects) {
            if (obj.$Type === "Microflows$ActionActivity") activities.push(obj);
            if (obj.$Type === "Microflows$MicroflowParameterObject") variables.set(obj.name, typeText(obj.variableType));
            if (obj.$Type === "Microflows$LoopedActivity") {
                loops.push(obj);
                collect(obj.objectCollection.objects);
            }
        }
    };
    collect(doc.objectCollection.objects);

    const labels = new Map<string, VariableLabel>();
    // An end event that returns something shows the return value and the flow's return type.
    const returnType = doc.microflowReturnType ? typeText(doc.microflowReturnType) : null;
    if (returnType !== null) {
        for (const obj of doc.objectCollection.objects) {
            const name = obj.$Type === "Microflows$EndEvent" ? endEventLabelName(obj, doc.microflowReturnType) : undefined;
            if (name) labels.set(obj.$ID, { name, type: returnType });
        }
    }
    // A loop over a list shows its iterator variable inside the loop, typed as one element of the list.
    const resolveLoops = () => {
        for (const loop of loops) {
            if (loop.loopSource.$Type !== "Microflows$IterableList") continue;
            const list = variables.get(loop.loopSource.listVariableName);
            const type = list?.startsWith("List of ") ? list.slice("List of ".length) : undefined;
            labels.set(loop.$ID, { name: loop.loopSource.variableName, type });
            if (type !== undefined) variables.set(loop.loopSource.variableName, type);
        }
    };
    // Some types depend on other variables (a list operation on a list made earlier, a retrieve from a loop's
    // iterator), and the model need not list activities in flow order, so resolve in a few passes. Guesses come last,
    // so they never stand in for a type a later pass would find.
    // Each pass looks up its activities' types at once (calls to Studio Pro), so a type that depends on another one
    // made in the same pass is found in the next.
    const passes = 6;
    for (let pass = 0; pass < passes; pass++) {
        const lastPass = pass === passes - 1;
        if (lastPass && !guess) break;
        resolveLoops();
        const open = activities.filter(a => variableName(a) !== undefined && labels.get(a.$ID)?.type === undefined);
        if (open.length === 0 && !lastPass) continue;
        const types = await Promise.all(open.map(a => activityType(studioPro, a.action!, variables, lastPass)));
        open.forEach((activity, i) => {
            const name = variableName(activity)!;
            labels.set(activity.$ID, { name, type: types[i] });
            if (types[i] !== undefined) variables.set(name, types[i]);
        });
    }
    resolveLoops();
    return labels;
}

/**
 * The model lookups labels need, each done once per call of buildLabels: the same called microflow or domain model is
 * often needed for several activities, and in every pass.
 */
function remembering(studioPro: StudioProApi): StudioProApi {
    const done = new Map<string, Promise<unknown>>();
    const once = <T>(key: string, load: () => Promise<T>): Promise<T> => {
        if (!done.has(key)) done.set(key, load());
        return done.get(key) as Promise<T>;
    };
    const model = studioPro.app.model;
    const resolver = (prefix: string, api: { resolve: (type: never, name: string) => Promise<unknown> }) => ({
        resolve: (type: string, name: string) => once(`${prefix}:${name}`, () => api.resolve(type as never, name))
    });
    return {
        app: {
            model: {
                microflows: resolver("microflow", model.microflows),
                nanoflows: resolver("nanoflow", model.nanoflows),
                javaActions: resolver("javaAction", model.javaActions),
                javaScriptActions: resolver("javaScriptAction", model.javaScriptActions),
                domainModels: { getDomainModel: (module: string) => once(`domainModel:${module}`, () => model.domainModels.getDomainModel(module)) }
            }
        }
    } as unknown as StudioProApi;
}

async function activityType(
    studioPro: StudioProApi,
    action: Microflows.MicroflowAction,
    variables: Map<string, string | null | undefined>,
    guess: boolean
): Promise<string | null | undefined> {
    try {
        switch (action.$Type) {
            case "Microflows$CreateObjectAction":
                return baseName(action.entity);
            case "Microflows$CreateListAction":
                return `List of ${baseName(action.entity)}`;
            case "Microflows$CreateVariableAction":
                return typeText(action.variableType);
            case "Microflows$RetrieveAction":
                return retrieveType(studioPro, action, variables, guess);
            case "Microflows$AggregateListAction":
                if (action.aggregateFunction === "All" || action.aggregateFunction === "Any") return "Boolean";
                if (action.aggregateFunction === "Reduce") return typeText(action.reduceReturnDataType);
                return "Integer/Long"; // Count; sums and averages are Decimal or Integer/Long, the longer one is assumed
            case "Microflows$ListOperationAction":
                return listOperationType(action, variables);
            case "Microflows$MicroflowCallAction": {
                const callee = action.microflowCall.microflow;
                const microflow = callee ? await studioPro.app.model.microflows.resolve<Microflows.Microflow>("Microflows$Microflow", callee) : null;
                return microflow ? typeText(microflow.microflowReturnType) : undefined;
            }
            case "Microflows$NanoflowCallAction": {
                const callee = action.nanoflowCall.nanoflow;
                const nanoflow = callee ? await studioPro.app.model.nanoflows.resolve<Microflows.Nanoflow>("Microflows$Nanoflow", callee) : null;
                return nanoflow ? typeText(nanoflow.microflowReturnType) : undefined;
            }
            case "Microflows$JavaActionCallAction": {
                const javaAction = action.javaAction ? await studioPro.app.model.javaActions.resolve<CodeActions.CodeAction>("JavaActions$JavaAction", action.javaAction) : null;
                return javaAction ? codeActionTypeText(javaAction.actionReturnType) : undefined;
            }
            case "Microflows$JavaScriptActionCallAction": {
                const jsAction = action.javaScriptAction
                    ? await studioPro.app.model.javaScriptActions.resolve<CodeActions.CodeAction>("JavaScriptActions$JavaScriptAction", action.javaScriptAction)
                    : null;
                return jsAction ? codeActionTypeText(jsAction.actionReturnType) : undefined;
            }
            default:
                return undefined;
        }
    } catch (error) {
        console.error("MxLint: could not determine a variable type.", error);
        return undefined;
    }
}

async function retrieveType(
    studioPro: StudioProApi,
    action: Microflows.RetrieveAction,
    variables: Map<string, string | null | undefined>,
    guess: boolean
): Promise<string | undefined> {
    const source = action.retrieveSource;
    if (source.$Type === "Microflows$DatabaseRetrieveSource") {
        const single = source.range.$Type === "Microflows$ConstantRange" && source.range.singleObject;
        return single ? baseName(source.entity) : `List of ${baseName(source.entity)}`;
    }
    if (!source.association) return undefined;
    const [module, name] = source.association.split(".");
    const domainModel = await studioPro.app.model.domainModels.getDomainModel(module);
    const association = [...(domainModel?.associations ?? []), ...(domainModel?.crossAssociations ?? [])].find(a => a.name === name);
    if (!domainModel || !association) return undefined;

    // Association ends refer to entities by ID (a cross-module child by qualified name).
    const entityName = (ref: string) => domainModel.entities.find(e => e.$ID === ref)?.name ?? baseName(ref);
    const parent = entityName(association.parent);
    const child = entityName(association.child);
    // From the owner (parent) side a reference gives one object; from the other side, or over a reference set, a list.
    const start = variables.get(source.startVariableName);
    if (start === parent) return association.type === "Reference" ? child : `List of ${child}`;
    if (start === child) return `List of ${parent}`;
    // Start object unknown: assume the longest text.
    if (!guess) return undefined;
    return `List of ${[parent, child].sort((a, b) => b.length - a.length)[0]}`;
}

function listOperationType(action: Microflows.ListOperationAction, variables: Map<string, string | null | undefined>): string | undefined {
    const operation = action.operation;
    if (operation.$Type === "Microflows$Contains" || operation.$Type === "Microflows$ListEquals") return "Boolean";
    const input = variables.get(operation.listVariableName);
    if (!input || !input.startsWith("List of ")) return undefined;
    const single = ["Microflows$Head", "Microflows$Find", "Microflows$FindByExpression"].includes(operation.$Type);
    return single ? input.slice("List of ".length) : input;
}

/** Studio Pro's way of writing a type under an activity. */
export function typeText(type: DataTypes.DataType): string | null | undefined {
    switch (type.$Type) {
        case "DataTypes$ObjectType":
            return baseName(type.entity);
        case "DataTypes$ListType":
            return `List of ${baseName(type.entity)}`;
        case "DataTypes$EnumerationType":
            return `Enumeration ${type.enumeration}`;
        case "DataTypes$VoidType":
            return null;
        default:
            return PRIMITIVES[type.$Type.split("$")[1]];
    }
}

function codeActionTypeText(type: CodeActions.Type): string | null | undefined {
    switch (type.$Type) {
        case "CodeActions$ConcreteEntityType":
            return baseName(type.entity);
        case "CodeActions$ListType":
            return type.parameter.$Type === "CodeActions$ConcreteEntityType" ? `List of ${baseName(type.parameter.entity)}` : undefined;
        case "CodeActions$EnumerationType":
            return `Enumeration ${type.enumeration}`;
        case "CodeActions$VoidType":
            return null;
        default:
            return PRIMITIVES[type.$Type.split("$")[1]];
    }
}

const PRIMITIVES: Record<string, string> = {
    BinaryType: "Binary",
    BooleanType: "Boolean",
    DateTimeType: "Date and time",
    DecimalType: "Decimal",
    EmptyType: "Empty",
    FloatType: "Float",
    IntegerType: "Integer/Long",
    StringType: "String",
    UnknownType: "(Not set)"
};

function baseName(qualifiedName: string | null | undefined): string {
    return qualifiedName?.split(".").pop() ?? "";
}
