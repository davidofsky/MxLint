import assert from "node:assert/strict";
import { test } from "node:test";
import type { StudioProApi } from "@mendix/extensions-api";
import { buildLabels } from "../src/labels";
import { FlowBuilder } from "./fixtures";

/** Just enough of the Studio Pro API to look up called microflows and a domain model. */
const studioPro = {
    app: {
        model: {
            domainModels: {
                getDomainModel: async () => ({
                    entities: [
                        { $ID: "e-zone", name: "ProductionZone" },
                        { $ID: "e-employee", name: "AreaEmployee" }
                    ],
                    associations: [{ name: "AreaEmployee_ProductionZone", parent: "e-employee", child: "e-zone", type: "Reference" }],
                    crossAssociations: []
                })
            },
            microflows: {
                resolve: async (_type: string, name: string) =>
                    name === "Shop.SUB_GetOrders"
                        ? { microflowReturnType: { $Type: "DataTypes$ListType", entity: "Shop.Order" } }
                        : name === "Shop.SUB_Log"
                          ? { microflowReturnType: { $Type: "DataTypes$VoidType" } }
                          : null
            }
        }
    }
} as unknown as StudioProApi;

function withAction(b: FlowBuilder, action: object) {
    const activity = b.activity(0, 0);
    (activity as unknown as { action: object }).action = { $ID: "x", ...action };
    return activity;
}

test("labels show the variable type the way Studio Pro writes it", async () => {
    const b = new FlowBuilder();
    const list = withAction(b, {
        $Type: "Microflows$RetrieveAction",
        outputVariableName: "OrderList",
        retrieveSource: { $Type: "Microflows$DatabaseRetrieveSource", entity: "Shop.Order", range: { $Type: "Microflows$ConstantRange", singleObject: false } }
    });
    const first = withAction(b, {
        $Type: "Microflows$RetrieveAction",
        outputVariableName: "Order",
        retrieveSource: { $Type: "Microflows$DatabaseRetrieveSource", entity: "Shop.Order", range: { $Type: "Microflows$ConstantRange", singleObject: true } }
    });
    const created = withAction(b, { $Type: "Microflows$CreateObjectAction", outputVariableName: "NewOrder", entity: "Shop.Order" });
    const head = withAction(b, {
        $Type: "Microflows$ListOperationAction",
        outputVariableName: "FirstOrder",
        operation: { $Type: "Microflows$Head", listVariableName: "OrderList" }
    });
    const call = withAction(b, {
        $Type: "Microflows$MicroflowCallAction",
        outputVariableName: "Orders",
        useReturnVariable: true,
        microflowCall: { microflow: "Shop.SUB_GetOrders" }
    });
    const voidCall = withAction(b, {
        $Type: "Microflows$MicroflowCallAction",
        outputVariableName: "Result",
        useReturnVariable: true,
        microflowCall: { microflow: "Shop.SUB_Log" }
    });

    const labels = await buildLabels(studioPro, b.build());

    assert.deepEqual(labels.get(list.$ID), { name: "OrderList", type: "List of Order" });
    assert.deepEqual(labels.get(first.$ID), { name: "Order", type: "Order" });
    assert.deepEqual(labels.get(created.$ID), { name: "NewOrder", type: "Order" });
    assert.deepEqual(labels.get(head.$ID), { name: "FirstOrder", type: "Order" }, "from the list it operates on");
    assert.deepEqual(labels.get(call.$ID), { name: "Orders", type: "List of Order" }, "from the called microflow");
    assert.deepEqual(labels.get(voidCall.$ID), { name: "Result", type: null }, "void: Studio Pro shows no label");
});

test("retrieves over an association name entities, not their IDs, and follow the start object's side", async () => {
    const b = new FlowBuilder();
    const zone = withAction(b, { $Type: "Microflows$CreateObjectAction", outputVariableName: "Zone", entity: "Shop.ProductionZone" });
    const employee = withAction(b, { $Type: "Microflows$CreateObjectAction", outputVariableName: "Employee", entity: "Shop.AreaEmployee" });
    const association = { $Type: "Microflows$AssociationRetrieveSource", association: "Shop.AreaEmployee_ProductionZone" };
    const fromZone = withAction(b, {
        $Type: "Microflows$RetrieveAction",
        outputVariableName: "Employees",
        retrieveSource: { ...association, startVariableName: "Zone" }
    });
    const fromEmployee = withAction(b, {
        $Type: "Microflows$RetrieveAction",
        outputVariableName: "EmployeeZone",
        retrieveSource: { ...association, startVariableName: "Employee" }
    });

    const labels = await buildLabels(studioPro, b.build());

    assert.ok(zone && employee);
    assert.deepEqual(labels.get(fromZone.$ID), { name: "Employees", type: "List of AreaEmployee" }, "from the child side: a list of owners");
    assert.deepEqual(labels.get(fromEmployee.$ID), { name: "EmployeeZone", type: "ProductionZone" }, "from the owner over a reference: one object");
});

test("an association retrieve resolves from a start object made later in the model, or by a loop", async () => {
    const b = new FlowBuilder();
    const association = { $Type: "Microflows$AssociationRetrieveSource", association: "Shop.AreaEmployee_ProductionZone" };
    // Listed before the activity that creates its start object, as the model's order need not follow the flow.
    const early = withAction(b, { $Type: "Microflows$RetrieveAction", outputVariableName: "Zone", retrieveSource: { ...association, startVariableName: "Employee" } });
    withAction(b, { $Type: "Microflows$CreateObjectAction", outputVariableName: "Employee", entity: "Shop.AreaEmployee" });
    withAction(b, { $Type: "Microflows$CreateListAction", outputVariableName: "EmployeeList", entity: "Shop.AreaEmployee" });
    const loop = b.loop(0, 0, 200, 100);
    Object.assign(loop.loopSource, { listVariableName: "EmployeeList", variableName: "IteratorEmployee" });
    const inLoop = b.activity(0, 0, loop.objectCollection.objects);
    (inLoop as unknown as { action: object }).action = { $ID: "y", $Type: "Microflows$RetrieveAction", outputVariableName: "IteratorZone", retrieveSource: { ...association, startVariableName: "IteratorEmployee" } };
    const unknown = withAction(b, { $Type: "Microflows$RetrieveAction", outputVariableName: "Other", retrieveSource: { ...association, startVariableName: "Missing" } });

    const labels = await buildLabels(studioPro, b.build());
    assert.deepEqual(labels.get(early.$ID), { name: "Zone", type: "ProductionZone" });
    assert.deepEqual(labels.get(inLoop.$ID), { name: "IteratorZone", type: "ProductionZone" });
    assert.equal(labels.get(unknown.$ID)?.type, "List of ProductionZone", "unknown start: the longest text, for the layout");
    assert.equal((await buildLabels(studioPro, b.build(), { guess: false })).get(unknown.$ID)?.type, undefined, "no guesses for naming");
});

test("end events that return a value get a label with the flow's return type", async () => {
    const b = new FlowBuilder();
    const variable = b.end(0, 0);
    const expression = b.end(100, 0);
    const empty = b.end(200, 0);
    Object.assign(variable, { returnValue: "$NewOrder" });
    Object.assign(expression, { returnValue: "toString(42) + 'kg'" });
    const mf = Object.assign(b.build(), { microflowReturnType: { $Type: "DataTypes$ObjectType", entity: "Shop.Order" } });

    const labels = await buildLabels(studioPro, mf);

    assert.deepEqual(labels.get(variable.$ID), { name: "$NewOrder", type: "Order" });
    assert.deepEqual(labels.get(expression.$ID), { name: "Expression", type: "Order" }, "long expressions are shortened like Studio Pro does");
    assert.equal(labels.get(empty.$ID), undefined);
});
