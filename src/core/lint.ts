import {
    BOTTOM, bezierPoints, buildGraph, classify, FlowDocument, Graph, isCustomCase, isFlowObject, isUnhappy, labelHeight, labelOverflow, LEFT,
    MfObject, rectAt, RIGHT, routeCrosses, SequenceFlow, TOP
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
        // Variable names wider than their activity make the arrow longer by what sticks out on either side.
        const expected = arrowLengthFrom(origin, settings) + labelOverflow(origin) + labelOverflow(destination);
        if (gap > expected && dropsStraightIntoMerge(destination, graph, settings)) return [];
        return checkLength(gap, settings, expected);
    }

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
