import { App, setIcon } from "obsidian";
import { t } from "../i18n";
import { PopoutSide } from "../shared/popoutLayout";

/**
 * "Native ribbon" popout chrome: instead of the two Activity Bars, a popout gets a left ribbon like the main
 * window's: a mirror of the main window's ribbon actions (core and plugin actions, in the user's order, hidden
 * ones left out). The left/right sidebar toggles sit where the main window has them: at the start of the top-left
 * tab header and the end of the top-right one. Sidebar views are switched with the sidebars' own tab headers.
 *
 * The mirror follows the main ribbon live: a MutationObserver on the main ribbon's item container re-renders
 * every popout ribbon when actions are added, removed, reordered or hidden.
 */

/** INTERNAL API: Workspace.leftRibbon - no public API exposes the main ribbon's items. */
interface RibbonItem {
  id?: string;
  icon?: string;
  title?: string;
  hidden?: boolean;
  buttonEl?: HTMLElement;
  callback?: (evt: MouseEvent) => unknown;
}

interface WorkspaceRibbon {
  items?: RibbonItem[];
  ribbonItemsEl?: HTMLElement;
}

export interface NativeRibbonHost {
  /** Sides whose sidebar can be toggled in this window. */
  isSideAvailable(win: Window, side: PopoutSide): boolean;
  isSideOpen(win: Window, side: PopoutSide): boolean;
  toggleSide(win: Window, side: PopoutSide): void;
  showSideMenu(win: Window, evt: MouseEvent, side: PopoutSide): void;
}

const SIDE_ICONS: Record<PopoutSide, string> = { left: "sidebar-left", right: "sidebar-right" };

/** Main-window ribbon actions in on-screen order, skipping hidden ones. */
export function getMainRibbonActions(app: App): RibbonItem[] {
  const ribbon = (app.workspace as unknown as { leftRibbon?: WorkspaceRibbon }).leftRibbon;
  const items = (ribbon?.items ?? []).filter((item) => !item.hidden && typeof item.callback === "function");
  const order = Array.from(ribbon?.ribbonItemsEl?.children ?? []);
  const position = (item: RibbonItem): number => {
    const index = item.buttonEl ? order.indexOf(item.buttonEl) : -1;
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => position(a.item) - position(b.item) || a.index - b.index)
    .map(({ item }) => item);
}

/**
 * The tab header in the window's top-left (or top-right) corner, where the main window puts its sidebar toggles.
 * Uses on-screen position when laid out (hidden sidebar columns have no width), else Obsidian's corner classes.
 */
export function findCornerTabHeader(win: Window, side: PopoutSide): HTMLElement | null {
  const groups = Array.from(
    win.document.querySelectorAll<HTMLElement>(".workspace-split.mod-root .workspace-tabs.mod-top"),
  );
  const shown = groups
    .map((el) => ({ el, rect: el.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width > 0 && rect.height > 0);
  let group: HTMLElement | null = null;
  if (shown.length > 0) {
    shown.sort((a, b) => (side === "left" ? a.rect.left - b.rect.left : b.rect.right - a.rect.right));
    group = shown[0].el;
  } else {
    group = groups.find((el) => el.classList.contains(side === "left" ? "mod-top-left-space" : "mod-top-right-space")) ?? null;
  }
  return group?.querySelector<HTMLElement>(":scope > .workspace-tab-header-container") ?? null;
}

export class PopoutNativeRibbon {
  private ribbons = new Map<Window, HTMLElement>();
  private toggles = new Map<Window, Partial<Record<PopoutSide, HTMLElement>>>();
  private observer: MutationObserver | null = null;

  constructor(private app: App, private host: NativeRibbonHost) {}

  render(win: Window): void {
    const body = win.document?.body;
    if (!body) return;
    let ribbon = this.ribbons.get(win);
    if (!ribbon || !ribbon.isConnected) {
      ribbon = body.createDiv({ cls: "window-spaces-native-ribbon workspace-ribbon side-dock-ribbon mod-left" });
      this.ribbons.set(win, ribbon);
    }
    body.classList.add("window-spaces-native-ribbon-chrome");
    this.fill(win, ribbon);
    this.observeMainRibbon();
  }

  /** Refresh the sidebar toggles: their open/closed state and their place in the tab headers. */
  updateToggles(win: Window): void {
    const toggles = this.toggles.get(win);
    if (!toggles) return;
    (["left", "right"] as PopoutSide[]).forEach((side) => {
      const btn = toggles[side];
      if (!btn) return;
      btn.classList.toggle("is-active", this.host.isSideOpen(win, side));
      const container = findCornerTabHeader(win, side);
      if (!container) return;
      // Mark the header that holds the toggle; CSS keeps it clear of the macOS traffic lights whichever tab group
      // is in the corner (Obsidian's mod-top-left-space can stay on a hidden sidebar column).
      const cornerClass = `window-spaces-toggle-header-${side}`;
      win.document.querySelectorAll(`.${cornerClass}`).forEach((el) => {
        if (el !== container) el.classList.remove(cornerClass);
      });
      container.classList.add(cornerClass);
      if (side === "left" && container.firstElementChild !== btn) container.prepend(btn);
      if (side === "right" && container.lastElementChild !== btn) container.append(btn);
    });
  }

  remove(win: Window): void {
    this.removeToggles(win);
    this.ribbons.get(win)?.remove();
    this.ribbons.delete(win);
    win.document?.body?.classList.remove("window-spaces-native-ribbon-chrome");
    if (this.ribbons.size === 0) this.disconnect();
  }

  destroy(): void {
    Array.from(this.ribbons.keys()).forEach((win) => this.remove(win));
    this.disconnect();
  }

  private removeToggles(win: Window): void {
    win.document
      ?.querySelectorAll(".window-spaces-toggle-header-left, .window-spaces-toggle-header-right")
      .forEach((el) => el.classList.remove("window-spaces-toggle-header-left", "window-spaces-toggle-header-right"));
    const toggles = this.toggles.get(win);
    toggles?.left?.remove();
    toggles?.right?.remove();
    this.toggles.delete(win);
  }

  private fill(win: Window, ribbon: HTMLElement): void {
    ribbon.empty();
    this.removeToggles(win);
    const toggles: Partial<Record<PopoutSide, HTMLElement>> = {};
    (["left", "right"] as PopoutSide[]).forEach((side) => {
      if (!this.host.isSideAvailable(win, side)) return;
      // Obsidian's own sidebar-toggle-button classes give the toggles the main window's look and no-drag region.
      const btn = win.document.createElement("div");
      btn.className = `sidebar-toggle-button mod-${side} window-spaces-native-ribbon-toggle`;
      btn.setAttribute("aria-label", side === "left" ? t("activityBar.toggleLeftSidebar") : t("activityBar.toggleRightSidebar"));
      btn.setAttribute("data-tooltip-position", "bottom");
      btn.setAttribute("data-window-spaces-side", side);
      const icon = btn.createDiv({ cls: "clickable-icon" });
      setIcon(icon, SIDE_ICONS[side]);
      btn.addEventListener("click", () => this.host.toggleSide(win, side));
      btn.addEventListener("contextmenu", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        this.host.showSideMenu(win, evt, side);
      });
      toggles[side] = btn;
    });
    this.toggles.set(win, toggles);

    const actions = ribbon.createDiv({ cls: "side-dock-actions window-spaces-native-ribbon-actions" });
    getMainRibbonActions(this.app).forEach((item) => {
      const btn = actions.createDiv({
        cls: "clickable-icon side-dock-ribbon-action",
        attr: { "aria-label": item.title ?? item.id ?? "", "data-tooltip-position": "right" },
      });
      if (item.icon) setIcon(btn, item.icon);
      btn.addEventListener("click", (evt) => {
        try {
          void item.callback?.(evt);
        } catch (error) {
          console.error("Window Spaces: ribbon action failed", item.id, error);
        }
      });
    });
    this.updateToggles(win);
  }

  private observeMainRibbon(): void {
    if (this.observer) return;
    const ribbon = (this.app.workspace as unknown as { leftRibbon?: WorkspaceRibbon }).leftRibbon;
    const target = ribbon?.ribbonItemsEl;
    if (!target || typeof MutationObserver === "undefined") return;
    this.observer = new MutationObserver(() => {
      this.ribbons.forEach((el, win) => {
        if (win.closed || !el.isConnected) {
          this.ribbons.delete(win);
          this.toggles.delete(win);
          return;
        }
        this.fill(win, el);
      });
    });
    this.observer.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "aria-label"] });
  }

  private disconnect(): void {
    this.observer?.disconnect();
    this.observer = null;
  }
}
