/**
 * Naming conventions: Plegt-Vos's, on top of Mendix's best practices
 * (https://docs.mendix.com/refguide/naming-convention-best-practices/).
 */

export type DocumentKind = "microflow" | "nanoflow" | "page" | "snippet" | "documentTemplate" | "scheduledEvent" | "constant";

export interface NameIssue {
    /** What the issue is about: the document's name, a variable or parameter in a flow, or a constant's value. */
    target: "document" | "variable" | "parameter" | "value";
    /** The current name. */
    name: string;
    message: string;
    /** A name that follows the convention, when one can be worked out. */
    suggestion?: string;
    /**
     * Whether MxLint may rename it: only variables. Documents are renamed in Studio Pro (F2 in the App Explorer), which
     * updates everything that uses them; the extension API cannot. Parameters are used by callers, and constants are
     * changed with the lead developer.
     */
    renamable: boolean;
}

/** Microflow and nanoflow prefixes: Plegt-Vos's, plus the other ones from Mendix's best practices. */
export const FLOW_PREFIXES = [
    "ACT", "SUB", "DSS", "DSL", "FOC", "VAL", "OCH", "OEN", "OLE",
    "BCO", "ACO", "BCR", "ACR", "BDE", "ADE", "BRO", "ARO", "CAL",
    "SE", "SCE", "ASU", "BSD", "HCH", "WFA", "WFS", "WFC",
    "CWS", "CRS", "PWS", "PRS", "POS", "DCM", "TEST", "UT"
];
/** Names Mendix uses for startup, shutdown and health check flows, which have no prefix. */
const FIXED_FLOW_NAMES = ["AfterStartUp", "BeforeShutDown", "HealthCheck"];

export const PAGE_SUFFIXES = ["_Overview", "_New", "_Edit", "_NewEdit", "_View", "_Select", "_MultiSelect", "_Tooltip", "_Workflow"];

/** Prefix required per document kind, with prefixes that mean the same and are replaced by it. */
const DOCUMENT_PREFIXES: Partial<Record<DocumentKind, { prefix: string; replaces: string[] }>> = {
    snippet: { prefix: "SN", replaces: ["SNIP", "Snippet"] },
    documentTemplate: { prefix: "DT", replaces: [] },
    scheduledEvent: { prefix: "SE", replaces: ["SCE"] }
};

export interface DocumentFacts {
    /** For flows: whether it returns a list (true), one object (false), or neither (undefined). */
    returnsList?: boolean;
    /** For constants: the default value. */
    defaultValue?: string;
}

export function checkDocumentName(kind: DocumentKind, name: string, facts: DocumentFacts = {}): NameIssue[] {
    switch (kind) {
        case "microflow":
        case "nanoflow":
            return checkFlowName(name, facts.returnsList);
        case "page":
            return checkPageName(name);
        case "constant":
            return checkConstant(name, facts.defaultValue);
        default: {
            const rule = DOCUMENT_PREFIXES[kind];
            return rule ? checkPrefix(name, rule.prefix, rule.replaces) : [];
        }
    }
}

/** `{Prefix}_{Entity}_{Purpose}`, with a known prefix in capitals. */
function checkFlowName(name: string, returnsList?: boolean): NameIssue[] {
    if (FIXED_FLOW_NAMES.includes(name)) return [];
    const separator = name.indexOf("_");
    const prefix = separator > 0 ? name.slice(0, separator) : "";
    const rest = name.slice(separator + 1);
    const issue = (message: string, suggestion?: string): NameIssue[] => [{ target: "document", name, message, suggestion, renamable: false }];
    if (!prefix) return issue("Start with a prefix that says how the flow is used, such as ACT_, SUB_ or DSS_: {Prefix}_{Entity}_{Purpose}.");

    const upper = prefix.toUpperCase();
    const dataSource = returnsList === undefined ? undefined : returnsList ? "DSL" : "DSS";
    if (upper === "IVK") return issue("IVK_ is the old prefix for flows behind buttons and menu items; use ACT_.", `ACT_${rest}`);
    if (upper === "DS") return issue("Data source flows use DSS_ (one object) or DSL_ (a list).", dataSource && `${dataSource}_${rest}`);
    if (!FLOW_PREFIXES.includes(upper)) {
        return issue(`"${prefix}_" is not a known prefix. Use one of ${FLOW_PREFIXES.slice(0, 9).join("_, ")}_ or another from the conventions.`);
    }
    if ((upper === "DSS" || upper === "DSL") && dataSource && upper !== dataSource) {
        return issue(`This data source returns ${returnsList ? "a list" : "one object"}, so its prefix is ${dataSource}_.`, `${dataSource}_${rest}`);
    }
    if (prefix !== upper) return issue(`Write the prefix in capitals: ${upper}_.`, `${upper}_${rest}`);
    if (!rest) return issue(`Add the entity and purpose after the prefix: ${upper}_{Entity}_{Purpose}.`);
    return [];
}

/** Where a flow is used. */
export interface FlowUsage {
    /** From a button, menu item or other widget action (not an input's on change, enter or leave event). */
    uiAction: boolean;
    /** Called from another microflow or nanoflow. */
    subflow: boolean;
    /** Run by a scheduled event. */
    scheduledEvent: boolean;
    /** Anything else: a data source, an input event, an entity event, a service... */
    other: boolean;
}

/**
 * The prefix that follows from where the flow is used, in this order: SE_ when a scheduled event runs it (SE_ wins
 * over ACT_ and SUB_); for flows named ACT_, IVK_ or SUB_, ACT_ when a button or menu item runs it (ACT_ wins over
 * SUB_) and SUB_ when only other flows call it. A flow also used for anything else is left alone.
 */
export function checkFlowUsage(name: string, usage: FlowUsage): NameIssue[] {
    const separator = name.indexOf("_");
    const prefix = name.slice(0, Math.max(separator, 0)).toUpperCase();
    const known = FLOW_PREFIXES.includes(prefix) || prefix === "IVK" || prefix === "DS";
    const rest = known ? name.slice(separator + 1) : name;
    const issue = (message: string, suggestion: string): NameIssue[] => [{ target: "document", name, message, suggestion, renamable: false }];
    if (usage.scheduledEvent && !usage.other && prefix !== "SE" && prefix !== "SCE") {
        return issue("A scheduled event runs this flow, so its prefix is SE_ (SE_ wins over ACT_ and SUB_).", `SE_${rest}`);
    }
    if ((prefix === "ACT" || prefix === "IVK") && usage.subflow && !usage.uiAction && !usage.other) {
        return issue("Only other flows call this flow, no button or menu item, so its prefix is SUB_. Keep ACT_ if the Navigation uses it (home page or navigation menu): MxLint cannot see the Navigation.", `SUB_${rest}`);
    }
    if (prefix === "SUB" && usage.uiAction) return issue("A button or menu item runs this flow, so its prefix is ACT_ (ACT_ wins over SUB_).", `ACT_${rest}`);
    return [];
}

/** Pages end with what they do: a suffix such as _Overview or _NewEdit, though any suffix is accepted. */
function checkPageName(name: string): NameIssue[] {
    if (/_[A-Za-z0-9]+$/.test(name)) return [];
    return [
        {
            target: "document",
            name,
            message: `End the name with what the page does, such as ${PAGE_SUFFIXES.slice(0, 5).join(", ")} or ${PAGE_SUFFIXES[5]}.`,
            renamable: false
        }
    ];
}

function checkPrefix(name: string, prefix: string, replaces: string[]): NameIssue[] {
    if (name.startsWith(`${prefix}_`)) return [];
    const old = [prefix, ...replaces].find(p => name.toLowerCase().startsWith(`${p.toLowerCase()}_`));
    const suggestion = `${prefix}_${old ? name.slice(old.length + 1) : name}`;
    return [{ target: "document", name, message: `Start the name with ${prefix}_.`, suggestion, renamable: false }];
}

/** URL constants never end with '/'. Constants are only reported: changing them is up to the lead developer. */
function checkConstant(name: string, defaultValue = ""): NameIssue[] {
    const isUrl = /url/i.test(name) || /^https?:\/\//i.test(defaultValue);
    if (!isUrl || !defaultValue.endsWith("/")) return [];
    return [
        {
            target: "value",
            name,
            message: "This URL's default value ends with '/'. Remove it, after checking with the lead developer, and check the values in each configuration too.",
            renamable: false
        }
    ];
}

export interface FlowVariable {
    name: string;
    /** The type as Studio Pro writes it under an activity ("Order", "List of Order", "String", ...), if known. */
    type?: string | null;
    parameter: boolean;
    /** A loop's iterator variable: not checked, but its name is taken. */
    iterator?: boolean;
}

/** Type names that are not entities (see `typeText`). */
const NON_ENTITY_TYPES = ["Binary", "Boolean", "Decimal", "Empty", "Float", "String"];

function entityOf(type: string | null | undefined): { entity: string; list: boolean } | undefined {
    if (!type) return undefined;
    const list = type.startsWith("List of ");
    const entity = list ? type.slice("List of ".length) : type;
    return /^\w+$/.test(entity) && !NON_ENTITY_TYPES.includes(entity) ? { entity, list } : undefined;
}

/**
 * Object and list variables start with their entity, optionally followed by "List", then "_Purpose" when there are
 * more of them (unless `entityFirst` is off). No variable ends with a number (Order2): it is named after its purpose
 * instead.
 */
export function checkVariables(variables: FlowVariable[], entityFirst = true): NameIssue[] {
    const issues: NameIssue[] = [];
    const names = new Set(variables.map(v => v.name));
    const seen = new Set<string>();
    for (const variable of variables) {
        if (seen.has(variable.name) || variable.iterator) continue;
        seen.add(variable.name);
        const target = variable.parameter ? "parameter" : "variable";
        const renamable = !variable.parameter;
        const object = entityFirst ? entityOf(variable.type) : undefined;
        const endsWithNumber = /(^|\D)\d$/.test(variable.name); // Order2, not Base64
        if (!object) {
            if (endsWithNumber) issues.push({ target, name: variable.name, message: "Name the variable after its purpose instead of numbering it.", renamable });
            continue;
        }
        const pattern = new RegExp(`^${object.entity}(List)?(_\\w+)?$`);
        if (pattern.test(variable.name) && !endsWithNumber) continue;
        const base = object.entity + (object.list ? "List" : "");
        const message = endsWithNumber
            ? `Name the variable after its purpose instead of numbering it: ${base}_{Purpose}.`
            : `Start the name with the entity: ${base}, or ${base}_{Purpose} when there are more.`;
        issues.push({ target, name: variable.name, message, suggestion: suggestVariableName(variable.name, object.entity, base, names), renamable });
    }
    return issues;
}

function suggestVariableName(name: string, entity: string, base: string, taken: Set<string>): string | undefined {
    let purpose = name.replace(/\d$/, "");
    // The entity as named in the variable: in full, or without its own prefix (EngineeringFile for DH_EngineeringFile).
    const named = [entity, entity.slice(entity.indexOf("_") + 1)].find(e => purpose.toLowerCase().includes(e.toLowerCase()));
    if (named) {
        const at = purpose.toLowerCase().indexOf(named.toLowerCase());
        purpose = purpose.slice(0, at) + "_" + purpose.slice(at + named.length).replace(/^(List|s)(?![a-z])/, "");
    }
    purpose = purpose.replace(/_+/g, "_").replace(/^_|_$/g, "");
    const suggestion = purpose ? `${base}_${purpose[0].toUpperCase()}${purpose.slice(1)}` : base;
    return suggestion !== name && !taken.has(suggestion) ? suggestion : undefined;
}

/** Keys that hold a variable's name as is (outputVariableName, listVariableName, workflowVariable, ...). */
const VARIABLE_KEY = /(VariableName|Variable)$|^variableName/;
/** Texts that are not expressions, where "$Order" is just text. */
const TEXT_KEYS = ["$ID", "$Type", "name", "caption", "documentation", "text"];

/**
 * Renames a variable throughout a flow: where it is created, and wherever it is used (properties naming it, and
 * `$Name` in expressions and XPath, outside string literals).
 */
export function renameVariable(node: unknown, from: string, to: string): void {
    if (Array.isArray(node)) {
        node.forEach(item => renameVariable(item, from, to));
        return;
    }
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    for (const key of Object.keys(record)) {
        const value = record[key];
        if (typeof value === "string") {
            if (VARIABLE_KEY.test(key)) {
                if (value === from) record[key] = to;
            } else if (!TEXT_KEYS.includes(key) && value.includes(`$${from}`)) {
                record[key] = renameInExpression(value, from, to);
            }
        } else {
            renameVariable(value, from, to);
        }
    }
}

export function renameInExpression(expression: string, from: string, to: string): string {
    const pattern = new RegExp(`\\$${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`, "g");
    // Odd parts are string literals ('it''s' is two literals in a row, which stays correct).
    return expression
        .split(/('[^']*')/)
        .map((part, i) => (i % 2 === 1 ? part : part.replace(pattern, () => `$${to}`)))
        .join("");
}
