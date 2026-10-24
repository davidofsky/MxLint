import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDocumentName, checkFlowUsage, checkVariables, renameInExpression, renameVariable } from "../src/core/naming";

const suggestion = (...args: Parameters<typeof checkDocumentName>) => checkDocumentName(...args).map(i => i.suggestion ?? null);

test("flow names need a known prefix in capitals", () => {
    assert.deepEqual(checkDocumentName("microflow", "ACT_Order_Approve"), []);
    assert.deepEqual(checkDocumentName("microflow", "AfterStartUp"), []);
    assert.deepEqual(suggestion("microflow", "BCo_Order"), ["BCO_Order"]);
    assert.deepEqual(suggestion("nanoflow", "IVK_Order_Open"), ["ACT_Order_Open"]);
    assert.deepEqual(suggestion("microflow", "ApproveOrder"), [null]);
    assert.deepEqual(suggestion("microflow", "MB_Order_Approve"), [null]);
    assert.deepEqual(suggestion("microflow", "SUB_"), [null]);
});

test("data source flows say whether they return one object or a list", () => {
    assert.deepEqual(suggestion("microflow", "DS_Order_Open", { returnsList: true }), ["DSL_Order_Open"]);
    assert.deepEqual(suggestion("microflow", "DS_Order_Current", { returnsList: false }), ["DSS_Order_Current"]);
    assert.deepEqual(suggestion("microflow", "DSS_Order_Open", { returnsList: true }), ["DSL_Order_Open"]);
    assert.deepEqual(checkDocumentName("microflow", "DSL_Order_Open", { returnsList: true }), []);
});

test("pages end with what they do; snippets, templates and scheduled events have a prefix", () => {
    assert.deepEqual(checkDocumentName("page", "Order_NewEdit"), []);
    assert.deepEqual(checkDocumentName("page", "DH_Reason_Andon_Fill"), [], "any suffix will do");
    assert.deepEqual(suggestion("page", "OrderDetails"), [null]);
    assert.deepEqual(suggestion("snippet", "SNIP_OrderHeader"), ["SN_OrderHeader"]);
    assert.deepEqual(suggestion("snippet", "OrderHeader"), ["SN_OrderHeader"]);
    assert.deepEqual(suggestion("documentTemplate", "Invoice"), ["DT_Invoice"]);
    assert.deepEqual(suggestion("scheduledEvent", "SCE_Cleanup"), ["SE_Cleanup"]);
    assert.deepEqual(checkDocumentName("scheduledEvent", "SE_Cleanup"), []);
});

test("URL constants must not end with a slash, and are only reported", () => {
    const [issue] = checkDocumentName("constant", "Serie_ApiUrl", { defaultValue: "https://example.com/api/" });
    assert.equal(issue.target, "value");
    assert.equal(issue.renamable, false);
    assert.deepEqual(checkDocumentName("constant", "Serie_ApiUrl", { defaultValue: "https://example.com/api" }), []);
    assert.deepEqual(checkDocumentName("constant", "Serie_Path", { defaultValue: "folder/" }), []);
});

test("object and list variables start with their entity and are never numbered", () => {
    const issues = checkVariables([
        { name: "Order", type: "Order", parameter: true },
        { name: "OrderList_Open", type: "List of Order", parameter: false },
        { name: "Orders", type: "List of Order", parameter: false },
        { name: "NewOrder", type: "Order", parameter: false },
        { name: "Order2", type: "Order", parameter: false },
        { name: "Count2", type: "Integer/Long", parameter: false },
        { name: "Customer", type: "Order", parameter: true },
        { name: "IsValid", type: "Boolean", parameter: false },
        { name: "Base64", type: "String", parameter: false },
        { name: "IteratorEngineeringFile", type: "DH_EngineeringFile", parameter: false },
        { name: "IteratorOrder", type: "Order", parameter: false, iterator: true }
    ]);
    assert.deepEqual(
        issues.map(i => [i.name, i.suggestion ?? null, i.renamable]),
        [
            ["Orders", "OrderList", true],
            ["NewOrder", "Order_New", true],
            ["Order2", null, true],
            ["Count2", null, true],
            ["Customer", "Order_Customer", false],
            ["IteratorEngineeringFile", "DH_EngineeringFile_Iterator", true]
        ]
    );
});

test("without entity-first names, variables are only checked for numbering", () => {
    const issues = checkVariables(
        [
            { name: "NewLogging", type: "Logging", parameter: false },
            { name: "Logging2", type: "Logging", parameter: false }
        ],
        false
    );
    assert.deepEqual(issues.map(i => i.name), ["Logging2"]);
});

test("renaming a variable updates where it is used, but not texts or other variables", () => {
    const flow = {
        name: "SUB_Order",
        objects: [
            { $Type: "Microflows$ActionActivity", caption: "Get $Orders", action: { outputVariableName: "Orders" } },
            { loopSource: { listVariableName: "Orders", variableName: "IteratorOrder" } },
            { action: { xPathConstraint: "[Customer = $Orders/Customer]", argument: "$OrdersOld + 'about $Orders'" } },
            { splitCondition: { expression: "$Orders != empty and $Orders/IsOpen" } }
        ]
    };
    renameVariable(flow, "Orders", "OrderList");
    assert.deepEqual(flow.objects, [
        { $Type: "Microflows$ActionActivity", caption: "Get $Orders", action: { outputVariableName: "OrderList" } },
        { loopSource: { listVariableName: "OrderList", variableName: "IteratorOrder" } },
        { action: { xPathConstraint: "[Customer = $OrderList/Customer]", argument: "$OrdersOld + 'about $Orders'" } },
        { splitCondition: { expression: "$OrderList != empty and $OrderList/IsOpen" } }
    ]);
    assert.equal(renameInExpression("'it''s $A' + $A", "A", "B"), "'it''s $A' + $B");
});

test("where a flow is used decides between ACT_ and SUB_", () => {
    const used = (uiAction: boolean, subflow: boolean, other = false, scheduledEvent = false) => ({ uiAction, subflow, other, scheduledEvent });
    const suggest = (name: string, usage: ReturnType<typeof used>) => checkFlowUsage(name, usage).map(i => i.suggestion);
    assert.deepEqual(suggest("ACT_Order_Approve", used(false, true)), ["SUB_Order_Approve"]);
    assert.deepEqual(suggest("IVK_Order_Approve", used(false, true)), ["SUB_Order_Approve"]);
    assert.deepEqual(suggest("SUB_Order_Approve", used(true, true)), ["ACT_Order_Approve"]);
    assert.deepEqual(suggest("ACT_Order_Approve", used(true, true)), []);
    assert.deepEqual(suggest("ACT_Order_Approve", used(false, true, true)), []);
    assert.deepEqual(suggest("ACT_Order_Approve", used(false, false)), []);
    assert.deepEqual(suggest("SUB_Order_Approve", used(false, true)), []);
    assert.deepEqual(suggest("SUB_ClearLabels", used(false, false, false, true)), ["SE_ClearLabels"], "only a scheduled event runs it");
    assert.deepEqual(suggest("ClearLabels", used(false, false, false, true)), ["SE_ClearLabels"]);
    assert.deepEqual(suggest("SE_ClearLabels", used(false, false, false, true)), []);
    assert.deepEqual(suggest("SUB_ClearLabels", used(false, true, false, true)), ["SE_ClearLabels"], "also called from a flow: SE_ wins");
    assert.deepEqual(suggest("ACT_ClearLabels", used(true, false, false, true)), ["SE_ClearLabels"], "also run by a button: SE_ wins over ACT_");
    assert.deepEqual(suggest("SE_ClearLabels", used(true, true, false, true)), [], "already SE_");
    assert.deepEqual(suggest("SUB_ClearLabels", used(false, false, true, true)), [], "also used otherwise: left alone");
});
