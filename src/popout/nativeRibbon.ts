import { App, setIcon } from "obsidian";
import { t } from "../i18n";
import { PopoutSide } from "../shared/popoutLayout";

/**
 * "Native ribbon" popout chrome: instead of the two Activity Bars, a popout gets a left ribbon like the main
 * window's. It holds left/right sidebar toggles followed by a mirror of the main window's ribbon actions
 * (core and plugin actions, in the user's order, hidden ones left out). Sidebar views are switched with the
 * sidebars' own tab headers, as in the main window.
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

export class PopoutNativeRibbon {
  private ribbons = new Map<Window, HTMLElement>();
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

  /** Refresh only the sidebar toggles' open/closed state. */
  updateToggles(win: Window): void {
    const ribbon = this.ribbons.get(win);
    if (!ribbon) return;
    ribbon.querySelectorAll<HTMLElement>("[data-window-spaces-side]").forEach((btn) => {
      const side = btn.dataset.windowSpacesSide as PopoutSide;
      btn.classList.toggle("is-active", this.host.isSideOpen(win, side));
    });
  }

  remove(win: Window): void {
    this.ribbons.get(win)?.remove();
    this.ribbons.delete(win);
    win.document?.body?.classList.remove("window-spaces-native-ribbon-chrome");
    if (this.ribbons.size === 0) this.disconnect();
  }

  destroy(): void {
    Array.from(this.ribbons.keys()).forEach((win) => this.remove(win));
    this.disconnect();
  }

  private fill(win: Window, ribbon: HTMLElement): void {
    ribbon.empty();
    const toggles = ribbon.createDiv({ cls: "side-dock-actions window-spaces-native-ribbon-toggles" });
    (["left", "right"] as PopoutSide[]).forEach((side) => {
      if (!this.host.isSideAvailable(win, side)) return;
      const btn = toggles.createDiv({
        cls: "clickable-icon side-dock-ribbon-action window-spaces-native-ribbon-toggle",
        attr: {
          "aria-label": side === "left" ? t("activityBar.toggleLeftSidebar") : t("activityBar.toggleRightSidebar"),
          "data-tooltip-position": "right",
          "data-window-spaces-side": side,
        },
      });
      setIcon(btn, SIDE_ICONS[side]);
      btn.addEventListener("click", () => this.host.toggleSide(win, side));
      btn.addEventListener("contextmenu", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        this.host.showSideMenu(win, evt, side);
      });
    });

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
