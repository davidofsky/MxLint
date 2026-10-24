import assert from "node:assert/strict";
import { test } from "node:test";
import type { Microflows } from "@mendix/extensions-api";
import { captionWidth } from "../src/core/captions";
import { useTextMeasurer } from "../src/core/graph";
import { fixLayout } from "../src/core/layout";
import { DEFAULT_SETTINGS } from "../src/core/settings";
import { FlowBuilder } from "./fixtures";

/** A microflow call, whose caption is the called flow's name. */
function call(b: FlowBuilder, microflow: string, x = 0) {
    const activity = b.activity(x, 0);
    Object.assign(activity, { autoGenerateCaption: true, action: { $ID: `a${x}`, $Type: "Microflows$MicroflowCallAction", microflowCall: { microflow } } });
    return activity as Microflows.ActionActivity;
}

function measured<T>(run: () => T): T {
    useTextMeasurer(text => text.length * 6);
    try {
        return run();
    } finally {
        useTextMeasurer(text => text.length * 7);
    }
}

test("an activity gets the closest width at which its caption breaks at underscores", () => {
    // "ACT_Order_Approve" is 102px: at 120 (87px of text) it breaks inside "Approve"; at 136 it fits on one line.
    const b = new FlowBuilder();
    assert.equal(measured(() => captionWidth(call(b, "Shop.ACT_Order_Approve"))), 136);
});

test("an activity keeps its width when no width nearby breaks its caption at underscores", () => {
    const b = new FlowBuilder();
    const activity = call(b, "Shop.SUB_ProjectOrder_CreateArticleSelectHelper");
    assert.equal(measured(() => captionWidth(activity)), undefined);
    const custom = b.activity(0, 0);
    Object.assign(custom, { autoGenerateCaption: false, caption: "Approve" });
    assert.equal(measured(() => captionWidth(custom)), undefined, "no underscores: left alone");
});

test("fixing resizes activities for their captions, and a second fix changes nothing", () => {
    const b = new FlowBuilder();
    const start = b.start(0, 0);
    const activity = call(b, "Shop.ACT_Order_Approve", 200);
    const end = b.end(400, 0);
    b.flow(start, activity);
    b.flow(activity, end);
    const mf = b.build();
    const settings = { ...DEFAULT_SETTINGS, arrowLength: 20 };

    measured(() => fixLayout(mf, settings));
    assert.equal(activity.size.width, 136);
    assert.equal(end.relativeMiddlePoint.x - 10 - (activity.relativeMiddlePoint.x + 68), 20, "the layout uses the new width");
    const again = measured(() => fixLayout(mf, settings));
    assert.equal(again.movedObjects, 0);
});
