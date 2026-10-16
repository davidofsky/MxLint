import { ComponentContext, IComponent, getStudioProApi } from "@mendix/extensions-api";
import { fixActiveFlow, loadSettings, saveSettings } from "../studio";
import { DEFAULT_SETTINGS } from "../core/settings";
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
            },
            async onReset() {
                settings = { ...DEFAULT_SETTINGS };
                await saveSettings(studioPro, settings);
                view = renderPane(root, settings, handlers);
                view.setStatus("Settings reset to defaults", "ok");
            },
            async onFix() {
                const result = await fixActiveFlow(studioPro);
                if (result === "fixed") view.setStatus("Layout fixed", "ok");
                else if (result === "unchanged") view.setStatus("Already tidy", "info");
                else if (result === "no-flow") view.setStatus("Open a microflow or nanoflow first", "error");
                else view.setStatus("Could not fix this flow", "error");
            }
        };
        let view = renderPane(root, settings, handlers);
    }
};
