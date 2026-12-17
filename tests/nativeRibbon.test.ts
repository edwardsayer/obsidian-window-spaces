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

  test("renders the main ribbon actions, and buttons call through", () => {
    const { app, graph } = mainRibbon();
    const h = host({ left: true, right: true });
    const ribbon = new PopoutNativeRibbon(app, h);
    ribbon.render(window);
    const el = document.body.querySelector(".window-spaces-native-ribbon")!;
    expect(document.body.classList.contains("window-spaces-native-ribbon-chrome")).toBe(true);
    const buttons = Array.from(el.querySelectorAll<HTMLElement>(".side-dock-ribbon-action"));
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["graph", "palette"]);
    buttons[0].click();
    expect(graph.callback).toHaveBeenCalled();
    ribbon.destroy();
    expect(document.body.querySelector(".window-spaces-native-ribbon")).toBeNull();
    expect(document.body.classList.contains("window-spaces-native-ribbon-chrome")).toBe(false);
  });

  test("puts the sidebar toggles at the ends of the corner tab headers, like the main window", () => {
    const { app } = mainRibbon();
    const root = document.body.createDiv({ cls: "workspace-split mod-root" });
    const group = (corner: string) => {
      const tabs = root.createDiv({ cls: `workspace-tabs mod-top ${corner}` });
      const header = tabs.createDiv({ cls: "workspace-tab-header-container" });
      header.createDiv({ cls: "workspace-tab-header-container-inner" });
      return header;
    };
    const leftHeader = group("mod-top-left-space");
    const rightHeader = group("mod-top-right-space");
    const h = host({ left: true, right: true });
    const ribbon = new PopoutNativeRibbon(app, h);
    ribbon.render(window);
    ribbon.updateToggles(window);
    expect(leftHeader.firstElementChild?.getAttribute("aria-label")).toBe("Toggle left sidebar");
    expect(rightHeader.lastElementChild?.getAttribute("aria-label")).toBe("Toggle right sidebar");
    expect(leftHeader.classList.contains("window-spaces-toggle-header-left")).toBe(true);
    expect(document.body.querySelector(".window-spaces-native-ribbon .window-spaces-native-ribbon-toggle")).toBeNull();
    (rightHeader.lastElementChild as HTMLElement).click();
    expect(h.toggleSide).toHaveBeenCalledWith(window, "right");
    ribbon.destroy();
    expect(document.body.querySelectorAll(".window-spaces-native-ribbon-toggle")).toHaveLength(0);
    expect(leftHeader.classList.contains("window-spaces-toggle-header-left")).toBe(false);
    root.remove();
  });

  test("only creates toggles for sides that have a sidebar", () => {
    const { app } = mainRibbon();
    const root = document.body.createDiv({ cls: "workspace-split mod-root" });
    const tabs = root.createDiv({ cls: "workspace-tabs mod-top mod-top-left-space mod-top-right-space" });
    tabs.createDiv({ cls: "workspace-tab-header-container" });
    const ribbon = new PopoutNativeRibbon(app, host({ left: true, right: false }));
    ribbon.render(window);
    ribbon.updateToggles(window);
    expect(document.body.querySelectorAll(".window-spaces-native-ribbon-toggle")).toHaveLength(1);
    ribbon.destroy();
    root.remove();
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
