import type { StudioProApi } from "@mendix/extensions-api";
import { FlowUsage } from "./core/naming";

/** How a document refers to a microflow or nanoflow. */
type UsageKind = keyof FlowUsage;
interface Reference {
    flow: string;
    kind: UsageKind;
}

/** References per document, kept between checks; a document that changes is read again. */
const cache = new Map<string, Reference[]>();
let listening = false;

/** Documents that can refer to a flow. Navigation is missing: the extension API cannot read it. */
function sources(studioPro: StudioProApi) {
    const m = studioPro.app.model;
    return [
        m.pages, m.snippets, m.layouts, m.menuDocuments, m.microflows, m.nanoflows, m.domainModels, m.scheduledEvents,
        m.workflows, m.publishedRestServices, m.publishedWebServices, m.rules
    ];
}

/** Where the flow with this qualified name is used: from buttons and menus, from other flows, or otherwise. */
export async function findFlowUsage(studioPro: StudioProApi, qualifiedName: string): Promise<FlowUsage> {
    if (!listening) {
        listening = true;
        studioPro.app.projectChanges.addEventListener("documentsChanged", ({ documents }) => documents.forEach(d => cache.delete(d.documentId)));
    }
    const usage: FlowUsage = { uiAction: false, subflow: false, scheduledEvent: false, other: false };
    for (const source of sources(studioPro)) {
        const infos = await source.getUnitsInfo();
        const missing = new Set(infos.filter(info => !cache.has(info.$ID)).map(info => info.$ID));
        if (missing.size > 0) {
            for (const unit of await source.loadAll(info => missing.has(info.$ID), missing.size)) cache.set(unit.$ID, references(unit));
        }
        for (const info of infos) {
            for (const reference of cache.get(info.$ID) ?? []) if (reference.flow === qualifiedName) usage[reference.kind] = true;
        }
    }
    return usage;
}

const UI_ACTIONS = ["Pages$MicroflowClientAction", "Pages$NanoflowClientAction"];
const INPUT_EVENTS = ["onChangeAction", "onEnterAction", "onLeaveAction"];
const FLOW_CALLS = ["Microflows$MicroflowCallAction", "Microflows$NanoflowCallAction"];
const SCHEDULED_EVENT = "ScheduledEvents$ScheduledEvent";

/** Every reference to a flow in a document (its `microflow` and `nanoflow` properties), with how it is used. */
function references(unit: unknown): Reference[] {
    const found: Reference[] = [];
    // `chain` holds each enclosing object's $Type and the property it sits in, outermost first.
    const walk = (node: unknown, key: string, chain: Link[]) => {
        if (Array.isArray(node)) return node.forEach(item => walk(item, key, chain));
        if (!node || typeof node !== "object") return;
        const record = node as Record<string, unknown>;
        const inner = [...chain, { type: record.$Type as string | undefined, key }];
        for (const [property, value] of Object.entries(record)) {
            if ((property === "microflow" || property === "nanoflow") && typeof value === "string" && value) {
                found.push({ flow: value, kind: kindOf(inner) });
            } else {
                walk(value, property, inner);
            }
        }
    };
    walk(unit, "", []);
    return found;
}

interface Link {
    type?: string;
    key: string;
}

/** The innermost flow call or client action decides: a button or menu item, an input's event, or a call from a flow. */
function kindOf(chain: Link[]): UsageKind {
    for (let i = chain.length - 1; i >= 0; i--) {
        const { type = "", key } = chain[i];
        if (FLOW_CALLS.includes(type)) return "subflow";
        if (type === SCHEDULED_EVENT) return "scheduledEvent";
        if (UI_ACTIONS.includes(type)) return INPUT_EVENTS.includes(key) ? "other" : "uiAction";
    }
    return "other";
}
