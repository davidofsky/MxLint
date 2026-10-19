import type { Microflows, Projects, StudioProApi } from "@mendix/extensions-api";
import { MfObject, variableName } from "./core/graph";
import { checkDocumentName, checkFlowUsage, checkVariables, DocumentKind, FlowVariable, NameIssue, renameVariable } from "./core/naming";
import { buildLabels, typeText } from "./labels";
import { loadSettings } from "./studio";
import { findFlowUsage } from "./usages";

const KINDS: Record<string, DocumentKind> = {
    "Microflows$Microflow": "microflow",
    "Microflows$Nanoflow": "nanoflow",
    "Pages$Page": "page",
    "Pages$Snippet": "snippet",
    "DocumentTemplates$DocumentTemplate": "documentTemplate",
    "ScheduledEvents$ScheduledEvent": "scheduledEvent",
    "Constants$Constant": "constant"
};

/** A document as far as naming goes: every kind we check has a name, flows have more. */
type NamedDocument = Projects.Document & Partial<Microflows.MicroflowBase> & { defaultValue?: string };

function access(studioPro: StudioProApi, kind: DocumentKind) {
    const model = studioPro.app.model;
    return {
        microflow: model.microflows,
        nanoflow: model.nanoflows,
        page: model.pages,
        snippet: model.snippets,
        documentTemplate: model.documentTemplates,
        scheduledEvent: model.scheduledEvents,
        constant: model.constants
    }[kind];
}

export interface NamingReport {
    documentId: string;
    documentType: string;
    documentName: string;
    moduleName: string | null;
    issues: NameIssue[];
    /** Why nothing was checked. */
    note?: string;
}

/** Checks the names of the document open in the editor, and for a flow the names of its variables and parameters. */
export async function checkActiveDocumentNames(studioPro: StudioProApi): Promise<NamingReport | "no-document"> {
    const active = await studioPro.ui.editors.getActiveDocument();
    if (!active?.documentType) return "no-document";
    const report: NamingReport = {
        documentId: active.documentId,
        documentType: active.documentType,
        documentName: active.documentName ?? "",
        moduleName: active.moduleName,
        issues: []
    };
    const kind = KINDS[active.documentType];
    if (!kind) return { ...report, note: "MxLint checks the names of microflows, nanoflows, pages, snippets, document templates, scheduled events and constants." };
    const module = active.moduleName ? await studioPro.app.model.modules.getModule(active.moduleName) : null;
    if (module?.fromAppStore) return { ...report, note: "This document is in a Marketplace module, so its names are left as they are." };

    const doc = await load(studioPro, kind, active.documentId);
    if (!doc) return "no-document";
    report.documentName = doc.name;
    const returnType = doc.microflowReturnType?.$Type;
    const returnsList = returnType === "DataTypes$ListType" ? true : returnType === "DataTypes$ObjectType" ? false : undefined;
    report.issues = checkDocumentName(kind, doc.name, { returnsList, defaultValue: doc.defaultValue });
    if ((kind === "microflow" || kind === "nanoflow") && active.moduleName) {
        // Where it is used decides the prefix (SE_, ACT_ or SUB_), over what the name alone says.
        const usage = checkFlowUsage(doc.name, await findFlowUsage(studioPro, `${active.moduleName}.${doc.name}`));
        if (usage.length > 0) report.issues = usage;
    }
    if (kind === "microflow" || kind === "nanoflow") {
        const { entityFirstVariables } = await loadSettings(studioPro);
        report.issues.push(...checkVariables(await flowVariables(studioPro, doc as Microflows.MicroflowBase), entityFirstVariables));
    }
    return report;
}

async function load(studioPro: StudioProApi, kind: DocumentKind, id: string): Promise<NamedDocument | null> {
    const type = Object.keys(KINDS).find(t => KINDS[t] === kind)!;
    return (await access(studioPro, kind).load(type as never, id)) as NamedDocument | null;
}

/** The flow's parameters, and the variables its activities and loops create, with their types. */
async function flowVariables(studioPro: StudioProApi, doc: Microflows.MicroflowBase): Promise<FlowVariable[]> {
    const labels = await buildLabels(studioPro, doc as never, { guess: false });
    const variables: FlowVariable[] = [];
    const collect = (objects: MfObject[]) => {
        for (const obj of objects) {
            if (obj.$Type === "Microflows$MicroflowParameterObject") variables.push({ name: obj.name, type: typeText(obj.variableType), parameter: true });
            if (obj.$Type === "Microflows$LoopedActivity") {
                if (obj.loopSource.$Type === "Microflows$IterableList") {
                    variables.push({ name: obj.loopSource.variableName, type: labels.get(obj.$ID)?.type, parameter: false, iterator: true });
                }
                collect(obj.objectCollection.objects);
            }
            const name = variableName(obj);
            if (name) variables.push({ name, type: labels.get(obj.$ID)?.type, parameter: false });
        }
    };
    collect(doc.objectCollection.objects);
    return variables;
}

const VALID_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Renames a variable in the flow, and its uses there (variables are not visible outside the flow). Returns an error
 * message when the rename is not possible. Documents are not renamed here: saving a new name through the extension
 * API skips Studio Pro's rename, so the App Explorer and the places using the document would keep the old name.
 */
export async function rename(studioPro: StudioProApi, report: NamingReport, issue: NameIssue, newName: string): Promise<string | undefined> {
    if (!issue.renamable || issue.target !== "variable") return "MxLint does not rename this.";
    if (!VALID_NAME.test(newName)) return "Use only letters, digits and underscores, not starting with a digit.";
    if (newName === issue.name) return "That is the current name.";
    const kind = KINDS[report.documentType];
    const doc = await load(studioPro, kind, report.documentId);
    if (!doc) return "The document is no longer there.";
    const variables = await flowVariables(studioPro, doc as Microflows.MicroflowBase);
    if (variables.some(v => v.name === newName)) return `This flow already has a variable named ${newName}.`;
    renameVariable(doc.objectCollection, issue.name, newName);
    renameVariable(doc.flows, issue.name, newName);
    try {
        await access(studioPro, kind).save(doc);
        return undefined;
    } catch (error) {
        console.error(`MxLint could not rename ${issue.name}.`, error);
        return `Could not rename: ${String(error)}`;
    }
}
