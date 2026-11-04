import { ComponentContext, IComponent, getStudioProApi } from "@mendix/extensions-api";
import { fixActiveFlow, loadSettings, saveSettings } from "../studio";
import { DEFAULT_SETTINGS } from "../core/settings";
import { checkActiveDocumentNames, rename } from "../naming";
import { PaneHandlers, renderPane } from "./view";

export const component: IComponent = {
    async loaded(componentContext: ComponentContext) {
        const studioPro = getStudioProApi(componentContext);
        const preferences = await studioPro.ui.preferences.getPreferences();
        document.documentElement.dataset.theme = preferences.theme === "Dark" ? "dark" : "light";

        let settings = await loadSettings(studioPro);
        const root = document.getElementById("root")!;
        const handlers: PaneHandlers = {
            async onChange(change) {
                settings = { ...settings, ...change };
                await saveSettings(studioPro, settings);
                view.setStatus("Settings saved", "ok");
                if ("entityFirstVariables" in change) void checkNames();
            },
            async onReset() {
                settings = { ...DEFAULT_SETTINGS };
                await saveSettings(studioPro, settings);
                view = renderPane(root, settings, handlers);
                view.setStatus("Settings reset to defaults", "ok");
                void checkNames();
            },
            async onFix() {
                const result = await fixActiveFlow(studioPro);
                if (result === "fixed") view.setStatus("Layout fixed", "ok");
                else if (result === "unchanged") view.setStatus("Already tidy", "info");
                else if (result === "no-flow") view.setStatus("Open a microflow, nanoflow or rule first", "error");
                else view.setStatus("Could not fix this flow", "error");
            }
        };
        let view = renderPane(root, settings, handlers);

        /** Checks the names of the open document; only the latest check is shown. */
        let checks = 0;
        const checkNames = async () => {
            clearTimeout(timer);
            const check = ++checks;
            view.setNamesBusy(true);
            const report = await checkActiveDocumentNames(studioPro).catch(error => {
                console.error("MxLint could not check names.", error);
                return "failed" as const;
            });
            if (check !== checks) return;
            view.setNamesBusy(false);
            if (report === "failed") return view.showNames("Could not check the names.", "");
            if (report === "no-document") return view.showNames("No document open.", "");
            const heading = report.documentName;
            if (report.note) return view.showNames(heading, report.note);
            if (report.issues.length === 0) return view.showNames(heading, "All names follow the conventions.");
            view.showNames(
                heading,
                report.issues.map(issue => ({
                    issue,
                    rename: issue.renamable
                        ? async (newName: string) => {
                              const error = await rename(studioPro, report, issue, newName);
                              if (!error) await checkNames();
                              return error;
                          }
                        : undefined
                }))
            );
        };

        // Check again when another document is opened, and shortly after the open one changes or anything is renamed.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const checkSoon = () => {
            clearTimeout(timer);
            view.setNamesBusy(true);
            timer = setTimeout(checkNames, 1000);
        };
        studioPro.ui.editors.addEventListener("activeDocumentChanged", () => void checkNames());
        studioPro.app.projectChanges.addEventListener("elementsRenamed", checkSoon);
        studioPro.app.projectChanges.addEventListener("documentsChanged", async ({ documents }) => {
            const active = await studioPro.ui.editors.getActiveDocument();
            if (documents.some(d => d.documentId === active?.documentId)) checkSoon();
        });
        void checkNames();
    }
};
