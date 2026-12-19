import {
  createEffect,
  on,
  onCleanup,
  onMount,
  type Component,
  type JSX,
} from "solid-js";
import Navbar from "./app/shared/Navbar";
import { Toaster } from "solid-sonner";
import { Portal } from "solid-js/web";
import { settingsStore } from "./store";
import { seedStarterScenarioIfNeeded } from "./services/db/scenarios";

const Layout: Component = (props: { children?: JSX.Element }) => {
  onMount(() => {
    const visualViewport = window.visualViewport;
    const updateAppHeight = () => {
      const height = visualViewport?.height ?? window.innerHeight;
      const rootStyle = document.documentElement.style;

      rootStyle.setProperty("--app-height", `${height}px`);
      rootStyle.setProperty("--app-height-80", `${height * 0.8}px`);
      rootStyle.setProperty("--app-height-85", `${height * 0.85}px`);
    };

    updateAppHeight();
    window.addEventListener("resize", updateAppHeight);
    visualViewport?.addEventListener("resize", updateAppHeight);

    onCleanup(() => {
      window.removeEventListener("resize", updateAppHeight);
      visualViewport?.removeEventListener("resize", updateAppHeight);

      const rootStyle = document.documentElement.style;
      rootStyle.removeProperty("--app-height");
      rootStyle.removeProperty("--app-height-80");
      rootStyle.removeProperty("--app-height-85");
    });
  });

  onMount(async () => {
    try {
      await seedStarterScenarioIfNeeded();
    } catch (err) {
      console.error("Failed to initialize starter scenario:", err);
    }
  });
  createEffect(
    on(
      () => ({
        ui: settingsStore.settings.UI.uiScale,
        font: settingsStore.settings.UI.fontSize,
        theme: settingsStore.settings.UI.theme,
      }),
      ({ ui, font, theme }) => {
        document.documentElement.style.setProperty("--ui-scale", ui.toString());
        document.documentElement.style.setProperty(
          "--text-scale",
          font.toString(),
        );

        if (theme === "system") {
          document.documentElement.removeAttribute("data-theme");
        } else {
          document.documentElement.setAttribute(
            "data-theme",
            theme === "light" ? "nord" : "forest",
          );
        }
      },
    ),
  );
  return (
    <>
      <div class="app-shell flex w-full flex-col">
        <Navbar />
        <main>{props.children}</main>
      </div>
      <Portal>
        <Toaster toastOptions={{ style: { "z-index": "100" } }} />
      </Portal>
    </>
  );
};

export default Layout;
