import { ComponentContext, IComponent, StudioProApi, getStudioProApi } from "@mendix/extensions-api";
import { FLOW_TYPES, FlowType, fixActiveFlow, fixFlow, isFlowType, loadSettings } from "../studio";

/** Safety net against fixing in circles: at most this many automatic fixes per flow within the window. */
const MAX_AUTO_FIXES = 3;
const AUTO_FIX_WINDOW_MS = 10_000;

export const component: IComponent = {
    async loaded(componentContext: ComponentContext) {
        const studioPro = getStudioProApi(componentContext);

        const pane = await studioPro.ui.panes.register(
            { title: "MxLint", initialPosition: "right" },
            { componentName: "extension/mxlint", uiEntrypoint: "pane" }
        );

        await studioPro.ui.extensionsMenu.add({
            menuId: "mxlint.Menu",
            caption: "MxLint",
            subMenus: [
                { menuId: "mxlint.OpenPane", caption: "Settings", action: () => studioPro.ui.panes.open(pane) },
                {
                    menuId: "mxlint.FixActive",
                    caption: "Fix layout of active flow",
                    action: async () => {
                        if ((await fixActiveFlow(studioPro)) === "no-flow") {
                            await studioPro.ui.messageBoxes.show("info", "Open a microflow or nanoflow first.");
                        }
                    }
                }
            ]
        });

        await addContextMenus(studioPro);
        startAutoFix(studioPro);
    }
};

/**
 * "Fix layout" on right-clicking a microflow or nanoflow in the App Explorer. Studio Pro (checked up to 11.12.6) only
 * shows extension context menus in the App Explorer and on domain model entities, not in the microflow editor.
 */
async function addContextMenus(studioPro: StudioProApi) {
    for (const type of FLOW_TYPES) {
        await studioPro.ui.appExplorer.addContextMenu(
            {
                menuId: `mxlint.FixInExplorer.${type}`,
                caption: "Fix layout",
                action: async ({ documentId }) => void (await fixFlow(studioPro, documentId, type))
            },
            type
        );
    }
}

/**
 * Studio Pro has no save event for extensions, so the open flow is fixed once it has not changed for the configured
 * delay. Only the flow in the active editor is fixed (an app-wide change such as a rename does not reformat other flows),
 * and undo/redo does not trigger a fix, so an undone fix stays undone. Our own save triggers one more pass, which
 * finds nothing to change (the fix is idempotent) and saves nothing.
 */
function startAutoFix(studioPro: StudioProApi) {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const recentFixes = new Map<string, number[]>();

    studioPro.app.projectChanges.addEventListener("documentsChanged", async ({ documents, source }) => {
        if (source.type === "UndoRedo") return;
        const active = await studioPro.ui.editors.getActiveDocument();
        const changed = documents.find(d => d.documentId === active?.documentId && isFlowType(d.documentType));
        if (!changed) return;

        const id = changed.documentId;
        clearTimeout(timers.get(id));
        const settings = await loadSettings(studioPro);
        if (!settings.autoFix) return;
        timers.set(
            id,
            setTimeout(async () => {
                timers.delete(id);
                if (!(await loadSettings(studioPro)).autoFix) return;
                const now = Date.now();
                const recent = (recentFixes.get(id) ?? []).filter(t => now - t < AUTO_FIX_WINDOW_MS);
                if (recent.length >= MAX_AUTO_FIXES) return;
                if ((await fixFlow(studioPro, id, changed.documentType as FlowType, true)) === "fixed") recent.push(now);
                recentFixes.set(id, recent);
            }, settings.autoFixDelay * 1000)
        );
    });
}
