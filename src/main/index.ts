import { ComponentContext, IComponent, StudioProApi, getStudioProApi } from "@mendix/extensions-api";
import { DEFAULT_SETTINGS } from "../core/settings";
import { FLOW_TYPES, FlowType, fixActiveFlow, fixFlow, fixFlowWithGeometry, isFlowType, loadSettings } from "../studio";

/**
 * Safety net against fixing in circles: a fix that finds the flow exactly as its previous fix saved it should change
 * nothing; after this many in a row that still do, auto-fix stops for that flow until something else changes it.
 */
const MAX_REPEATED_FIXES = 3;
/** A fix that has not finished after this long (a save that never completes) no longer blocks the next one. */
const FIX_TIMEOUT_MS = 10_000;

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
                            await studioPro.ui.messageBoxes.show("info", "Open a microflow, nanoflow or rule first.");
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
 * "Fix layout" on right-clicking a microflow, nanoflow or rule in the App Explorer. Studio Pro (checked up to 11.12.6) only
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
 * and undo/redo does not trigger a fix, so an undone fix stays undone.
 *
 * One fix runs at a time per flow: changes made while it runs (including its own save) lead to one more fix afterwards,
 * not to fixes running side by side. That extra fix finds nothing to change (the fix is idempotent) unless you changed
 * something, and saves nothing then. The open document is tracked from editor events and the settings are read once per
 * fix, so a change itself costs no calls to Studio Pro.
 */
function startAutoFix(studioPro: StudioProApi) {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    /** Per flow: when its running fix started. */
    const running = new Map<string, number>();
    const changedWhileRunning = new Set<string>();
    /** Per flow: the geometry its last fix saved, and how many fixes in a row changed exactly that again. */
    const lastSaved = new Map<string, string>();
    const repeated = new Map<string, number>();
    let delay = DEFAULT_SETTINGS.autoFixDelay;
    let activeId: string | undefined;

    void studioPro.ui.editors.getActiveDocument().then(active => (activeId ??= active?.documentId));
    studioPro.ui.editors.addEventListener("activeDocumentChanged", ({ info }) => {
        activeId = info?.documentId;
    });
    void loadSettings(studioPro).then(settings => (delay = settings.autoFixDelay));

    const isRunning = (id: string) => {
        const since = running.get(id);
        return since !== undefined && Date.now() - since < FIX_TIMEOUT_MS;
    };

    const schedule = (id: string, type: FlowType) => {
        clearTimeout(timers.get(id));
        timers.set(id, setTimeout(() => void run(id, type), delay * 1000));
    };

    const run = async (id: string, type: FlowType) => {
        timers.delete(id);
        if (isRunning(id)) {
            changedWhileRunning.add(id);
            return;
        }
        const started = Date.now();
        running.set(id, started);
        try {
            const settings = await loadSettings(studioPro);
            delay = settings.autoFixDelay;
            if (!settings.autoFix) return;
            if ((repeated.get(id) ?? 0) >= MAX_REPEATED_FIXES) {
                // Skip the change the last fix's own save caused; after that nothing saves, so the next change is yours.
                repeated.set(id, 0);
                lastSaved.delete(id);
                return;
            }
            const { result, before, after } = await fixFlowWithGeometry(studioPro, id, type, true, settings);
            // The same flow as the last fix saved, and changed again: the fix goes in circles.
            const again = result === "fixed" && before !== undefined && before === lastSaved.get(id);
            repeated.set(id, again ? (repeated.get(id) ?? 0) + 1 : 0);
            if (result === "fixed" && after !== undefined) lastSaved.set(id, after);
        } finally {
            if (running.get(id) === started) running.delete(id);
            if (changedWhileRunning.delete(id) && id === activeId) schedule(id, type);
        }
    };

    studioPro.app.projectChanges.addEventListener("documentsChanged", ({ documents, source }) => {
        if (source.type === "UndoRedo") return;
        const changed = documents.find(d => d.documentId === activeId && isFlowType(d.documentType));
        if (!changed) return;
        if (isRunning(changed.documentId)) changedWhileRunning.add(changed.documentId);
        else schedule(changed.documentId, changed.documentType as FlowType);
    });
}
