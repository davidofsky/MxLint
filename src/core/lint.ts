import {
    ACTIVITY_HEIGHT, BOTTOM, bezierPoints, buildGraph, classify, FlowDocument, Graph, isCustomCase, isFlowObject, isUnhappy, labelHeight, labelRect, LEFT,
    LABEL_MARGIN, MfObject, Rect, rectAt, RIGHT, routeCrosses, rowGap, SequenceFlow, SIDE_MARGIN, TOP
} from "./graph";
import { arrowLengthFrom, Settings } from "./settings";

export interface Violation {
    /** Element to focus in the editor when the violation is clicked. */
    elementId: string;
    message: string;
}

export function lintFlowDocument(doc: FlowDocument, settings: Settings): Violation[] {
    const graph = buildGraph(doc, settings.shortBranchActions);
    const violations: Violation[] = [];

    for (const flow of graph.flows) {
        const origin = graph.nodes.get(flow.origin);
        const destination = graph.nodes.get(flow.destination);
        if (!origin || !destination || origin.container !== destination.container) continue;

        const messages = checkDirectionAndLength(flow, graph, origin.obj, destination.obj, settings);
        if (messages.length === 0 && !isCustomCase(flow)) {
            const crossed = crossedObject(flow, graph, origin.obj, destination.obj, origin.container);
            if (crossed) messages.push(`runs through ${describeObject(crossed)}.`);
        }
        for (const message of messages) violations.push({ elementId: flow.$ID, message: `${describe(flow)} ${message}` });
    }
    for (const { obj } of graph.nodes.values()) {
        if (obj.$Type === "Microflows$ActionActivity" && obj.size.height !== ACTIVITY_HEIGHT) {
            const what = describeObject(obj);
            violations.push({ elementId: obj.$ID, message: `${what[0].toUpperCase()}${what.slice(1)} is ${obj.size.height}px high, expected ${ACTIVITY_HEIGHT}px.` });
        }
    }
    return violations;
}

function checkDirectionAndLength(flow: SequenceFlow, graph: Graph, origin: MfObject, destination: MfObject, settings: Settings): string[] {
    const kind = classify(flow, graph);
    if (kind === "custom" || kind === "rejoin") return [];

    const o = rectAt(origin, origin.relativeMiddlePoint);
    const d = rectAt(destination, destination.relativeMiddlePoint);
    const dx = destination.relativeMiddlePoint.x - origin.relativeMiddlePoint.x;
    const dy = destination.relativeMiddlePoint.y - origin.relativeMiddlePoint.y;

    if (kind === "happy") {
        if (flow.originConnectionIndex !== RIGHT || flow.destinationConnectionIndex !== LEFT) {
            return ["should leave the right side and enter the left side."];
        }
        if (Math.abs(dy) > settings.tolerance) return [`is not horizontal (off by ${round(dy)}px).`];
        const gap = d.left - o.right;
        // Longer is fine when the destination is lined up above (or below) the merge its unhappy flow goes into.
        // Variable names wider than their activity make the arrow longer when they would otherwise come too close.
        const expected = rowGap(origin, destination, arrowLengthFrom(origin, settings));
        if (gap > expected && dropsStraightIntoMerge(destination, graph, settings)) return [];
        // Longer is also fine when it makes room for the destination's branch next to the branch before it.
        // Would the branch below be too close with the arrow at its normal length?
        const extra = gap - expected;
        if (gap > expected && (makesRoomForBranch(destination, extra, graph, settings.arrowLength) || makesRoomForBranch(origin, extra, graph, settings.arrowLength, 1))) return [];
        return checkLength(gap, settings, expected);
    }

    // A decision below whose outcome goes up comes in from the left, moved aside so that outcome clears the origin.
    const aside =
        flow.originConnectionIndex === BOTTOM &&
        flow.destinationConnectionIndex === LEFT &&
        destination.$Type === "Microflows$ExclusiveSplit" &&
        d.top > o.bottom &&
        d.left > o.right &&
        (graph.outgoing.get(destination.$ID) ?? []).some(f => f.originConnectionIndex === TOP);
    if (aside) return [];

    const down = flow.originConnectionIndex === BOTTOM && flow.destinationConnectionIndex === TOP;
    const up = flow.originConnectionIndex === TOP && flow.destinationConnectionIndex === BOTTOM;
    if (!down && !up) return ["should go straight down (or up when down is not possible)."];
    if (Math.abs(dx) > settings.tolerance) return [`is not vertical (off by ${round(dx)}px).`];
    // Measured from the variable name label under an activity, when it shows one.
    const gap = down
        ? d.top - (o.bottom + labelHeight(origin, settings.variableLabelGap))
        : o.top - (d.bottom + labelHeight(destination, settings.variableLabelGap));
    return checkLength(gap, settings, arrowLengthFrom(origin, settings));
}

function dropsStraightIntoMerge(obj: MfObject, graph: Graph, settings: Settings): boolean {
    return (graph.outgoing.get(obj.$ID) ?? []).some(flow => {
        const merge = graph.nodes.get(flow.destination)?.obj;
        return (
            isUnhappy(flow) &&
            merge?.$Type === "Microflows$ExclusiveMerge" &&
            (flow.originConnectionIndex === BOTTOM || flow.originConnectionIndex === TOP) &&
            Math.abs(merge.relativeMiddlePoint.x - obj.relativeMiddlePoint.x) <= settings.tolerance
        );
    });
}

/**
 * Whether the branch straight below (or above) an object would come too close to something if the object moved
 * `distance` towards it (`direction` -1: to the left, 1: to the right): then a longer arrow is what keeps that branch on
 * its row. Too close: boxes beside each other within SIDE_MARGIN; a label within SIDE_MARGIN beside, or LABEL_MARGIN
 * above or below, something (a long variable name makes arrows longer, it never pushes a branch down).
 */
function makesRoomForBranch(obj: MfObject, distance: number, graph: Graph, arrowLength: number, direction = -1): boolean {
    const container = graph.nodes.get(obj.$ID)?.container;
    return (graph.outgoing.get(obj.$ID) ?? []).some(flow => {
        if (!isUnhappy(flow)) return false;
        const first = graph.nodes.get(flow.destination)?.obj;
        if (!first || first.$Type === "Microflows$ExclusiveMerge") return false;
        const at = { x: first.relativeMiddlePoint.x + direction * distance, y: first.relativeMiddlePoint.y };
        const box = rectAt(first, at);
        const label = labelRect(first, at);
        for (const node of graph.nodes.values()) {
            if (node.container !== container || node.obj === first || node.obj === obj || !isFlowObject(node.obj)) continue;
            const otherBox = rectAt(node.obj, node.obj.relativeMiddlePoint);
            const otherLabel = labelRect(node.obj, node.obj.relativeMiddlePoint);
            // Connected boxes beside each other keep an arrow length between them.
            const connected = graph.flows.some(f => (f.origin === first.$ID && f.destination === node.obj.$ID) || (f.origin === node.obj.$ID && f.destination === first.$ID));
            if (tooClose(box, otherBox, false, connected ? arrowLength : SIDE_MARGIN) || (otherLabel && tooClose(box, otherLabel, true))) return true;
            if (label && (tooClose(label, otherBox, true) || (otherLabel && tooClose(label, otherLabel, true)))) return true;
        }
        return false;
    });
}

function tooClose(a: Rect, b: Rect, label: boolean, beside = SIDE_MARGIN): boolean {
    const sideBySide = a.top < b.bottom && b.top < a.bottom;
    if (!sideBySide && !label) return false;
    const gapX = Math.max(0, b.left - a.right, a.left - b.right);
    const gapY = Math.max(0, b.top - a.bottom, a.top - b.bottom);
    return Math.hypot(gapX, gapY) < (sideBySide ? beside : LABEL_MARGIN);
}

function checkLength(gap: number, settings: Settings, expected = settings.arrowLength): string[] {
    if (gap <= 0) return ["points backward."];
    if (Math.abs(gap - expected) > settings.tolerance) return [`is ${round(gap)}px long, expected ${round(expected)}px.`];
    return [];
}

function crossedObject(flow: SequenceFlow, graph: Graph, origin: MfObject, destination: MfObject, container: string): MfObject | undefined {
    // The curve Studio Pro actually draws for a Bezier line, otherwise the right-angled route.
    const route = bezierPoints(flow, origin, destination);
    for (const node of graph.nodes.values()) {
        if (node.container !== container || node.obj === origin || node.obj === destination || !isFlowObject(node.obj)) continue;
        if (routeCrosses(route, rectAt(node.obj, node.obj.relativeMiddlePoint))) return node.obj;
    }
    return undefined;
}

function describe(flow: SequenceFlow): string {
    if (flow.isErrorHandler) return "Error handler flow";
    const caseValue = flow.caseValues[0];
    if (caseValue?.$Type === "Microflows$EnumerationCase") return `'${caseValue.value}' flow`;
    return "Flow";
}

function describeObject(obj: MfObject): string {
    const caption = "caption" in obj && obj.caption ? ` '${obj.caption}'` : "";
    const type = obj.$Type.replace("Microflows$", "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    return `${type === "action activity" ? "activity" : type}${caption}`;
}

function round(value: number): number {
    return Math.round(value * 10) / 10;
}
