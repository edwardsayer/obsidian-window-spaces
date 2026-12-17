import { describe, expect, test, vi } from "vitest";
import { initI18n } from "../src/i18n";
import { PopoutNativeRibbon, getMainRibbonActions } from "../src/popout/nativeRibbon";

initI18n("en");

function mainRibbon() {
  const ribbonItemsEl = document.createElement("div");
  const make = (id: string, hidden = false) => {
    const buttonEl = document.createElement("div");
    ribbonItemsEl.appendChild(buttonEl);
    return { id, icon: "dice", title: id, hidden, buttonEl, callback: vi.fn() };
  };
  const graph = make("graph");
  const hiddenItem = make("hidden", true);
  const palette = make("palette");
  // items array order differs from on-screen order: the ribbon's DOM order wins.
  const items = [palette, hiddenItem, graph];
  return { app: { workspace: { leftRibbon: { items, ribbonItemsEl } } } as any, graph, palette, ribbonItemsEl };
}

function host(sides: { left: boolean; right: boolean }) {
  return {
    isSideAvailable: (_win: Window, side: "left" | "right") => sides[side],
    isSideOpen: vi.fn(() => true),
    toggleSide: vi.fn(),
    showSideMenu: vi.fn(),
  };
}

describe("native ribbon", () => {
  test("mirrors visible main ribbon actions in on-screen order", () => {
    const { app } = mainRibbon();
    expect(getMainRibbonActions(app).map((item) => item.id)).toEqual(["graph", "palette"]);
  });

  test("renders sidebar toggles then actions, and buttons call through", () => {
    const { app, graph } = mainRibbon();
    const h = host({ left: true, right: true });
    const ribbon = new PopoutNativeRibbon(app, h);
    ribbon.render(window);
    const el = document.body.querySelector(".window-spaces-native-ribbon")!;
    expect(document.body.classList.contains("window-spaces-native-ribbon-chrome")).toBe(true);
    const buttons = Array.from(el.querySelectorAll<HTMLElement>(".side-dock-ribbon-action"));
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Toggle left sidebar",
      "Toggle right sidebar",
      "graph",
      "palette",
    ]);
    buttons[1].click();
    expect(h.toggleSide).toHaveBeenCalledWith(window, "right");
    buttons[2].click();
    expect(graph.callback).toHaveBeenCalled();
    ribbon.destroy();
    expect(document.body.querySelector(".window-spaces-native-ribbon")).toBeNull();
    expect(document.body.classList.contains("window-spaces-native-ribbon-chrome")).toBe(false);
  });

  test("only shows toggles for sides that have a sidebar", () => {
    const { app } = mainRibbon();
    const ribbon = new PopoutNativeRibbon(app, host({ left: true, right: false }));
    ribbon.render(window);
    expect(document.body.querySelectorAll(".window-spaces-native-ribbon-toggle")).toHaveLength(1);
    ribbon.destroy();
  });

  test("re-renders when the main ribbon changes", async () => {
    const { app, ribbonItemsEl } = mainRibbon();
    const ribbon = new PopoutNativeRibbon(app, host({ left: true, right: true }));
    ribbon.render(window);
    const extra = document.createElement("div");
    ribbonItemsEl.appendChild(extra);
    app.workspace.leftRibbon.items.push({ id: "daily", icon: "calendar", title: "daily", buttonEl: extra, callback: vi.fn() });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const labels = Array.from(document.body.querySelectorAll(".window-spaces-native-ribbon-actions .side-dock-ribbon-action")).map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(["graph", "palette", "daily"]);
    ribbon.destroy();
  });
});
