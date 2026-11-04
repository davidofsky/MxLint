import type { Microflows, Primitives } from "@mendix/extensions-api";

export type FlowDocument = Microflows.Microflow | Microflows.Nanoflow | Microflows.Rule;
export type MfObject = Microflows.MicroflowObject;
export type SequenceFlow = Microflows.SequenceFlow;
export type Point = Primitives.Location;

/** Connection indices as stored in the model. */
export const TOP = 0;
export const RIGHT = 1;
export const BOTTOM = 2;
export const LEFT = 3;

/** Container id of the top-level canvas. Objects inside a loop use the loop's $ID as container. */
export const ROOT = "";
/** Height Studio Pro gives a new activity; MxLint keeps every activity at it. */
export const ACTIVITY_HEIGHT = 60;
/** Gap between unconnected objects side by side, where no arrow runs between them. */
export const SIDE_MARGIN = 2;
/** How close other objects may come to a variable name label, and labels of neighbours to each other. */
export const LABEL_MARGIN = 8;

/**
 * The gap between the boxes of two objects next to each other on a row: the arrow length, or more when their variable
 * name labels stick out so far that they would come within `LABEL_MARGIN` of each other.
 */
export function rowGap(left: MfObject, right: MfObject, arrowLength: number): number {
    return Math.max(arrowLength, labelOverflow(left) + labelOverflow(right) + LABEL_MARGIN);
}

/**
 * - happy:   regular forward flow, must go right
 * - unhappy: error handler, `false` outcome or the end of a short `false` branch, must go down (or up)
 * - custom:  enumeration / inheritance outcome, laid out by the developer
 * - rejoin:  flow into a merge, may enter from any side
 */
export type FlowKind = "happy" | "unhappy" | "custom" | "rejoin";

export interface GraphNode {
    obj: MfObject;
    container: string;
}

export interface Graph {
    nodes: Map<string, GraphNode>;
    flows: SequenceFlow[];
    outgoing: Map<string, SequenceFlow[]>;
    incoming: Map<string, SequenceFlow[]>;
    /** Loops ordered innermost first. */
    loops: Microflows.LoopedActivity[];
    /** Short branches with at most this many actions before their end event run straight down (see shortBranchStart). */
    shortBranchActions: number;
}

export function buildGraph(doc: FlowDocument, shortBranchActions = 1): Graph {
    const nodes = new Map<string, GraphNode>();
    const loops: Microflows.LoopedActivity[] = [];
    collect(doc.objectCollection.objects, ROOT, nodes, loops);

    const flows = doc.flows.filter((f): f is SequenceFlow => f.$Type === "Microflows$SequenceFlow");
    const outgoing = new Map<string, SequenceFlow[]>();
    const incoming = new Map<string, SequenceFlow[]>();
    for (const flow of flows) {
        push(outgoing, flow.origin, flow);
        push(incoming, flow.destination, flow);
    }
    return { nodes, flows, outgoing, incoming, loops, shortBranchActions };
}

function collect(objects: MfObject[], container: string, nodes: Map<string, GraphNode>, loops: Microflows.LoopedActivity[]) {
    for (const obj of objects) {
        nodes.set(obj.$ID, { obj, container });
        if (obj.$Type === "Microflows$LoopedActivity") {
            collect(obj.objectCollection.objects, obj.$ID, nodes, loops);
            loops.push(obj);
        }
    }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
}

/** True for error handlers and the `false` outcome of a boolean decision. */
export function isUnhappy(flow: SequenceFlow): boolean {
    if (flow.isErrorHandler) return true;
    const caseValue = flow.caseValues[0];
    return caseValue?.$Type === "Microflows$EnumerationCase" && caseValue.value === "false";
}

/** True for enumeration and inheritance outcomes, which the developer lays out. */
export function isCustomCase(flow: SequenceFlow): boolean {
    const caseValue = flow.caseValues[0];
    if (caseValue?.$Type === "Microflows$InheritanceCase") return true;
    return caseValue?.$Type === "Microflows$EnumerationCase" && caseValue.value !== "true" && caseValue.value !== "false";
}

/** A flow inside a short branch (see `shortBranchStart`). */
export function isBranchEnd(flow: SequenceFlow, graph: Graph): boolean {
    return shortBranchStart(flow, graph) !== undefined;
}

/**
 * For a flow inside a short branch, the flow that starts the branch. A short branch is a decision's false outcome, an
 * error handler, or an enumeration or object type outcome, followed by at most `graph.shortBranchActions` actions
 * (each with one way in and one way out) and an end event. The flows inside it continue in the branch's direction
 * (down, or up) instead of going right, so the whole branch stands below (or above) where it starts. An enumeration or
 * object type outcome the developer drew sideways continues sideways (see `runsSideways`).
 */
export function shortBranchStart(flow: SequenceFlow, graph: Graph): SequenceFlow | undefined {
    const max = graph.shortBranchActions;
    if (max <= 0) return undefined;
    const isStep = (id: string) => {
        const node = graph.nodes.get(id)?.obj;
        return (
            node?.$Type === "Microflows$ActionActivity" &&
            (graph.incoming.get(id) ?? []).length === 1 &&
            (graph.outgoing.get(id) ?? []).length === 1
        );
    };
    if (!isStep(flow.origin)) return undefined;
    // Back to the flow that starts the branch.
    let actions = 1;
    let start: SequenceFlow;
    for (let current = flow.origin; ; ) {
        const into = graph.incoming.get(current)![0];
        if (into.isErrorHandler || isCustomCase(into)) {
            start = into;
            break;
        }
        if (isUnhappy(into)) {
            if (graph.nodes.get(into.origin)?.obj.$Type !== "Microflows$ExclusiveSplit") return undefined;
            start = into;
            break;
        }
        if (!isStep(into.origin) || ++actions > max) return undefined;
        current = into.origin;
    }
    // Forward to the end event.
    for (let current = flow.destination; ; ) {
        const type = graph.nodes.get(current)?.obj.$Type;
        if (type === "Microflows$EndEvent" || type === "Microflows$ErrorEvent") return start;
        if (!isStep(current) || ++actions > max) return undefined;
        current = graph.outgoing.get(current)![0].destination;
    }
}

/**
 * Whether a short branch starting with an enumeration or object type outcome was drawn to the side: its first object is
 * not straight below or above the decision (its middle outside the decision's width). Such a branch continues to the
 * side. `at` gives positions, by default the current ones.
 */
export function runsSideways(start: SequenceFlow, graph: Graph, at = (id: string) => graph.nodes.get(id)!.obj.relativeMiddlePoint): boolean {
    if (!isCustomCase(start)) return false;
    const decision = graph.nodes.get(start.origin)!.obj;
    return Math.abs(at(start.destination).x - at(start.origin).x) >= decision.size.width / 2;
}

export function classify(flow: SequenceFlow, graph: Graph): FlowKind {
    if (graph.nodes.get(flow.destination)?.obj.$Type === "Microflows$ExclusiveMerge") return "rejoin";
    const start = shortBranchStart(flow, graph);
    if (isUnhappy(flow) || (start && !runsSideways(start, graph))) return "unhappy";
    if (isCustomCase(flow)) return "custom";
    return "happy";
}

/** Objects that take part in the flow (parameters and annotations are left alone). */
export function isFlowObject(obj: MfObject): boolean {
    return obj.$Type !== "Microflows$Annotation" && obj.$Type !== "Microflows$MicroflowParameterObject";
}

export interface Rect {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

/** The name of the variable an activity creates, which Studio Pro shows underneath it (mirrors Studio Pro's own list). */
export function variableName(obj: MfObject): string | undefined {
    if (obj.$Type !== "Microflows$ActionActivity" || !obj.action) return undefined;
    const action = obj.action as unknown as Record<string, any>;
    if (action.useReturnVariable === false) return undefined;
    let name: unknown;
    switch (action.$Type) {
        case "Microflows$CreateVariableAction":
        case "Microflows$CallExternalAction":
            name = action.variableName;
            break;
        case "Microflows$RestOperationCallAction":
            name = action.outputVariable?.variableName;
            break;
        case "Microflows$ExportXmlAction":
            name = action.outputMethod?.$Type === "Microflows$VariableExport" ? action.outputMethod.outputVariableName : undefined;
            break;
        case "Microflows$ImportXmlAction":
        case "Microflows$RestCallAction":
        case "Microflows$WebServiceCallAction":
            name = action.resultHandling?.storeInVariable ? action.resultHandling.outputVariableName : undefined;
            break;
        default:
            name = action.outputVariableName;
    }
    return typeof name === "string" && name !== "" ? name : undefined;
}

/**
 * The first line Studio Pro shows under an end event that returns a value: a variable as is, an enumeration value
 * without its enumeration, any other expression longer than 10 characters as "Expression".
 */
export function endEventLabelName(obj: Microflows.EndEvent, returnType?: { $Type: string }): string | undefined {
    const value = obj.returnValue;
    if (!value) return undefined;
    if (value.startsWith("$") || (value.startsWith("[%") && value.endsWith("%]"))) return value;
    if (returnType?.$Type === "DataTypes$EnumerationType") return value.split(".").pop();
    return value.length > 10 ? "Expression" : value;
}

/** What Studio Pro shows under an activity: the variable name, and on a second line its type (e.g. "List of Order"). */
export interface VariableLabel {
    name: string;
    /** Missing when the type is unknown; `null` when the type is void, in which case Studio Pro shows no label at all. */
    type?: string | null;
}

const defaultLabelOf = (obj: MfObject): VariableLabel | undefined => {
    if (obj.$Type === "Microflows$LoopedActivity") {
        return obj.loopSource.$Type === "Microflows$IterableList" ? { name: obj.loopSource.variableName } : undefined;
    }
    const name = obj.$Type === "Microflows$EndEvent" ? endEventLabelName(obj) : variableName(obj);
    return name === undefined ? undefined : { name };
};

let labelOf = defaultLabelOf;

/**
 * Lets Studio Pro supply full labels (with the variable type), which needs model lookups the layout cannot do itself.
 * Without an argument, goes back to labels with names only.
 */
export function useLabels(labels: (obj: MfObject) => VariableLabel | undefined = defaultLabelOf) {
    labelOf = labels;
}

/** The label under an object. A loop's iterator label is inside the loop, see `iteratorZone`. */
function visibleLabel(obj: MfObject): VariableLabel | undefined {
    if (obj.$Type === "Microflows$LoopedActivity") return undefined;
    const label = labelOf(obj);
    return label && label.type !== null ? label : undefined;
}

/**
 * The area at a loop's top-left that Studio Pro uses for the iterator icon (or a while loop's condition) and the
 * iterator variable's label below it, relative to the loop's top-left corner (where its contents are positioned).
 */
export function iteratorZone(loop: Microflows.LoopedActivity): Rect {
    // As drawn by Studio Pro: the icon is 30x30 at (30, 20), a while condition 200x30; the label starts 7px below,
    // with a name line of 21px (text plus padding) and a type line of 15px.
    const iterable = loop.loopSource.$Type === "Microflows$IterableList";
    const icon = { left: 30, right: iterable ? 60 : 230, top: 20, bottom: 50 };
    const label = iterable ? labelOf(loop) : undefined;
    if (!label) return icon;
    const halfWidth = labelWidth(label) / 2;
    const center = (icon.left + icon.right) / 2;
    return {
        left: Math.min(icon.left, center - halfWidth),
        right: Math.max(icon.right, center + halfWidth),
        top: icon.top,
        bottom: icon.bottom + 7 + 21 + (label.type ? 15 : 0)
    };
}

/** Rough width of text in Studio Pro's canvas font; replaced by a real measurement inside Studio Pro. */
let measureText = (text: string) => text.length * 7;

export function useTextMeasurer(measure: (text: string) => number) {
    measureText = measure;
}

/** Width of text in Studio Pro's canvas font (11px Segoe UI). */
export function textWidth(text: string): number {
    return measureText(text);
}

/**
 * Width of the visible text. Studio Pro pads the variable name by 5px on either side, but that padding has no
 * background, so it is left out: arrows are measured between the texts you see.
 */
function labelWidth(label: VariableLabel): number {
    return Math.max(measureText(label.name), label.type ? measureText(label.type) : 0);
}

/** Space taken below an object by its variable name label. */
export function labelHeight(obj: MfObject, variableLabelGap: number): number {
    return visibleLabel(obj) === undefined ? 0 : variableLabelGap;
}

/** How far a variable name label sticks out past each side of its (centered) activity. */
export function labelOverflow(obj: MfObject): number {
    const label = visibleLabel(obj);
    return label === undefined ? 0 : Math.max(0, (labelWidth(label) - obj.size.width) / 2);
}

/**
 * The text Studio Pro draws under an object, if any: its real width, 7px below the object, a 21px name line and, when
 * the type is known, a 15px type line. This is what other objects must keep clear of.
 */
export function labelRect(obj: MfObject, center: Point): Rect | undefined {
    const label = visibleLabel(obj);
    if (!label) return undefined;
    const top = center.y + obj.size.height / 2 + 7;
    const halfWidth = labelWidth(label) / 2;
    return { left: center.x - halfWidth, right: center.x + halfWidth, top, bottom: top + 21 + (label.type ? 15 : 0) };
}

/**
 * The object including the full label Studio Pro draws under it: 7px below the object, a 21px name line and, when the
 * type is known, a 15px type line. Used where text must fit, such as inside a loop's border.
 */
export function drawnRect(obj: MfObject, center: Point): Rect {
    const rect = rectAt(obj, center);
    const label = labelRect(obj, center);
    if (!label) return rect;
    return {
        left: Math.min(rect.left, label.left),
        right: Math.max(rect.right, label.right),
        top: rect.top,
        bottom: label.bottom
    };
}

/** The object including its variable name label. */
export function spacingRect(obj: MfObject, center: Point, variableLabelGap: number): Rect {
    const rect = rectAt(obj, center);
    const overflow = labelOverflow(obj);
    return {
        left: rect.left - overflow,
        right: rect.right + overflow,
        top: rect.top,
        bottom: rect.bottom + labelHeight(obj, variableLabelGap)
    };
}

export function rectAt(obj: MfObject, center: Point): Rect {
    const { width, height } = obj.size;
    return {
        left: center.x - width / 2,
        right: center.x + width / 2,
        top: center.y - height / 2,
        bottom: center.y + height / 2
    };
}

/** Unit vectors pointing out of each side, indexed by connection index (top, right, bottom, left). */
export const SIDE_DIRECTIONS: Point[] = [
    { x: 0, y: -1 },
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: -1, y: 0 }
];

/** The middle of the given side of an object, centered at `center` (by default its current position). */
export function attachPoint(obj: MfObject, side: number, center: Point = obj.relativeMiddlePoint): Point {
    const direction = SIDE_DIRECTIONS[side];
    return {
        x: center.x + (direction.x * obj.size.width) / 2,
        y: center.y + (direction.y * obj.size.height) / 2
    };
}

/**
 * Approximates the line Studio Pro draws for a flow: out of the origin's side, with one bend (side to side
 * at a right angle) or two bends (between parallel sides), into the destination's side.
 */
export function approximateRoute(flow: SequenceFlow, origin: MfObject, destination: MfObject): Point[] {
    return routeBetween(
        attachPoint(origin, flow.originConnectionIndex),
        flow.originConnectionIndex,
        attachPoint(destination, flow.destinationConnectionIndex),
        flow.destinationConnectionIndex
    );
}

/** `uTurn`: how far a U-shaped line (leaving and entering on the same side) runs past the objects it connects. */
export function routeBetween(a: Point, originSide: number, b: Point, destinationSide: number, uTurn = 20): Point[] {
    if (originSide === destinationSide) {
        // A U-shape around both objects, e.g. bottom to bottom passes below them.
        const out = SIDE_DIRECTIONS[originSide];
        if (out.y !== 0) {
            const y = out.y > 0 ? Math.max(a.y, b.y) + uTurn : Math.min(a.y, b.y) - uTurn;
            return [a, { x: a.x, y }, { x: b.x, y }, b];
        }
        const x = out.x > 0 ? Math.max(a.x, b.x) + uTurn : Math.min(a.x, b.x) - uTurn;
        return [a, { x, y: a.y }, { x, y: b.y }, b];
    }
    const leavesHorizontally = originSide === RIGHT || originSide === LEFT;
    const entersHorizontally = destinationSide === RIGHT || destinationSide === LEFT;
    if (leavesHorizontally && entersHorizontally) {
        const x = (a.x + b.x) / 2;
        return [a, { x, y: a.y }, { x, y: b.y }, b];
    }
    if (!leavesHorizontally && !entersHorizontally) {
        const y = (a.y + b.y) / 2;
        return [a, { x: a.x, y }, { x: b.x, y }, b];
    }
    return leavesHorizontally ? [a, { x: b.x, y: a.y }, b] : [a, { x: a.x, y: b.y }, b];
}

/** Points along the curve Studio Pro draws for a flow with a Bezier line (control vectors are relative to their end). */
export function bezierPoints(flow: SequenceFlow, origin: MfObject, destination: MfObject, steps = 32): Point[] {
    if (flow.line.$Type !== "Microflows$BezierCurve") return approximateRoute(flow, origin, destination);
    const p0 = attachPoint(origin, flow.originConnectionIndex);
    const p3 = attachPoint(destination, flow.destinationConnectionIndex);
    const p1 = { x: p0.x + flow.line.originControlVector.width, y: p0.y + flow.line.originControlVector.height };
    const p2 = { x: p3.x + flow.line.destinationControlVector.width, y: p3.y + flow.line.destinationControlVector.height };
    const points: Point[] = [];
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        points.push({
            x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
            y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y
        });
    }
    return points;
}

/** True when a route (horizontal and vertical segments, or a sampled curve) passes through the inside of the rectangle. */
export function routeCrosses(route: Point[], rect: Rect): boolean {
    for (let i = 1; i < route.length; i++) {
        const [p, q] = [route[i - 1], route[i]];
        if (
            Math.min(p.x, q.x) < rect.right - 1 &&
            Math.max(p.x, q.x) > rect.left + 1 &&
            Math.min(p.y, q.y) < rect.bottom - 1 &&
            Math.max(p.y, q.y) > rect.top + 1
        ) {
            return true;
        }
    }
    return false;
}
