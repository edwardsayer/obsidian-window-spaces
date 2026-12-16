import { App, EventRef, FuzzySuggestModal, Menu, Notice, Scope, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import { t } from "../i18n";
import type {
  StickyFloatLayoutEntry,
  StickyPanelSplitGroup,
  StickyPanelSplitLeaf,
  StickyRailSideState,
  StickySpaceLayoutData,
  WindowLayout,
} from "../types";
import {
  STICKY_COLLAPSED_CLASS,
  STICKY_COLLAPSED_PILL_CLASS,
  STICKY_FLASH_CLASS,
  STICKY_FLOAT_CLASS,
  STICKY_ICON_BADGE_CLASS,
  STICKY_ICON_CLASS,
  STICKY_NOTE_COLOR_PRESETS,
  STICKY_NOTE_TINT_CLASS,
  STICKY_PANEL_OPEN_CLASS,
  STICKY_RAIL_CLASS,
  STICKY_RAIL_DRAGGING_CLASS,
  STICKY_RAIL_FLUSH_EDGE_CLASS,
  STICKY_RAIL_LEFT_CLASS,
  STICKY_RAIL_PANEL_CLASS,
  STICKY_RAIL_RIGHT_CLASS,
  STICKY_SHADE_CLASS,
  STICKY_SIMPLIFY_CLASS,
  STICKY_TAB_CONTROLS_CLASS,
  createStickyIconButton,
  removeStickyChromeFromDocument,
  resolveStickyNoteColor,
} from "./stickyChrome";
import { RouteCandidateTab, decideStickyRoute } from "./stickyRouter";
import { getStickyCompatInfo, isStickyDocumentViewType } from "./stickyCompat";
import { getWorkspaceActiveFileTracker } from "../shared/workspaceInterceptor";
import {
  StickyStore,
  createDefaultStickyLayoutData,
  createDefaultStickyRailSideState,
  resolveRailItemsForSpace,
  resolveRailSideVisibility,
  sanitizeStickyLayoutData,
} from "./stickyStore";
import {
  STICKY_DEFAULT_PANEL_WIDTH,
  StickyHostBridge,
  StickyRailSide,
  StickyRailViewItem,
  StickyRect,
} from "./stickyTypes";
import {
  ElectronBrowserWindow,
  applyAlwaysOnTop,
  applyBoundsWithTolerance,
  cloneRect,
  computeEdgeSnap,
  computeNonOverlappingIconPos,
  computeSafeInwardRailRect,
  getBrowserWindow,
  getCursorScreenPoint,
  getDisplayForPoint,
  getDisplayForRect,
  getDisplayMetrics,
  hasAdjacentDisplayAtEdge,
  hasAnyDisplayBeyondEdge,
  isWithinBoundsTolerance,
  readEdgeSnapThreshold,
  readRibbonWidth,
} from "./stickyWindow";

interface FloatRecord {
  id: number;
  floatingId: string | null;
  win: Window;
  bw: ElectronBrowserWindow | null;
  onTop: boolean;
  simplify: boolean;
  opacity: number;
  skipTaskbar: boolean;
  collapseMode: "none" | "shade" | "icon";
  expandedBounds: StickyRect | null;
  topBtn: HTMLButtonElement | null;
  iconBadgeEl: HTMLElement | null;
}

interface RailSideContext {
  side: StickyRailSide;
  win: Window | null;
  bw: ElectronBrowserWindow | null;
  opening: boolean;
  railY: number;
  railContentHeight: number;
  railMinWidth: number;
  hovered: boolean;
  suppressHoverUntil: number;
  collapseHoverTimer: number | null;
  dpiSettleTimers: number[];
  items: StickyRailViewItem[];
  buttons: Map<string, HTMLButtonElement>;
  panelLeaves: Map<string, WorkspaceLeaf>;
  panelOpen: boolean;
  activePanel: string;
  panelPinned: boolean;
}

const RAIL_SIDES: StickyRailSide[] = ["left", "right"];
const RAIL_HEIGHT_FALLBACK = 440;
const PANEL_HEIGHT_DEFAULT = 560;
const FLOAT_WIDTH_DEFAULT = 520;
const FLOAT_HEIGHT_DEFAULT = 440;

const DEFAULT_ICON_BY_VIEW: Record<string, string> = {
  "file-explorer": "folder",
  search: "search",
  outline: "list-tree",
  backlink: "links-coming-in",
  tag: "tags",
  bookmarks: "bookmark",
};

interface PatchedMethodRecord {
  target: Record<string, unknown>;
  key: string;
  orig: unknown;
  wrapper: unknown;
  hadOwn: boolean;
}

function patchMethodPrototypeSafe(
  target: Record<string, unknown>,
  key: string,
  wrapper: unknown,
): PatchedMethodRecord {
  const hadOwn = Object.prototype.hasOwnProperty.call(target, key);
  const orig = target[key];
  target[key] = wrapper;
  return { target, key, orig, wrapper, hadOwn };
}

function restorePatchedMethod(rec: PatchedMethodRecord): void {
  if (rec.target[rec.key] !== rec.wrapper) return;
  if (rec.hadOwn) {
    rec.target[rec.key] = rec.orig;
  } else {
    delete rec.target[rec.key];
  }
}

function getLeafWindow(
  target: { view?: { containerEl?: HTMLElement }; containerEl?: HTMLElement } | null | undefined,
): Window | null {
  return (target?.view?.containerEl ?? target?.containerEl)?.ownerDocument?.defaultView ?? null;
}

function getLeafId(leaf: WorkspaceLeaf): string {
  // INTERNAL API: WorkspaceLeaf.id - unique leaf identifier used by Space Router candidate matching.
  return (leaf as unknown as { id?: string }).id ?? "";
}

function createRailSideContext(side: StickyRailSide): RailSideContext {
  return {
    side,
    win: null,
    bw: null,
    opening: false,
    railY: 120,
    railContentHeight: RAIL_HEIGHT_FALLBACK,
    railMinWidth: 33,
    hovered: false,
    suppressHoverUntil: 0,
    collapseHoverTimer: null,
    dpiSettleTimers: [],
    items: [],
    buttons: new Map(),
    panelLeaves: new Map(),
    panelOpen: false,
    activePanel: "file-explorer",
    panelPinned: false,
  };
}

async function openBlankPopout(
  app: App,
  opts: { x?: number; y?: number; width: number; height: number; size?: { width: number; height: number } },
  beforePoll?: () => void,
): Promise<{ leaf: WorkspaceLeaf; win: Window } | null> {
  const workspace = app.workspace as unknown as {
    openPopoutLeaf?: (opts?: { x?: number; y?: number; width?: number; height?: number; size?: { width: number; height: number } }) => WorkspaceLeaf;
  };
  // INTERNAL API: Workspace.openPopoutLeaf - must preserve `this` binding.
  if (typeof workspace.openPopoutLeaf !== "function") {
    new Notice("Sticky Space: openPopoutLeaf unavailable");
    return null;
  }
  beforePoll?.();
  const leaf = workspace.openPopoutLeaf(opts);
  if (!leaf) {
    return null;
  }
  for (let i = 0; i < 40; i += 1) {
    const doc = leaf.view?.containerEl?.ownerDocument;
    const candidate = doc?.defaultView ?? null;
    if (candidate && candidate !== window && doc.location.href === "about:blank") {
      return { leaf, win: candidate };
    }
    await new Promise<void>((r) => window.setTimeout(r, 25));
  }
  return null;
}

function openStickyQuickOpenModal(app: App, onPick: (file: TFile) => void): void {
  class StickyQuickOpenModal extends FuzzySuggestModal<TFile> {
    constructor(a: App) {
      super(a);
      this.setPlaceholder(t("sticky.quickOpenPlaceholder"));
    }
    getItems(): TFile[] {
      return this.app.vault.getMarkdownFiles();
    }
    getItemText(file: TFile): string {
      return file.path;
    }
    onChooseItem(file: TFile): void {
      onPick(file);
    }
  }
  new StickyQuickOpenModal(app).open();
}

export class StickySpaceManager {
  private readonly store: StickyStore;
  private activeLayout: WindowLayout | null = null;
  private state: StickySpaceLayoutData = createDefaultStickyLayoutData();

  private readonly rails: Record<StickyRailSide, RailSideContext> = {
    left: createRailSideContext("left"),
    right: createRailSideContext("right"),
  };

  private floatsHidden = false;
  private floats: FloatRecord[] = [];
  private activeFloatId: number | null = null;
  private nextFloatId = 1;
  private lastSyncedFloatFilePath: string | null = null;

  private stickyWindows = new WeakSet<Window>();
  private pendingStickyOpenTokens = 0;
  private pendingStickyRailSide: StickyRailSide | null = null;
  private deferredRailShowMap = new Map<Window, { realBw: ElectronBrowserWindow; release: (showNow: boolean) => void }>();

  private patchedRouterMethods: PatchedMethodRecord[] = [];
  private internalLeafCreationDepth = 0;
  private lastFloatTabDragAt = 0;
  private tabDragListenerCleanups = new Map<Document, () => void>();
  private warnedCompatViews = new Set<string>();
  private eventRefs: EventRef[] = [];
  private metaEventRefs: EventRef[] = [];
  private railScope: Scope | null = null;
  private railScopePushed = false;
  private saveTimer: number | null = null;
  private isAppQuitting = false;

  constructor(private readonly app: App, private readonly host: StickyHostBridge) {
    this.store = new StickyStore(host);
  }

  private getRailState(side: StickyRailSide, source: StickySpaceLayoutData = this.state): StickyRailSideState {
    if (side === "left") return source.rail;
    if (!source.rightRail) {
      source.rightRail = createDefaultStickyRailSideState();
    }
    return source.rightRail;
  }

  private getOpenRailContexts(): RailSideContext[] {
    return RAIL_SIDES.map((s) => this.rails[s]).filter((ctx) => Boolean(ctx.win && !ctx.win.closed));
  }

  private getRailContextByWindow(win: Window | null | undefined): RailSideContext | null {
    if (!win) return null;
    for (const side of RAIL_SIDES) {
      const ctx = this.rails[side];
      if (ctx.win && !ctx.win.closed && ctx.win === win) return ctx;
    }
    return null;
  }

  async initialize(): Promise<void> {
    await this.store.migrateLegacyIfNeeded();
    if (this.store.findStickySpaces().length === 0) {
      this.store.ensureDefaultStickySpace();
      await this.host.saveSpaces();
    }
    for (const s of this.store.findStickySpaces()) {
      if (s.sticky?.active) continue;
      for (const railState of [s.sticky?.rail, s.sticky?.rightRail]) {
        for (const fid of this.getCandidateRailFloatingIds(railState)) {
          const orphanedRail = this.findWindowByFloatingId(fid);
          if (orphanedRail && !this.getRailContextByWindow(orphanedRail)) {
            this.deferredRailShowMap.get(orphanedRail)?.release(false);
            orphanedRail.close();
          }
        }
      }
    }
    const activeSpace = this.store.findStickySpaces().find((s) => s.sticky?.active);
    if (activeSpace) {
      await this.openSpace(activeSpace.id);
    }
  }

  isOpen(): boolean {
    return this.getOpenRailContexts().length > 0;
  }

  getActiveSpaceId(): string | null {
    return this.isOpen() && this.activeLayout ? this.activeLayout.id : null;
  }

  isSidePanelOpen(side: StickyRailSide): boolean {
    const ctx = this.rails[side];
    return Boolean(ctx.win && !ctx.win.closed && ctx.panelOpen);
  }

  toggleSidePanel(side: StickyRailSide): void {
    const ctx = this.rails[side];
    if (!ctx.win || ctx.win.closed) return;
    if (ctx.panelOpen) {
      this.collapsePanel(ctx);
    } else {
      const targetView = ctx.activePanel || ctx.items[0]?.viewType || "file-explorer";
      this.togglePanelView(ctx, targetView);
    }
  }

  private isSpaceRoutingEnabled(): boolean {
    if (this.activeLayout?.routeViewsToPopouts !== undefined) {
      return this.activeLayout.routeViewsToPopouts;
    }
    return this.host.isGlobalRouteViewsEnabled ? this.host.isGlobalRouteViewsEnabled() : true;
  }

  private getCandidateRailFloatingIds(railState: StickyRailSideState | undefined): string[] {
    if (!railState) return [];
    const ids: string[] = [];
    if (railState.floatingId) ids.push(railState.floatingId);
    if (Array.isArray(railState.knownFloatingIds)) {
      for (const id of railState.knownFloatingIds) {
        if (id && !ids.includes(id)) ids.push(id);
      }
    }
    return ids;
  }

  private recordRailFloatingId(railState: StickyRailSideState, fid: string): void {
    railState.floatingId = fid;
    const prev = Array.isArray(railState.knownFloatingIds) ? railState.knownFloatingIds : [];
    railState.knownFloatingIds = Array.from(new Set([fid, ...prev])).slice(0, 12);
  }

  private matchStickyRailByFloatingId(
    floatingId: string | null | undefined,
  ): { space: WindowLayout; side: StickyRailSide } | null {
    if (!floatingId) return null;
    for (const s of this.store.findStickySpaces()) {
      if (!s.sticky) continue;
      if (this.getCandidateRailFloatingIds(s.sticky.rail).includes(floatingId)) {
        return { space: s, side: "left" };
      }
      if (this.getCandidateRailFloatingIds(s.sticky.rightRail).includes(floatingId)) {
        return { space: s, side: "right" };
      }
    }
    return null;
  }

  private isKnownStickyFloatingId(floatingId: string | null): boolean {
    if (!floatingId) return false;
    if (this.matchStickyRailByFloatingId(floatingId)) return true;
    return this.store.findStickySpaces().some((s) => {
      if (!s.sticky) return false;
      return s.sticky.floats.some((f) => f.id === floatingId);
    });
  }

  isStickyWindow(win: Window): boolean {
    if (!win || win.closed) return false;
    if (this.stickyWindows.has(win)) return true;
    if (this.getRailContextByWindow(win)) return true;
    if (this.floats.some((f) => f.win === win)) return true;
    const fid = this.host.getWindowId(win);
    if (this.isKnownStickyFloatingId(fid)) {
      this.stickyWindows.add(win);
      return true;
    }
    return false;
  }

  private computeInitialRailRect(side: StickyRailSide, space?: WindowLayout): StickyRect {
    const stickyData = space?.sticky ? sanitizeStickyLayoutData(space.sticky) : this.state;
    const railState = this.getRailState(side, stickyData);
    const { workArea, displayId: resolvedDisplayId } = getDisplayMetrics(railState.displayId);
    const ctx = this.rails[side];
    const ribbonW = readRibbonWidth();
    const collapsedW = Math.max(1, Math.round(ribbonW * stickyData.collapsedRatio));
    const y = workArea.y + Math.round(Math.max(0, workArea.height - RAIL_HEIGHT_FALLBACK) * railState.offsetYRatio);
    const expandedOnOpen = Boolean(railState.panelPinned && railState.panelOpen && !railState.autoHide);
    const collapsed = railState.autoHide;
    const panelW = stickyData.panelWidth || STICKY_DEFAULT_PANEL_WIDTH;
    const width = expandedOnOpen ? ribbonW + panelW : (collapsed ? ctx.railMinWidth : ribbonW);
    const height = expandedOnOpen ? Math.max(ctx.railContentHeight || RAIL_HEIGHT_FALLBACK, PANEL_HEIGHT_DEFAULT) : (ctx.railContentHeight || RAIL_HEIGHT_FALLBACK);
    const hasAdjacent = hasAdjacentDisplayAtEdge(resolvedDisplayId, side, y, height);
    const hasBeyond = hasAnyDisplayBeyondEdge(resolvedDisplayId, side);
    if (hasBeyond) {
      // Avoid creating or initializing a hidden window straddling a mixed-DPI monitor edge;
      // scheduleRailDpiSettle snaps it flush after the window is shown on the target display.
      return computeSafeInwardRailRect(side, workArea, width, height, y);
    }
    const maxSafeOffscreen = hasAdjacent ? 0 : (hasBeyond ? Math.max(0, Math.floor(ctx.railMinWidth / 2) - 1) : Math.max(0, ctx.railMinWidth - collapsedW));
    const offscreen = Math.min(Math.max(0, ctx.railMinWidth - collapsedW), maxSafeOffscreen);
    let x: number;
    if (side === "right") {
      x = collapsed
        ? workArea.x + workArea.width - (ctx.railMinWidth - offscreen)
        : workArea.x + workArea.width - width;
    } else {
      x = collapsed ? workArea.x - offscreen : workArea.x;
    }
    return { x, y, width, height };
  }

  private prepareHiddenRailWindow(popoutWindow: Window, side: StickyRailSide, space?: WindowLayout): void {
    if (this.deferredRailShowMap.has(popoutWindow)) return;
    const realBw = getBrowserWindow(popoutWindow);
    if (!realBw) return;

    // Popout windows open with show:false at >=300x200 before AN()'s queueMicrotask(show).
    // Apply final narrow Rail bounds synchronously while hidden and defer that single show().
    realBw.setSkipTaskbar(true);
    realBw.setMinimumSize(1, 1);
    applyAlwaysOnTop(realBw, true, "pop-up-menu");
    realBw.setResizable?.(false);
    realBw.setBounds(this.computeInitialRailRect(side, space));

    let swallowedInitialShow = false;
    let released = false;
    const release = (showNow: boolean) => {
      if (released) return;
      released = true;
      window.clearTimeout(failsafeTimer);
      this.deferredRailShowMap.delete(popoutWindow);
      if (!popoutWindow.closed) {
        // INTERNAL API: Window.electronWindow - restores real BrowserWindow handle after initial show deferral.
        (popoutWindow as unknown as { electronWindow?: ElectronBrowserWindow }).electronWindow = realBw;
        if (showNow) realBw.show();
      }
    };

    // INTERNAL API: Window.electronWindow - defers AN()'s queueMicrotask(() => electronWindow.show()) until Rail DOM is ready.
    const proxyBw = new Proxy(realBw, {
      get(target, prop) {
        if (prop === "show" && !swallowedInitialShow) {
          swallowedInitialShow = true;
          return () => {};
        }
        const val: unknown = Reflect.get(target, prop, target);
        if (typeof val === "function") {
          const fn = val as (...args: unknown[]) => unknown;
          return (...args: unknown[]): unknown => fn.apply(target, args);
        }
        return val;
      },
    });
    (popoutWindow as unknown as { electronWindow?: ElectronBrowserWindow }).electronWindow = proxyBw;

    const failsafeTimer = window.setTimeout(() => release(true), 1500);
    this.deferredRailShowMap.set(popoutWindow, { realBw, release });
  }

  handleWindowOpen(popoutWindow: Window, floatingId?: string | null): boolean {
    if (this.pendingStickyRailSide) {
      const side = this.pendingStickyRailSide;
      this.pendingStickyRailSide = null;
      this.stickyWindows.add(popoutWindow);
      this.prepareHiddenRailWindow(popoutWindow, side, this.activeLayout ?? undefined);
      return true;
    }
    if (this.pendingStickyOpenTokens > 0) {
      this.pendingStickyOpenTokens -= 1;
      this.stickyWindows.add(popoutWindow);
      return true;
    }
    const fid = floatingId ?? this.host.getWindowId(popoutWindow);
    const matchedRail = this.matchStickyRailByFloatingId(fid);
    if (matchedRail) {
      this.stickyWindows.add(popoutWindow);
      this.prepareHiddenRailWindow(popoutWindow, matchedRail.side, matchedRail.space);
      return true;
    }
    if (this.isKnownStickyFloatingId(fid)) {
      this.stickyWindows.add(popoutWindow);
      return true;
    }
    if (this.isOpen() && !this.host.isRestoringLayout() && !this.host.isOpeningRegistryPopout?.()) {
      const activeWin = this.getFocusedStickyWindow() ?? getLeafWindow(this.getCurrentActiveLeaf());
      const fromActiveFloat = Boolean(activeWin && this.floats.some((f) => f.win === activeWin));
      // 只要目前有 active Sticky Space，從任何 Obsidian 視窗（主視窗、Sticky Float 或 Normal Space popout）
      // 拖出分頁形成的新 popout 一律納入當前 active Sticky Space（不論是否已有開啟的 Float）。
      const fromRecentTabDrag = Date.now() - this.lastFloatTabDragAt < 5000;
      if (fromActiveFloat || fromRecentTabDrag) {
        this.lastFloatTabDragAt = 0;
        this.stickyWindows.add(popoutWindow);
        this.host.applySpaceTheme?.(popoutWindow, this.activeLayout);
        window.setTimeout(() => {
          if (this.isAppQuitting) return;
          if (!popoutWindow.closed && !this.floats.some((f) => f.win === popoutWindow)) {
            const rec = this.attachFloatChrome(popoutWindow);
            this.refreshFloatNoteTint(rec);
            this.scheduleSave();
            window.setTimeout(() => {
              if (this.isAppQuitting || popoutWindow.closed) return;
              this.host.applySpaceTheme?.(popoutWindow, this.activeLayout);
              this.refreshFloatNoteTint(rec);
            }, 200);
          }
        }, 120);
        return true;
      }
    }
    return false;
  }

  async toggle(): Promise<void> {
    if (this.isOpen()) {
      await this.closeAll(true);
    } else {
      const target = this.store.ensureDefaultStickySpace();
      await this.openSpace(target.id);
    }
  }

  async openSpace(spaceId: string): Promise<void> {
    const layout = this.store.findSpaceById(spaceId) ?? this.store.ensureDefaultStickySpace();
    if (this.isOpen() && this.activeLayout?.id === layout.id) {
      for (const ctx of this.getOpenRailContexts()) {
        ctx.bw?.show();
        ctx.bw?.moveTop();
      }
      return;
    }
    if (this.isOpen()) {
      await this.closeAll(true);
    }
    this.activeLayout = layout;
    this.state = sanitizeStickyLayoutData(layout.sticky);

    const visibility = resolveRailSideVisibility(layout, (side) => this.host.getDefaultActivityBarVisible(side));
    for (const side of RAIL_SIDES) {
      const ctx = this.rails[side];
      const railState = this.getRailState(side);
      ctx.items = resolveRailItemsForSpace(layout, this.host.getDefaultRailItems(side), side);
      ctx.activePanel = railState.activePanel && ctx.items.some((i) => i.viewType === railState.activePanel)
        ? railState.activePanel
        : (ctx.items[0]?.viewType ?? "file-explorer");
      ctx.panelPinned = Boolean(railState.panelPinned);
      ctx.panelOpen = Boolean(railState.panelPinned && railState.panelOpen);
    }

    const savedFloats = [...this.state.floats];
    for (const side of RAIL_SIDES) {
      if (visibility[side]) {
        await this.openRailWindow(side);
      } else {
        for (const disabledFid of this.getCandidateRailFloatingIds(this.getRailState(side))) {
          const orphan = this.findWindowByFloatingId(disabledFid);
          if (orphan) {
            this.deferredRailShowMap.get(orphan)?.release(false);
            orphan.close();
          }
        }
      }
    }
    if (savedFloats.length > 0) {
      await this.restoreFloatWindows(savedFloats);
    }
    this.installSpaceRouter();
    this.syncStickyActiveFileToTracker(true);
    this.state.active = true;
    await this.persistNow(true, true);
    this.host.onSpaceStateChanged?.();
  }

  /**
   * 當使用者透過 Space Settings Modal 或 Rail 右鍵選單修改目前 Sticky Space 設定時，
   * 即時同步 Theme Visualization、Sticky Note 底色、以及左右側 Rail 顯示與按鈕清單。
   */
  async refreshActiveSpaceFromLayout(): Promise<void> {
    if (!this.isOpen() || !this.activeLayout) return;
    const layout = this.activeLayout;

    // 1. 套用 Theme Visualization 至所有開著的 Float Views 並重算 Sticky Note 底色
    this.floats = this.floats.filter((f) => !f.win.closed);
    for (const f of this.floats) {
      this.host.applySpaceTheme?.(f.win, layout);
      this.refreshFloatNoteTint(f);
    }

    // 2. 依最新 activityBars[side].show 開啟／關閉／更新左右兩側 Rail
    const visibility = resolveRailSideVisibility(layout, (side) => this.host.getDefaultActivityBarVisible(side));
    for (const side of RAIL_SIDES) {
      const ctx = this.rails[side];
      const nextItems = resolveRailItemsForSpace(layout, this.host.getDefaultRailItems(side), side);
      const isCurrentlyOpen = Boolean(ctx.win && !ctx.win.closed);

      if (!visibility[side]) {
        if (isCurrentlyOpen) {
          this.closeRailSide(side);
        }
        continue;
      }

      if (!isCurrentlyOpen) {
        ctx.items = nextItems;
        ctx.activePanel = nextItems[0]?.viewType ?? "file-explorer";
        await this.openRailWindow(side);
        continue;
      }

      const prevKey = ctx.items.map((i) => `${i.viewType}:${i.icon ?? ""}:${i.label ?? ""}`).join("|");
      const nextKey = nextItems.map((i) => `${i.viewType}:${i.icon ?? ""}:${i.label ?? ""}`).join("|");
      ctx.items = nextItems;
      if (!ctx.items.some((i) => i.viewType === ctx.activePanel)) {
        ctx.activePanel = ctx.items[0]?.viewType ?? "file-explorer";
      }
      if (ctx.win && !ctx.win.closed) {
        this.host.applySpaceTheme?.(ctx.win, layout);
        if (prevKey !== nextKey) {
          await this.syncRailItemsAndUI(ctx);
        }
      }
    }
  }

  private clearRailDpiSettleTimers(ctx: RailSideContext): void {
    for (const timer of ctx.dpiSettleTimers) {
      window.clearTimeout(timer);
    }
    ctx.dpiSettleTimers = [];
  }

  private closeRailSide(side: StickyRailSide): void {
    const ctx = this.rails[side];
    this.clearRailDpiSettleTimers(ctx);
    if (ctx.collapseHoverTimer !== null) {
      window.clearTimeout(ctx.collapseHoverTimer);
      ctx.collapseHoverTimer = null;
    }
    ctx.panelLeaves.clear();
    ctx.panelOpen = false;
    ctx.panelPinned = false;
    ctx.hovered = false;
    ctx.buttons.clear();
    try {
      if (ctx.win && !ctx.win.closed) {
        this.deferredRailShowMap.get(ctx.win)?.release(false);
        removeStickyChromeFromDocument(ctx.win.document);
        ctx.win.close();
      }
    } catch {
      // Ignore already-closed window.
    }
    ctx.win = null;
    ctx.bw = null;
  }

  private async syncRailItemsAndUI(ctx: RailSideContext): Promise<void> {
    const win = ctx.win;
    if (!win || win.closed) return;
    // 補掛缺少的 panel view tabs
    const supportedItems = ctx.items.filter((item) => getStickyCompatInfo(item.viewType).tier !== "unsupported");
    const existingLeaf = Array.from(ctx.panelLeaves.values())[0] ?? null;
    const ws = this.app.workspace as unknown as {
      createLeafInParent?(parent: unknown, index: number): WorkspaceLeaf;
    };
    const parentSplit = (existingLeaf as unknown as { parent?: unknown } | null)?.parent;
    if (parentSplit && typeof ws.createLeafInParent === "function") {
      this.internalLeafCreationDepth += 1;
      try {
        for (const item of supportedItems) {
          if (ctx.panelLeaves.has(item.viewType)) continue;
          const tabLeaf = ws.createLeafInParent(parentSplit, ctx.panelLeaves.size);
          await tabLeaf.setViewState({ type: item.viewType, active: false });
          ctx.panelLeaves.set(item.viewType, tabLeaf);
        }
      } finally {
        this.internalLeafCreationDepth = Math.max(0, this.internalLeafCreationDepth - 1);
      }
    }
    win.document.querySelector(`.${STICKY_RAIL_CLASS}`)?.remove();
    ctx.buttons.clear();
    this.renderRailBarElement(ctx, win);
    this.measureRailContentHeight(ctx);
    this.refreshRailStates(ctx);
    this.applyUnifiedGeometry(ctx);
  }

  private async openRailWindow(side: StickyRailSide): Promise<void> {
    const ctx = this.rails[side];
    if (ctx.opening) return;
    ctx.opening = true;
    try {
      const railState = this.getRailState(side);
      const { workArea } = getDisplayMetrics(railState.displayId);
      const ribbonW = readRibbonWidth();
      ctx.railY = workArea.y + Math.round(Math.max(0, workArea.height - RAIL_HEIGHT_FALLBACK) * railState.offsetYRatio);

      const matchingRailWins: Array<{ fid: string; win: Window }> = [];
      for (const candidateFid of this.getCandidateRailFloatingIds(railState)) {
        const found = this.findWindowByFloatingId(candidateFid);
        if (found && !matchingRailWins.some((entry) => entry.win === found)) {
          matchingRailWins.push({ fid: candidateFid, win: found });
        }
      }
      let reclaimedEntry = matchingRailWins[0] ?? null;
      for (const extra of matchingRailWins.slice(1)) {
        this.deferredRailShowMap.get(extra.win)?.release(false);
        extra.win.close();
      }
      if (!reclaimedEntry) {
        const expectedTypes = new Set(ctx.items.map((item) => item.viewType));
        const structuralWin = this.findUnclaimedOrphanRailWindow(side, expectedTypes, workArea);
        if (structuralWin) {
          const fid = this.host.getWindowId(structuralWin) ?? "";
          reclaimedEntry = { fid, win: structuralWin };
        }
      }
      const reclaimedWin = reclaimedEntry?.win ?? null;

      let targetWin: Window;
      let openedLeafForMount: WorkspaceLeaf | null = null;
      if (reclaimedWin && reclaimedEntry) {
        targetWin = reclaimedWin;
        if (reclaimedEntry.fid) {
          this.recordRailFloatingId(railState, reclaimedEntry.fid);
        }
        this.stickyWindows.add(targetWin);
        ctx.win = targetWin;
        ctx.bw = this.deferredRailShowMap.get(targetWin)?.realBw ?? getBrowserWindow(targetWin);
        ctx.panelPinned = Boolean(railState.panelPinned);
        ctx.panelOpen = Boolean(railState.panelPinned && railState.panelOpen);
        this.reclaimNativeSidebarTabs(ctx, targetWin);
      } else {
        const initRect = hasAnyDisplayBeyondEdge(railState.displayId, side)
          ? computeSafeInwardRailRect(side, workArea, ribbonW, RAIL_HEIGHT_FALLBACK, ctx.railY, 360, 400)
          : {
              x: side === "right" ? workArea.x + workArea.width - ribbonW : workArea.x,
              y: ctx.railY,
              width: ribbonW,
              height: RAIL_HEIGHT_FALLBACK,
            };
        const opened = await openBlankPopout(
          this.app,
          initRect,
          () => {
            this.pendingStickyRailSide = side;
          },
        );
        this.pendingStickyRailSide = null;
        if (!opened) {
          return;
        }
        targetWin = opened.win;
        openedLeafForMount = opened.leaf;
        this.stickyWindows.add(targetWin);
        ctx.win = targetWin;
        ctx.bw = this.deferredRailShowMap.get(targetWin)?.realBw ?? getBrowserWindow(targetWin);
        const railFid = this.host.getWindowId(targetWin);
        if (railFid) {
          this.recordRailFloatingId(railState, railFid);
        }
      }

      try {
        if (ctx.bw) {
          ctx.bw.setSkipTaskbar(true);
          applyAlwaysOnTop(ctx.bw, true, "pop-up-menu");
          ctx.bw.setMinimumSize(1, 1);
        }
        targetWin.document.body.classList.add(
          STICKY_RAIL_PANEL_CLASS,
          side === "right" ? STICKY_RAIL_RIGHT_CLASS : STICKY_RAIL_LEFT_CLASS,
        );
        if (openedLeafForMount) {
          await this.mountNativeSidebarTabs(ctx, openedLeafForMount, targetWin);
        }
        const restoredActiveLeaf = ctx.panelLeaves.get(ctx.activePanel);
        if (restoredActiveLeaf) {
          this.app.workspace.setActiveLeaf(restoredActiveLeaf, { focus: false });
        }
        this.host.onStickyWindowClaimed?.(targetWin);
        this.host.applySpaceTheme?.(targetWin, this.activeLayout);
        this.mountRailAndHeaderUI(ctx, targetWin);
        this.measureRailContentHeight(ctx);
        this.applyUnifiedGeometry(ctx);
        if (typeof targetWin.requestAnimationFrame === "function") {
          await new Promise<void>((resolve) => {
            targetWin.requestAnimationFrame(() => resolve());
          });
        }
      } finally {
        this.deferredRailShowMap.get(targetWin)?.release(!targetWin.closed);
      }
      if (!targetWin.closed) {
        this.scheduleRailDpiSettle(ctx);
      }

      targetWin.addEventListener("beforeunload", () => {
        if (ctx.win === targetWin) {
          ctx.win = null;
          ctx.bw = null;
          ctx.panelLeaves.clear();
          ctx.panelOpen = false;
          ctx.panelPinned = false;
          ctx.buttons.clear();
        }
        if (!this.isOpen()) {
          this.popRailScope();
          this.uninstallSpaceRouter();
        }
      });
    } finally {
      ctx.opening = false;
    }
  }

  async closeAll(persistInactive = true): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    for (const side of RAIL_SIDES) {
      const ctx = this.rails[side];
      this.clearRailDpiSettleTimers(ctx);
      if (ctx.collapseHoverTimer !== null) {
        window.clearTimeout(ctx.collapseHoverTimer);
        ctx.collapseHoverTimer = null;
      }
    }
    for (const entry of Array.from(this.deferredRailShowMap.values())) {
      entry.release(false);
    }
    this.deferredRailShowMap.clear();
    if (persistInactive && this.activeLayout) {
      await this.persistNow(false, true);
    }
    this.popRailScope();
    this.uninstallSpaceRouter();
    for (const f of [...this.floats]) {
      try {
        if (!f.win.closed) {
          removeStickyChromeFromDocument(f.win.document);
          f.win.close();
        }
      } catch {
        // Ignore already-closed windows.
      }
    }
    this.floats = [];
    this.activeFloatId = null;
    this.lastSyncedFloatFilePath = null;
    for (const side of RAIL_SIDES) {
      this.closeRailSide(side);
    }
    if (persistInactive) {
      this.activeLayout = null;
      this.host.onSpaceStateChanged?.();
    }
  }

  /**
   * Called when Obsidian is closing or reloading: locks per-window beforeunload
   * handlers and cancels pending debounced saves so individual popout closes do
   * not overwrite saved floats or truncate `data.json` mid-reload.
   *
   * NOTE: Never trigger an un-awaited async `saveData()` inside `beforeunload` —
   * during "Reload app without saving", Electron tears down the renderer mid-write
   * and can truncate `data.json` to an unparseable file. Sticky `active`,
   * `floatingId`, and float states are already persisted eagerly during normal
   * lifecycle transitions.
   */
  prepareAppQuit(): void {
    if (this.isAppQuitting) return;
    this.isAppQuitting = true;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  onunload(): void {
    const quitting = this.isAppQuitting;
    this.isAppQuitting = true;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    for (const side of RAIL_SIDES) {
      const ctx = this.rails[side];
      this.clearRailDpiSettleTimers(ctx);
      if (ctx.collapseHoverTimer !== null) {
        window.clearTimeout(ctx.collapseHoverTimer);
        ctx.collapseHoverTimer = null;
      }
    }
    for (const entry of Array.from(this.deferredRailShowMap.values())) {
      entry.release(false);
    }
    this.deferredRailShowMap.clear();
    this.popRailScope();
    this.uninstallSpaceRouter();
    if (!quitting) {
      void this.closeAll(false);
    }
  }

  private async restoreFloatWindows(savedFloats: StickyFloatLayoutEntry[]): Promise<void> {
    for (const saved of savedFloats) {
      const reclaimedWin = this.findWindowByFloatingId(saved.id);
      if (reclaimedWin) {
        this.stickyWindows.add(reclaimedWin);
        const bw = getBrowserWindow(reclaimedWin);
        if (!saved.collapseMode || saved.collapseMode === "none") {
          applyBoundsWithTolerance(bw, saved.bounds);
        }
        applyAlwaysOnTop(bw, saved.onTop, "floating");
        const rec = this.attachFloatChrome(reclaimedWin);
        this.applySavedFloatChrome(rec, saved);
        this.applySavedFloatCollapse(rec, saved);
        continue;
      }

      const paths = saved.filePaths && saved.filePaths.length > 0
        ? saved.filePaths
        : saved.filePath
          ? [saved.filePath]
          : [];
      const files = paths
        .map((p) => this.app.vault.getAbstractFileByPath(p))
        .filter((f): f is TFile => f instanceof TFile);
      if (files.length === 0) continue;

      const opened = await openBlankPopout(
        this.app,
        { x: saved.bounds.x, y: saved.bounds.y, width: saved.bounds.width, height: saved.bounds.height },
        () => {
          this.pendingStickyOpenTokens += 1;
        },
      );
      if (!opened) {
        this.pendingStickyOpenTokens = Math.max(0, this.pendingStickyOpenTokens - 1);
        continue;
      }

      this.stickyWindows.add(opened.win);
      const bw = getBrowserWindow(opened.win);
      applyBoundsWithTolerance(bw, saved.bounds);
      applyAlwaysOnTop(bw, saved.onTop, "floating");
      const rec = this.attachFloatChrome(opened.win);
      this.applySavedFloatChrome(rec, saved);

      await opened.leaf.openFile(files[0]);
      const ws = this.app.workspace as unknown as {
        createLeafInParent?(parent: unknown, index: number): WorkspaceLeaf;
      };
      const parent = (opened.leaf as unknown as { parent?: unknown }).parent;
      // INTERNAL API: Workspace.createLeafInParent - restores multi-tab Float Views beyond the first leaf.
      if (files.length > 1 && parent && typeof ws.createLeafInParent === "function") {
        this.internalLeafCreationDepth += 1;
        try {
          for (let i = 1; i < files.length; i += 1) {
            const extraLeaf = ws.createLeafInParent(parent, i);
            await extraLeaf.openFile(files[i]);
            if (files[i].path === saved.filePath) {
              this.app.workspace.setActiveLeaf(extraLeaf, { focus: false });
            }
          }
        } finally {
          this.internalLeafCreationDepth = Math.max(0, this.internalLeafCreationDepth - 1);
        }
      }
      this.updateFloatMetadata(rec);
      this.applySavedFloatCollapse(rec, saved);
    }
  }

  private findUnclaimedOrphanRailWindow(
    side: StickyRailSide,
    expectedViewTypes: Set<string>,
    workArea: StickyRect,
  ): Window | null {
    if (expectedViewTypes.size === 0) return null;
    const leavesByWin = new Map<Window, string[]>();
    this.app.workspace.iterateAllLeaves((leaf) => {
      const win = getLeafWindow(leaf);
      if (!win || win === window || win.closed) return;
      if (win === this.rails.left.win || win === this.rails.right.win) return;
      if (this.floats.some((f) => f.win === win)) return;
      const vt = leaf.getViewState?.()?.type ?? "";
      const list = leavesByWin.get(win) ?? [];
      list.push(vt);
      leavesByWin.set(win, list);
    });

    for (const [win, viewTypes] of leavesByWin.entries()) {
      if (viewTypes.length === 0) continue;
      // Normal Space popouts have an activity bar; never hijack them.
      if (win.document?.querySelector(".window-spaces-activity-bar")) continue;
      // Every leaf must belong to this rail side's configured sidebar views (no document/editor tabs).
      if (!viewTypes.every((vt) => vt.length > 0 && expectedViewTypes.has(vt) && !isStickyDocumentViewType(vt))) {
        continue;
      }
      const bw = getBrowserWindow(win);
      const bounds = bw?.getBounds?.();
      if (!bounds) continue;
      const nearEdge = side === "right"
        ? bounds.x + bounds.width >= workArea.x + workArea.width - 80
        : bounds.x <= workArea.x + 80;
      if (nearEdge) {
        return win;
      }
    }
    return null;
  }

  private findWindowByFloatingId(floatingId: string): Window | null {
    let matched: Window | null = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (matched) return;
      const win = getLeafWindow(leaf);
      if (!win || win === window || this.getRailContextByWindow(win) || win.closed) return;
      if (this.host.getWindowId(win) === floatingId) {
        matched = win;
      }
    });
    return matched;
  }

  private applySidebarDomClasses(doc: Document): void {
    for (const tabsEl of Array.from(doc.querySelectorAll(".workspace-tabs"))) {
      tabsEl.classList.add("mod-sidedock");
    }
  }

  private reclaimNativeSidebarTabs(ctx: RailSideContext, win: Window): void {
    ctx.panelLeaves.clear();
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (getLeafWindow(leaf) !== win) return;
      const viewType = leaf.getViewState()?.type;
      if (viewType && ctx.items.some((item) => item.viewType === viewType) && !ctx.panelLeaves.has(viewType)) {
        ctx.panelLeaves.set(viewType, leaf);
      }
    });
    this.applySidebarDomClasses(win.document);
  }

  private async mountNativeSidebarTabs(ctx: RailSideContext, firstLeaf: WorkspaceLeaf, win: Window): Promise<void> {
    ctx.panelLeaves.clear();
    const supportedItems = ctx.items.filter((item) => getStickyCompatInfo(item.viewType).tier !== "unsupported");
    const ws = this.app.workspace as unknown as {
      createLeafInParent?(parent: unknown, index: number): WorkspaceLeaf;
      createLeafBySplit?(target: WorkspaceLeaf, direction?: "horizontal" | "vertical", before?: boolean): WorkspaceLeaf;
    };

    const railState = this.getRailState(ctx.side);
    const savedSplits = railState.panelSplits;

    if (savedSplits && savedSplits.length > 0) {
      this.internalLeafCreationDepth += 1;
      try {
        let prevGroupAnchor: WorkspaceLeaf = firstLeaf;
        let firstGroupParent: unknown = (firstLeaf as unknown as { parent: unknown }).parent;
        let firstGroupLeafCount = 0;

        for (let gIdx = 0; gIdx < savedSplits.length; gIdx += 1) {
          const group = savedSplits[gIdx];
          const validLeaves = group.leaves.filter((l) => getStickyCompatInfo(l.type).tier !== "unsupported");
          if (validLeaves.length === 0) continue;

          let groupFirstLeaf: WorkspaceLeaf;
          if (gIdx === 0) {
            groupFirstLeaf = firstLeaf;
          } else if (typeof ws.createLeafBySplit === "function") {
            // INTERNAL API: Workspace.createLeafBySplit - restores stacked top/bottom splits inside Sticky Side Panel.
            groupFirstLeaf = ws.createLeafBySplit(prevGroupAnchor, "horizontal", false);
          } else {
            break;
          }

          const firstSpec = validLeaves[0];
          const activeIdx = typeof group.activeIndex === "number" && group.activeIndex >= 0 && group.activeIndex < validLeaves.length
            ? group.activeIndex
            : 0;
          await groupFirstLeaf.setViewState({
            type: firstSpec.type,
            ...(firstSpec.state ? { state: firstSpec.state } : {}),
            active: activeIdx === 0,
          });
          if (!ctx.panelLeaves.has(firstSpec.type)) {
            ctx.panelLeaves.set(firstSpec.type, groupFirstLeaf);
          }

          const groupParent = (groupFirstLeaf as unknown as { parent: unknown }).parent;
          if (gIdx === 0) {
            firstGroupParent = groupParent;
            firstGroupLeafCount = validLeaves.length;
          }
          let activeGroupLeaf: WorkspaceLeaf = groupFirstLeaf;

          if (typeof ws.createLeafInParent === "function" && groupParent) {
            for (let i = 1; i < validLeaves.length; i += 1) {
              const spec = validLeaves[i];
              const tabLeaf = ws.createLeafInParent(groupParent, i);
              await tabLeaf.setViewState({
                type: spec.type,
                ...(spec.state ? { state: spec.state } : {}),
                active: i === activeIdx,
              });
              if (!ctx.panelLeaves.has(spec.type)) {
                ctx.panelLeaves.set(spec.type, tabLeaf);
              }
              if (i === activeIdx) activeGroupLeaf = tabLeaf;
            }
          }
          if (activeGroupLeaf !== groupFirstLeaf) {
            this.app.workspace.setActiveLeaf(activeGroupLeaf, { focus: false });
          }
          prevGroupAnchor = groupFirstLeaf;
        }

        // 確保 Rail 設定中新增但尚未存在於 savedSplits 的 view 也會補掛到上方第一組
        if (typeof ws.createLeafInParent === "function" && firstGroupParent) {
          let nextIdx = firstGroupLeafCount;
          for (const item of supportedItems) {
            if (ctx.panelLeaves.has(item.viewType)) continue;
            const tabLeaf = ws.createLeafInParent(firstGroupParent, nextIdx++);
            await tabLeaf.setViewState({ type: item.viewType, active: false });
            ctx.panelLeaves.set(item.viewType, tabLeaf);
          }
        }
      } finally {
        this.internalLeafCreationDepth = Math.max(0, this.internalLeafCreationDepth - 1);
      }

      this.applySidebarDomClasses(win.document);
      return;
    }

    const firstType = supportedItems[0]?.viewType ?? "file-explorer";
    await firstLeaf.setViewState({ type: firstType, active: true });
    ctx.panelLeaves.set(firstType, firstLeaf);

    const parentSplit = (firstLeaf as unknown as { parent: unknown }).parent;
    // INTERNAL API: Workspace.createLeafInParent - mounts sibling sidebar tabs in popout split.
    if (typeof ws.createLeafInParent === "function" && parentSplit) {
      this.internalLeafCreationDepth += 1;
      try {
        for (let i = 1; i < supportedItems.length; i += 1) {
          const viewType = supportedItems[i].viewType;
          const tabLeaf = ws.createLeafInParent(parentSplit, i);
          await tabLeaf.setViewState({ type: viewType, active: false });
          ctx.panelLeaves.set(viewType, tabLeaf);
        }
      } finally {
        this.internalLeafCreationDepth = Math.max(0, this.internalLeafCreationDepth - 1);
      }
    }

    this.applySidebarDomClasses(win.document);
  }

  private checkCompatForView(viewType: string, notifyIfSupported = true): boolean {
    const info = getStickyCompatInfo(viewType);
    if (info.tier === "unsupported") {
      new Notice(t("sticky.compatBlockedNotice").replace("{view}", viewType));
      return false;
    }
    if (notifyIfSupported && info.tier === "unverified" && !this.warnedCompatViews.has(viewType)) {
      this.warnedCompatViews.add(viewType);
      new Notice(t("sticky.compatUnverifiedNotice").replace("{view}", viewType));
    }
    return true;
  }

  private isRoutingOriginWindow(win: Window | null): boolean {
    if (!win || win.closed) return false;
    if (this.getRailContextByWindow(win)) {
      return true;
    }
    const floatRec = this.floats.find((f) => !f.win.closed && f.win === win);
    if (!floatRec) return false;
    const activeLeaf = this.getActiveLeafInFloat(floatRec);
    const viewType = activeLeaf?.getViewState()?.type;
    return Boolean(viewType && !isStickyDocumentViewType(viewType));
  }

  private getCurrentActiveLeaf(): WorkspaceLeaf | null {
    const ws = this.app.workspace;
    return typeof ws.getMostRecentLeaf === "function" ? ws.getMostRecentLeaf() : null;
  }

  private getFocusedStickyWindow(): Window | null {
    if (!this.isOpen()) return null;
    if (typeof window !== "undefined" && typeof window.document?.hasFocus === "function" && window.document.hasFocus()) {
      return null;
    }
    for (const ctx of this.getOpenRailContexts()) {
      if (ctx.win?.document?.hasFocus?.()) return ctx.win;
    }
    for (const f of this.floats) {
      if (!f.win.closed && f.win.document?.hasFocus?.()) return f.win;
    }
    const focused = typeof activeWindow !== "undefined" ? activeWindow : null;
    if (focused && focused !== window && this.isStickyWindow(focused)) {
      return focused;
    }
    const activeLeafWin = getLeafWindow(this.getCurrentActiveLeaf());
    if (activeLeafWin && activeLeafWin !== window && this.isStickyWindow(activeLeafWin)) {
      return activeLeafWin;
    }
    return null;
  }

  private resolveRoutingOriginWindow(explicitLeaf?: WorkspaceLeaf): Window | null {
    if (!this.isOpen()) return null;
    const explicitWin = getLeafWindow(explicitLeaf);
    if (explicitWin) {
      return this.isRoutingOriginWindow(explicitWin) ? explicitWin : null;
    }
    const focusedSticky = this.getFocusedStickyWindow();
    if (focusedSticky) {
      return this.isRoutingOriginWindow(focusedSticky) ? focusedSticky : null;
    }
    if (typeof window !== "undefined" && typeof window.document?.hasFocus === "function" && window.document.hasFocus()) {
      return null;
    }
    const recentWin = getLeafWindow(this.getCurrentActiveLeaf());
    return this.isRoutingOriginWindow(recentWin) ? recentWin : null;
  }

  private findStickyPanelLeafByType(
    viewType: string,
    preferredSide?: StickyRailSide,
  ): { ctx: RailSideContext; leaf: WorkspaceLeaf } | null {
    const orderedSides: StickyRailSide[] = preferredSide === "right" ? ["right", "left"] : ["left", "right"];
    for (const side of orderedSides) {
      const ctx = this.rails[side];
      if (!ctx.win || ctx.win.closed) continue;
      const mapped = ctx.panelLeaves.get(viewType);
      if (mapped && getLeafWindow(mapped) === ctx.win) {
        return { ctx, leaf: mapped };
      }
      let liveMatch: WorkspaceLeaf | null = null;
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (liveMatch || getLeafWindow(leaf) !== ctx.win) return;
        if (leaf.getViewState()?.type === viewType) {
          liveMatch = leaf;
        }
      });
      if (liveMatch) {
        ctx.panelLeaves.set(viewType, liveMatch);
        return { ctx, leaf: liveMatch };
      }
    }
    return null;
  }

  private syncStickyActiveFileToTracker(forceTrigger = false): void {
    const tracker = getWorkspaceActiveFileTracker(this.app);
    const activeFloat = this.getActiveFloat();
    const activeFile = activeFloat ? this.getActiveFileInFloat(activeFloat) : null;
    for (const ctx of this.getOpenRailContexts()) {
      if (ctx.win && !ctx.win.closed) {
        tracker.setWindowActiveFile(ctx.win, activeFile);
      }
    }
    if (activeFloat && !activeFloat.win.closed) {
      tracker.setWindowActiveFile(activeFloat.win, activeFile);
    }

    const nextPath = activeFile?.path ?? null;
    const changed = nextPath !== this.lastSyncedFloatFilePath;
    if (changed) {
      this.lastSyncedFloatFilePath = nextPath;
    }

    if ((forceTrigger || changed) && activeFile && this.getOpenRailContexts().length > 0) {
      const wsExt = this.app.workspace as unknown as {
        lastActiveFile?: TFile | null;
        trigger?: (name: string, ...args: unknown[]) => void;
      };
      if ((forceTrigger || wsExt.lastActiveFile === activeFile) && typeof wsExt.trigger === "function") {
        const prevLastWin = tracker.getLastActiveWindow();
        const stickyWin = (activeFloat && !activeFloat.win.closed ? activeFloat.win : null)
          ?? this.getOpenRailContexts()[0]?.win
          ?? null;
        if (stickyWin) {
          tracker.setLastActiveWindow(stickyWin);
        }
        try {
          wsExt.trigger("file-open", activeFile);
        } finally {
          if (prevLastWin && !this.isStickyWindow(prevLastWin)) {
            tracker.setLastActiveWindow(prevLastWin);
          }
        }
      }
    }
  }

  private revealStickyPanelLeafIfOwned(leaf: WorkspaceLeaf): boolean {
    const leafWin = getLeafWindow(leaf);
    const ctx = this.getRailContextByWindow(leafWin);
    if (!ctx) return false;
    const viewType = leaf.getViewState()?.type;
    if (viewType) {
      ctx.panelLeaves.set(viewType, leaf);
      ctx.activePanel = viewType;
      this.getRailState(ctx.side).activePanel = viewType;
    }
    ctx.panelOpen = true;
    ctx.hovered = true;
    this.getRailState(ctx.side).panelOpen = true;
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    this.refreshRailStates(ctx);
    this.applyUnifiedGeometry(ctx);
    ctx.bw?.focus();
    this.scheduleSave();
    return true;
  }

  private async ensureStickySideLeaf(
    viewType: string,
    side: StickyRailSide,
    options?: { active?: boolean; reveal?: boolean; state?: Record<string, unknown> },
  ): Promise<WorkspaceLeaf | null> {
    if (!this.checkCompatForView(viewType, true)) return null;
    const existing = this.findStickyPanelLeafByType(viewType, side);
    if (existing) {
      if (options?.state) {
        await existing.leaf.setViewState({ type: viewType, state: options.state });
      }
      await (existing.leaf as unknown as { loadIfDeferred?: () => Promise<void> }).loadIfDeferred?.();
      if (options?.reveal !== false || options?.active) {
        this.revealStickyPanelLeafIfOwned(existing.leaf);
      }
      return existing.leaf;
    }

    const openContexts = this.getOpenRailContexts();
    const targetCtx = (this.rails[side].win && !this.rails[side].win.closed)
      ? this.rails[side]
      : openContexts[0] ?? null;
    if (!targetCtx || !targetCtx.win || targetCtx.win.closed) return null;

    const anchorLeaf = Array.from(targetCtx.panelLeaves.values()).find((l) => getLeafWindow(l) === targetCtx.win) ?? null;
    const parentSplit = (anchorLeaf as unknown as { parent?: unknown } | null)?.parent;
    const ws = this.app.workspace as unknown as {
      createLeafInParent?(parent: unknown, index: number): WorkspaceLeaf;
    };
    // INTERNAL API: Workspace.createLeafInParent - mounts non-note side views (e.g. search) into Sticky Rail side panel.
    if (!parentSplit || typeof ws.createLeafInParent !== "function") return null;

    this.internalLeafCreationDepth += 1;
    let newLeaf: WorkspaceLeaf;
    try {
      newLeaf = ws.createLeafInParent(parentSplit, targetCtx.panelLeaves.size);
    } finally {
      this.internalLeafCreationDepth = Math.max(0, this.internalLeafCreationDepth - 1);
    }
    await newLeaf.setViewState({
      type: viewType,
      active: options?.active ?? true,
      state: options?.state,
    });
    await (newLeaf as unknown as { loadIfDeferred?: () => Promise<void> }).loadIfDeferred?.();
    targetCtx.panelLeaves.set(viewType, newLeaf);
    if (options?.reveal !== false || options?.active) {
      this.revealStickyPanelLeafIfOwned(newLeaf);
    }
    return newLeaf;
  }

  private wakeFloatRecord(record: FloatRecord): void {
    if (record.collapseMode !== "none") {
      this.setFloatCollapseMode(record, "none");
    }
  }

  private installSpaceRouter(): void {
    if (this.patchedRouterMethods.length > 0) return;
    const ws = this.app.workspace as unknown as {
      getLeaf: (...args: unknown[]) => WorkspaceLeaf;
      openLinkText?: (linktext: string, sourcePath: string, newLeaf?: unknown, openViewState?: unknown) => Promise<void>;
      createLeafBySplit?: (...args: unknown[]) => WorkspaceLeaf;
      getLeavesOfType?: (viewType: string) => WorkspaceLeaf[];
      ensureSideLeaf?: (
        viewType: string,
        side: "left" | "right",
        options?: { active?: boolean; reveal?: boolean; state?: Record<string, unknown> },
      ) => Promise<WorkspaceLeaf>;
      revealLeaf?: (leaf: WorkspaceLeaf) => Promise<void>;
      layoutReady?: boolean;
    };
    const wsRecord = ws as unknown as Record<string, unknown>;
    const origGetLeaf = ws.getLeaf;

    this.patchedRouterMethods.push(
      patchMethodPrototypeSafe(wsRecord, "getLeaf", (...args: unknown[]): WorkspaceLeaf => {
        if (args[0] !== "split" && args[0] !== "left" && args[0] !== "right" && args[0] !== "window" && !this.host.isRestoringLayout()) {
          const activeWin = this.resolveRoutingOriginWindow();
          if (activeWin) {
            const target = this.getReusableOrNewFloatLeafSync(activeWin);
            if (target) {
              const railCtx = this.getRailContextByWindow(activeWin);
              if (railCtx && !railCtx.panelPinned) {
                window.setTimeout(() => this.collapsePanel(railCtx), 60);
              }
              return target;
            }
          }
        }
        return Reflect.apply(origGetLeaf, ws, args);
      }),
    );

    if (typeof ws.getLeavesOfType === "function") {
      const origGetLeavesOfType = ws.getLeavesOfType;
      // INTERNAL API: Workspace.getLeavesOfType - prioritizes Sticky Space panel/float leaves (e.g. search when clicking tag/property) without dropping global enumeration.
      this.patchedRouterMethods.push(
        patchMethodPrototypeSafe(wsRecord, "getLeavesOfType", (viewType: string): WorkspaceLeaf[] => {
          const leaves = Reflect.apply(origGetLeavesOfType, ws, [viewType]);
          if (!Array.isArray(leaves) || leaves.length <= 1) return leaves;
          if (!this.isSpaceRoutingEnabled() || !this.getFocusedStickyWindow()) return leaves;
          const stickyLeaves: WorkspaceLeaf[] = [];
          const otherLeaves: WorkspaceLeaf[] = [];
          for (const leaf of leaves) {
            const w = getLeafWindow(leaf);
            if (w && this.isStickyWindow(w)) {
              stickyLeaves.push(leaf);
            } else {
              otherLeaves.push(leaf);
            }
          }
          return stickyLeaves.length > 0 ? [...stickyLeaves, ...otherLeaves] : leaves;
        }),
      );
    }

    if (typeof ws.ensureSideLeaf === "function") {
      const origEnsureSideLeaf = ws.ensureSideLeaf;
      // INTERNAL API: Workspace.ensureSideLeaf - routes non-note side views (e.g. search from tag/property clicks) into Sticky Space Rail Panel.
      this.patchedRouterMethods.push(
        patchMethodPrototypeSafe(wsRecord, "ensureSideLeaf", async (
          viewType: string,
          side: "left" | "right",
          options: { active?: boolean; reveal?: boolean; state?: Record<string, unknown> } = {},
        ): Promise<WorkspaceLeaf> => {
          if (
            !(options.reveal === false && options.active !== true) &&
            ws.layoutReady !== false &&
            !this.host.isRestoringLayout() &&
            this.isSpaceRoutingEnabled() &&
            this.getFocusedStickyWindow()
          ) {
            const routed = await this.ensureStickySideLeaf(viewType, side, options);
            if (routed) return routed;
          }
          return await Reflect.apply(origEnsureSideLeaf, ws, [viewType, side, options]);
        }),
      );
    }

    if (typeof ws.revealLeaf === "function") {
      const origRevealLeaf = ws.revealLeaf;
      // INTERNAL API: Workspace.revealLeaf - expands the owning Sticky Rail Side Panel when a side-panel leaf (e.g. search) is revealed.
      this.patchedRouterMethods.push(
        patchMethodPrototypeSafe(wsRecord, "revealLeaf", async (leaf: WorkspaceLeaf): Promise<void> => {
          if (leaf && this.isOpen()) {
            this.revealStickyPanelLeafIfOwned(leaf);
          }
          await Reflect.apply(origRevealLeaf, ws, [leaf]);
        }),
      );
    }

    // Auto-switch Obsidian menus (including native tab-list dropdown with "Stack tabs" and tab context menus)
    // to Electron native OS menus when opened inside a narrow/shaded Sticky Space window (< 260px).
    const menuProto = Menu.prototype as unknown as Record<string, unknown>;
    const shouldUseNativeForWin = (win: Window | null | undefined): boolean => {
      if (!win || win === window || win.closed) return false;
      if (!this.isStickyWindow(win)) return false;
      return win.innerWidth < 260 || win.innerHeight < 260;
    };
    const origShowAtMouseEvent = menuProto.showAtMouseEvent;
    if (typeof origShowAtMouseEvent === "function") {
      this.patchedRouterMethods.push(
        patchMethodPrototypeSafe(menuProto, "showAtMouseEvent", function (this: Menu, evt: MouseEvent): Menu {
          const targetWin = evt?.view ?? (evt?.target as Node | null)?.ownerDocument?.defaultView ?? null;
          if (shouldUseNativeForWin(targetWin)) {
            this.setUseNativeMenu?.(true);
          }
          return Reflect.apply(origShowAtMouseEvent as (e: MouseEvent) => Menu, this, [evt]);
        }),
      );
    }
    const origShowAtPosition = menuProto.showAtPosition;
    if (typeof origShowAtPosition === "function") {
      this.patchedRouterMethods.push(
        patchMethodPrototypeSafe(menuProto, "showAtPosition", function (this: Menu, pos: unknown, doc?: Document): Menu {
          const targetWin = doc?.defaultView ?? (typeof activeWindow !== "undefined" ? activeWindow : null);
          if (shouldUseNativeForWin(targetWin)) {
            this.setUseNativeMenu?.(true);
          }
          return Reflect.apply(origShowAtPosition as (p: unknown, d?: Document) => Menu, this, [pos, doc]);
        }),
      );
    }

    if (typeof ws.openLinkText === "function") {
      const origOpenLinkText = ws.openLinkText;
      this.patchedRouterMethods.push(
        patchMethodPrototypeSafe(wsRecord, "openLinkText", async (
          linktext: string,
          sourcePath: string,
          newLeaf?: unknown,
          openViewState?: unknown,
        ): Promise<void> => {
          if (
            newLeaf !== "split" &&
            newLeaf !== "left" &&
            newLeaf !== "right" &&
            newLeaf !== "window" &&
            !this.host.isRestoringLayout()
          ) {
            const activeWin = this.resolveRoutingOriginWindow();
            if (activeWin) {
              const filePart = linktext.split("#")[0].split("^")[0];
              const dest = filePart ? this.app.metadataCache.getFirstLinkpathDest(filePart, sourcePath ?? "") : null;
              if (dest instanceof TFile) {
                const railCtx = this.getRailContextByWindow(activeWin);
                if (railCtx && !railCtx.panelPinned) {
                  window.setTimeout(() => this.collapsePanel(railCtx), 60);
                }
                await this.routeOpenFile(dest, { linktext, sourcePath, openViewState }, activeWin);
                return;
              }
            }
          }
          await Reflect.apply(origOpenLinkText, ws, [linktext, sourcePath, newLeaf, openViewState]);
        }),
      );
    }

    if (typeof ws.createLeafBySplit === "function") {
      const origSplit = ws.createLeafBySplit;
      // INTERNAL API: Workspace.createLeafBySplit - prevents Rail Panel and tool/AI-chat Float Views from being split when opening notes.
      this.patchedRouterMethods.push(
        patchMethodPrototypeSafe(wsRecord, "createLeafBySplit", (...args: unknown[]): WorkspaceLeaf => {
          if (!this.host.isRestoringLayout() && this.internalLeafCreationDepth === 0 && !this.host.isOpeningRegistryPopout?.()) {
            const targetLeaf = args[0] as WorkspaceLeaf | undefined;
            const targetWin = this.resolveRoutingOriginWindow(targetLeaf);
            if (targetWin) {
              const target = this.getReusableOrNewFloatLeafSync(targetWin);
              if (target) {
                const railCtx = this.getRailContextByWindow(targetWin);
                if (railCtx && !railCtx.panelPinned) {
                  window.setTimeout(() => this.collapsePanel(railCtx), 60);
                }
                return target;
              }
            }
          }
          return Reflect.apply(origSplit, ws, args);
        }),
      );
    }

    const ref = this.app.workspace.on("active-leaf-change", (leaf) => {
      if (!leaf) return;
      const leafWin = getLeafWindow(leaf);
      const railCtx = this.getRailContextByWindow(leafWin);
      if (railCtx) {
        const viewType = leaf.getViewState()?.type;
        if (viewType && railCtx.items.some((item) => item.viewType === viewType)) {
          const changed = railCtx.activePanel !== viewType;
          railCtx.activePanel = viewType;
          this.getRailState(railCtx.side).activePanel = viewType;
          this.refreshRailStates(railCtx);
          if (changed) this.scheduleSave();
        }
        return;
      }
      const floatRec = this.floats.find((f) => !f.win.closed && f.win === leafWin);
      if (floatRec) {
        this.activeFloatId = floatRec.id;
        const viewType = leaf.getViewState()?.type;
        if (viewType && !isStickyDocumentViewType(viewType)) {
          this.checkCompatForView(viewType, true);
        }
        this.updateFloatMetadata(floatRec);
        this.syncStickyActiveFileToTracker(false);
      }
    });
    const fileOpenRef = this.app.workspace.on("file-open", () => {
      for (const f of this.floats) {
        if (!f.win.closed) this.updateFloatMetadata(f);
      }
      const lastWin = getWorkspaceActiveFileTracker(this.app).getLastActiveWindow();
      if (lastWin && this.isStickyWindow(lastWin)) {
        this.syncStickyActiveFileToTracker(false);
      }
    });
    const layoutChangeRef = this.app.workspace.on("layout-change", () => {
      this.syncAllWindowTabDragListeners();
      for (const f of this.floats) {
        if (!f.win.closed) this.updateFloatMetadata(f);
      }
      // Side Panel 內建立或調整上下 splits 時，同步更新 panelLeaves 並觸發 auto-save
      for (const ctx of this.getOpenRailContexts()) {
        if (!ctx.win || ctx.win.closed) continue;
        this.applySidebarDomClasses(ctx.win.document);
        this.scheduleSave();
      }
    });
    this.eventRefs.push(ref, fileOpenRef, layoutChangeRef);
    this.syncAllWindowTabDragListeners();

    const metaRef = this.app.metadataCache?.on?.("changed", (changedFile) => {
      for (const f of this.floats) {
        if (f.win.closed) continue;
        const activeFile = this.getActiveFileInFloat(f);
        if (activeFile && activeFile.path === changedFile.path) {
          this.refreshFloatNoteTint(f);
        }
      }
    });
    if (metaRef) {
      this.metaEventRefs.push(metaRef);
    }
  }

  private ensureTabDragListener(doc: Document | null | undefined): void {
    if (!doc || this.tabDragListenerCleanups.has(doc)) return;
    const onTabDragStart = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest?.(".workspace-tab-header")) {
        this.lastFloatTabDragAt = Date.now();
      }
    };
    doc.addEventListener("dragstart", onTabDragStart, true);
    this.tabDragListenerCleanups.set(doc, () => {
      doc.removeEventListener("dragstart", onTabDragStart, true);
    });
  }

  private syncAllWindowTabDragListeners(): void {
    for (const [doc, cleanup] of Array.from(this.tabDragListenerCleanups.entries())) {
      if (!doc.defaultView || doc.defaultView.closed) {
        cleanup();
        this.tabDragListenerCleanups.delete(doc);
      }
    }
    this.ensureTabDragListener(window.document);
    this.app.workspace.iterateAllLeaves((leaf) => {
      const win = getLeafWindow(leaf);
      if (win && !win.closed) {
        this.ensureTabDragListener(win.document);
      }
    });
  }

  private uninstallSpaceRouter(): void {
    for (const cleanup of this.tabDragListenerCleanups.values()) {
      cleanup();
    }
    this.tabDragListenerCleanups.clear();
    for (let i = this.patchedRouterMethods.length - 1; i >= 0; i -= 1) {
      restorePatchedMethod(this.patchedRouterMethods[i]);
    }
    this.patchedRouterMethods = [];
    for (const ref of this.eventRefs) {
      this.app.workspace.offref(ref);
    }
    this.eventRefs = [];
    for (const ref of this.metaEventRefs) {
      this.app.metadataCache?.offref?.(ref);
    }
    this.metaEventRefs = [];
  }

  private getActiveLeafInFloat(record: FloatRecord): WorkspaceLeaf | null {
    const currentActive = this.getCurrentActiveLeaf();
    if (currentActive && getLeafWindow(currentActive) === record.win) {
      return currentActive;
    }
    let found: WorkspaceLeaf | null = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (getLeafWindow(leaf) !== record.win) return;
      // INTERNAL API: WorkspaceLeaf.tabHeaderEl - reads `.is-active` when focus is outside this popout window.
      const headerEl = (leaf as unknown as { tabHeaderEl?: HTMLElement }).tabHeaderEl;
      if (headerEl?.classList.contains("is-active")) {
        found = leaf;
      } else if (!found) {
        found = leaf;
      }
    });
    return found;
  }

  private getActiveFileInFloat(record: FloatRecord): TFile | null {
    const activeLeaf = this.getActiveLeafInFloat(record);
    const filePath = (activeLeaf?.getViewState()?.state as { file?: string } | undefined)?.file;
    if (!filePath) return null;
    const af = this.app.vault.getAbstractFileByPath(filePath);
    return af instanceof TFile ? af : null;
  }

  private collectCandidateTabs(): RouteCandidateTab[] {
    const tabs: RouteCandidateTab[] = [];
    const activeLeaf = this.getCurrentActiveLeaf();
    this.app.workspace.iterateAllLeaves((leaf) => {
      const win = getLeafWindow(leaf);
      const rec = win ? this.floats.find((f) => f.win === win) : undefined;
      if (!rec) return;
      const state = leaf.getViewState();
      const viewType = state?.type;
      const filePath = (state?.state as { file?: string } | undefined)?.file;
      // INTERNAL API: WorkspaceLeaf.tabHeaderEl - determines per-window active tab even when blurred.
      const headerEl = (leaf as unknown as { tabHeaderEl?: HTMLElement }).tabHeaderEl;
      const isActiveInWindow = leaf === activeLeaf || Boolean(headerEl?.classList.contains("is-active"));
      // INTERNAL API: WorkspaceLeaf.pinned - reads native tab pin state for Rule 3a preservation.
      const isPinned = Boolean((leaf as unknown as { pinned?: boolean }).pinned);
      tabs.push({
        windowId: rec.id,
        leafId: getLeafId(leaf),
        filePath,
        isActiveInWindow,
        isPinned,
        isToolView: !isStickyDocumentViewType(viewType),
      });
    });
    return tabs;
  }

  private findLeafByIdInFloats(leafId: string): WorkspaceLeaf | null {
    if (!leafId) return null;
    let found: WorkspaceLeaf | null = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (found) return;
      if (getLeafId(leaf) === leafId) found = leaf;
    });
    return found;
  }

  private attachOneShotRule1Guard(
    candidateLeaf: WorkspaceLeaf,
    opts: { cleanupTempLeaf: () => void; onProceed?: () => void },
  ): void {
    const leafRecord = candidateLeaf as unknown as Record<string, unknown>;
    const origOpenFile = Reflect.get(leafRecord, "openFile") as
      | ((file: TFile, openState?: unknown) => Promise<void>)
      | undefined;
    // INTERNAL API: WorkspaceLeaf.openLinkText - optional internal subpath-aware link opener on WorkspaceLeaf.
    const origOpenLinkText = (candidateLeaf as unknown as {
      openLinkText?: (linktext: string, sourcePath: string, openViewState?: unknown) => Promise<void>;
    }).openLinkText;

    const patched: PatchedMethodRecord[] = [];
    let restored = false;
    const restore = () => {
      if (restored) return;
      restored = true;
      for (const rec of patched) restorePatchedMethod(rec);
    };
    const cleanupTimer = window.setTimeout(restore, 150);

    const tryRedirectRule1 = (filePath: string): WorkspaceLeaf | null => {
      const active = this.getActiveFloat();
      const decision = decideStickyRoute(filePath, active ? active.id : null, this.collectCandidateTabs());
      if (decision.kind === "raise-existing" && decision.leafId !== getLeafId(candidateLeaf)) {
        const rec = this.floats.find((f) => f.id === decision.windowId);
        const existingLeaf = this.findLeafByIdInFloats(decision.leafId);
        if (rec && existingLeaf) {
          opts.cleanupTempLeaf();
          this.focusExistingFloatLeaf(rec, existingLeaf);
          return existingLeaf;
        }
      }
      return null;
    };

    const finishOnDestination = () => {
      const destWin = getLeafWindow(candidateLeaf);
      const destRec = this.floats.find((f) => !f.win.closed && f.win === destWin);
      if (destRec) {
        this.wakeFloatRecord(destRec);
        this.activeFloatId = destRec.id;
        this.app.workspace.setActiveLeaf(candidateLeaf, { focus: true });
        this.updateFloatMetadata(destRec);
        this.syncStickyActiveFileToTracker(true);
        destRec.bw?.show();
        destRec.bw?.moveTop();
        this.scheduleSave();
      }
    };

    if (typeof origOpenFile === "function") {
      patched.push(
        patchMethodPrototypeSafe(leafRecord, "openFile", async (file: TFile, openState?: unknown): Promise<void> => {
          window.clearTimeout(cleanupTimer);
          restore();
          if (tryRedirectRule1(file.path)) return;
          opts.onProceed?.();
          await Reflect.apply(origOpenFile, candidateLeaf, [file, openState]);
          finishOnDestination();
        }),
      );
    }

    if (typeof origOpenLinkText === "function") {
      patched.push(
        patchMethodPrototypeSafe(leafRecord, "openLinkText", async (
          linktext: string,
          sourcePath: string,
          openViewState?: unknown,
        ): Promise<void> => {
          window.clearTimeout(cleanupTimer);
          restore();
          const filePart = linktext.split("#")[0].split("^")[0];
          const dest = filePart ? this.app.metadataCache.getFirstLinkpathDest(filePart, sourcePath ?? "") : null;
          if (dest instanceof TFile) {
            const existingLeaf = tryRedirectRule1(dest.path);
            if (existingLeaf) {
              if (linktext.includes("#") || linktext.includes("^")) {
                const existingOpenLink = (existingLeaf as unknown as {
                  openLinkText?: (lt: string, sp: string, ovs?: unknown) => Promise<void>;
                }).openLinkText;
                if (typeof existingOpenLink === "function") {
                  await existingOpenLink.call(existingLeaf, linktext, sourcePath, openViewState);
                }
              }
              return;
            }
          }
          opts.onProceed?.();
          await Reflect.apply(origOpenLinkText, candidateLeaf, [linktext, sourcePath, openViewState]);
          finishOnDestination();
        }),
      );
    }
  }

  private focusExistingFloatLeaf(rec: FloatRecord, leaf: WorkspaceLeaf): void {
    this.wakeFloatRecord(rec);
    this.activeFloatId = rec.id;
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    this.syncStickyActiveFileToTracker(true);
    rec.bw?.show();
    rec.bw?.moveTop();
    rec.bw?.focus();
    rec.win.document.body.classList.add(STICKY_FLASH_CLASS);
    window.setTimeout(() => rec.win.document.body.classList.remove(STICKY_FLASH_CLASS), 700);
  }

  private resolveNewFloatBounds(originWin?: Window | null): StickyRect {
    let workArea: StickyRect | null = null;
    if (originWin && !originWin.closed) {
      const originBw = getBrowserWindow(originWin);
      if (originBw) {
        workArea = getDisplayForRect(cloneRect(originBw.getBounds())).workArea;
      } else {
        const railCtx = this.getRailContextByWindow(originWin);
        if (railCtx) {
          workArea = getDisplayMetrics(this.getRailState(railCtx.side).displayId).workArea;
        }
      }
    }
    if (!workArea) {
      const activeFloat = this.getActiveFloat();
      if (activeFloat?.bw && !activeFloat.win.closed) {
        workArea = getDisplayForRect(cloneRect(activeFloat.bw.getBounds())).workArea;
      } else {
        const firstRail = this.getOpenRailContexts()[0];
        workArea = getDisplayMetrics(firstRail ? this.getRailState(firstRail.side).displayId : null).workArea;
      }
    }
    const width = Math.min(FLOAT_WIDTH_DEFAULT, Math.max(320, workArea.width - 40));
    const height = Math.min(FLOAT_HEIGHT_DEFAULT, Math.max(240, workArea.height - 40));
    const cascade = (this.floats.length % 5) * 28;
    const rawX = Math.round(workArea.x + Math.max(0, (workArea.width - width) / 2) + cascade);
    const rawY = Math.round(workArea.y + Math.max(0, (workArea.height - height) / 2) + cascade);
    const x = Math.max(workArea.x, Math.min(rawX, workArea.x + workArea.width - width));
    const y = Math.max(workArea.y, Math.min(rawY, workArea.y + workArea.height - height));
    return { x, y, width, height };
  }

  private getReusableOrNewFloatLeafSync(originWin?: Window | null): WorkspaceLeaf | null {
    this.floats = this.floats.filter((f) => !f.win.closed);
    if (this.floatsHidden) {
      this.floatsHidden = false;
      for (const f of this.floats) f.bw?.show();
      for (const ctx of this.getOpenRailContexts()) this.refreshRailStates(ctx);
    }
    const active = this.getActiveFloat();
    const orderedFloats = active
      ? [active, ...this.floats.filter((f) => f !== active)]
      : [...this.floats];

    const activateAndShowFloat = (f: FloatRecord, targetLeaf: WorkspaceLeaf) => {
      this.wakeFloatRecord(f);
      this.activeFloatId = f.id;
      f.bw?.show();
      f.bw?.moveTop();
      this.app.workspace.setActiveLeaf(targetLeaf, { focus: true });
    };

    for (const f of orderedFloats) {
      const leaf = this.getActiveLeafInFloat(f);
      if (!leaf) continue;
      const viewType = leaf.getViewState()?.type;
      if (isStickyDocumentViewType(viewType)) {
        // INTERNAL API: WorkspaceLeaf.pinned - checks native pin state so pinned tabs are never overwritten.
        const isNativePinned = Boolean((leaf as unknown as { pinned?: boolean }).pinned);
        if (!isNativePinned) {
          this.attachOneShotRule1Guard(leaf, {
            cleanupTempLeaf: () => {},
            onProceed: () => activateAndShowFloat(f, leaf),
          });
          return leaf;
        }
        const ws = this.app.workspace as unknown as {
          createLeafInParent?(parent: unknown, index: number): WorkspaceLeaf;
        };
        const parent = (leaf as unknown as { parent?: unknown }).parent;
        // INTERNAL API: Workspace.createLeafInParent - spawns sibling tab in active Float View when active tab is pinned.
        if (parent && typeof ws.createLeafInParent === "function") {
          this.internalLeafCreationDepth += 1;
          try {
            const newTab = ws.createLeafInParent(parent, 999);
            this.attachOneShotRule1Guard(newTab, {
              cleanupTempLeaf: () => {
                try { newTab.detach(); } catch { /* Ignore. */ }
              },
              onProceed: () => activateAndShowFloat(f, newTab),
            });
            return newTab;
          } finally {
            this.internalLeafCreationDepth = Math.max(0, this.internalLeafCreationDepth - 1);
          }
        }
      } else {
        // Tool / AI chat / third-party explorer Float View: never overwrite its active leaf;
        // check if there is a sibling unpinned document tab in this same Float View.
        let docLeaf: WorkspaceLeaf | null = null;
        this.app.workspace.iterateAllLeaves((cand) => {
          if (docLeaf || getLeafWindow(cand) !== f.win) return;
          const candType = cand.getViewState()?.type;
          // INTERNAL API: WorkspaceLeaf.pinned - excludes pinned tabs when selecting sibling doc leaf.
          const candPinned = Boolean((cand as unknown as { pinned?: boolean }).pinned);
          if (isStickyDocumentViewType(candType) && !candPinned) {
            docLeaf = cand;
          }
        });
        if (docLeaf) {
          const matchedLeaf = docLeaf;
          this.attachOneShotRule1Guard(matchedLeaf, {
            cleanupTempLeaf: () => {},
            onProceed: () => activateAndShowFloat(f, matchedLeaf),
          });
          return matchedLeaf;
        }
      }
    }

    const ws = this.app.workspace as unknown as {
      openPopoutLeaf?: (opts?: { x?: number; y?: number; width?: number; height?: number; size?: { width: number; height: number } }) => WorkspaceLeaf;
    };
    // INTERNAL API: Workspace.openPopoutLeaf - synchronous popout spawn when routing from panel or tool view.
    if (typeof ws.openPopoutLeaf === "function") {
      this.pendingStickyOpenTokens += 1;
      const targetBounds = this.resolveNewFloatBounds(originWin);
      const leaf = ws.openPopoutLeaf({
        x: targetBounds.x,
        y: targetBounds.y,
        width: targetBounds.width,
        height: targetBounds.height,
        size: { width: targetBounds.width, height: targetBounds.height },
      });
      if (leaf) {
        let cancelled = false;
        this.attachOneShotRule1Guard(leaf, {
          cleanupTempLeaf: () => {
            cancelled = true;
            const win = getLeafWindow(leaf);
            try { leaf.detach(); } catch { /* Ignore. */ }
            try { if (win && win !== window && !win.closed) win.close(); } catch { /* Ignore. */ }
          },
        });
        void this.waitAndAttachFloatChrome(leaf, () => cancelled, targetBounds);
        return leaf;
      }
      this.pendingStickyOpenTokens = Math.max(0, this.pendingStickyOpenTokens - 1);
    }
    return null;
  }

  private async waitAndAttachFloatChrome(
    leaf: WorkspaceLeaf,
    isCancelled?: () => boolean,
    initialBounds?: StickyRect,
  ): Promise<void> {
    for (let i = 0; i < 40; i += 1) {
      if (isCancelled?.()) {
        this.pendingStickyOpenTokens = Math.max(0, this.pendingStickyOpenTokens - 1);
        return;
      }
      const doc = leaf.view?.containerEl?.ownerDocument;
      const candidate = doc?.defaultView ?? null;
      if (candidate && candidate !== window && doc.location.href === "about:blank") {
        if (isCancelled?.() || candidate.closed) {
          this.pendingStickyOpenTokens = Math.max(0, this.pendingStickyOpenTokens - 1);
          return;
        }
        this.stickyWindows.add(candidate);
        if (!this.floats.some((f) => f.win === candidate)) {
          const rec = this.attachFloatChrome(candidate);
          if (initialBounds && rec.bw) {
            rec.bw.setBounds(initialBounds);
          }
          this.scheduleSave();
        }
        return;
      }
      await new Promise<void>((r) => window.setTimeout(r, 25));
    }
  }

  private renderRailBarElement(ctx: RailSideContext, win: Window): void {
    const doc = win.document;
    const railState = this.getRailState(ctx.side);

    const rail = doc.body.createDiv(STICKY_RAIL_CLASS);
    rail.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (this.activeLayout) {
        this.host.showRailContextMenu?.(win, ev, ctx.side, this.activeLayout);
      }
    });

    const grip = rail.createDiv("sticky-rail-grip");
    grip.setAttribute("title", t("sticky.dragRailHint"));
    setIcon(grip, "grip-horizontal");
    this.installRailPointerDrag(ctx, grip, win);

    const addBtn = (key: string, icon: string, hint: string, onClick: () => void) => {
      const btn = createStickyIconButton(rail, icon, hint, onClick, true);
      ctx.buttons.set(key, btn);
    };

    for (const item of ctx.items) {
      const icon = item.icon || DEFAULT_ICON_BY_VIEW[item.viewType] || "layout-grid";
      const hint = item.label || item.viewType;
      addBtn(item.viewType, icon, hint, () => this.togglePanelView(ctx, item.viewType));
    }

    rail.createDiv("sticky-rail-sep");

    const autoHideIcon = ctx.side === "right" ? "panel-right-close" : "panel-left-close";
    addBtn("autohide", autoHideIcon, t("sticky.autoHideOffHint"), () => {
      railState.autoHide = !railState.autoHide;
      this.refreshRailStates(ctx);
      this.applyUnifiedGeometry(ctx);
      this.scheduleSave();
    });

    rail.createDiv("sticky-rail-spacer");
    rail.createDiv("sticky-rail-sep");

    addBtn("quickopen", "file-search", t("sticky.quickOpenHint"), () => this.openQuickOpenInMainWindow(win));
    addBtn("newnote", "file-plus", t("sticky.newNoteHint"), () => void this.createStickyNote(win));
    addBtn("hidefloats", "eye", t("sticky.hideFloatsHint"), () => this.toggleHideFloats());
    addBtn("close", "x", t("sticky.closeSpaceHint"), () => void this.closeAll(true));

    const pillIcon = rail.createDiv("sticky-rail-pill-icon");
    setIcon(pillIcon, ctx.side === "right" ? "chevrons-left" : "chevrons-right");
  }

  private mountRailAndHeaderUI(ctx: RailSideContext, win: Window): void {
    const doc = win.document;
    doc.body.classList.add(
      STICKY_RAIL_PANEL_CLASS,
      ctx.side === "right" ? STICKY_RAIL_RIGHT_CLASS : STICKY_RAIL_LEFT_CLASS,
    );
    doc.title = this.activeLayout?.name || "Sticky Space";

    doc.querySelector(`.${STICKY_RAIL_CLASS}`)?.remove();
    ctx.buttons.clear();
    this.renderRailBarElement(ctx, win);

    const tabHeader = doc.querySelector<HTMLElement>(".workspace-tab-header-container");
    if (tabHeader && !tabHeader.querySelector(`.${STICKY_TAB_CONTROLS_CLASS}`)) {
      const controls = tabHeader.createDiv(STICKY_TAB_CONTROLS_CLASS);
      const pinBtn = createStickyIconButton(controls, "pin", ctx.panelPinned ? t("sticky.unpinPanelHint") : t("sticky.pinPanelHint"), () => {
        ctx.panelPinned = !ctx.panelPinned;
        pinBtn.classList.toggle("is-active", ctx.panelPinned);
        pinBtn.setAttribute("title", ctx.panelPinned ? t("sticky.unpinPanelHint") : t("sticky.pinPanelHint"));
        const rs = this.getRailState(ctx.side);
        rs.panelPinned = ctx.panelPinned;
        rs.panelOpen = ctx.panelOpen;
        this.applyUnifiedGeometry(ctx);
        this.scheduleSave();
      });
      pinBtn.classList.toggle("is-active", ctx.panelPinned);
      createStickyIconButton(controls, "x", t("sticky.collapsePanelHint"), () => this.collapsePanel(ctx));
    }

    ctx.bw?.on?.("blur", () => {
      if (ctx.panelOpen && !ctx.panelPinned) {
        window.setTimeout(() => {
          if (ctx.panelOpen && !ctx.panelPinned && ctx.win && !ctx.win.closed && !ctx.win.document.hasFocus()) {
            this.collapsePanel(ctx);
          }
        }, 120);
      }
    });
    doc.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && ctx.panelOpen && !ctx.panelPinned) {
        this.collapsePanel(ctx);
      }
    });

    this.installRailHotkeyScope(win);

    doc.documentElement.addEventListener("mouseenter", () => {
      if (doc.body.classList.contains(STICKY_RAIL_DRAGGING_CLASS)) return;
      if (Date.now() < ctx.suppressHoverUntil) return;
      if (ctx.collapseHoverTimer !== null) {
        window.clearTimeout(ctx.collapseHoverTimer);
        ctx.collapseHoverTimer = null;
      }
      if (!ctx.hovered) {
        ctx.hovered = true;
        const railState = this.getRailState(ctx.side);
        if (!ctx.panelOpen || (ctx.panelPinned && railState.autoHide)) {
          this.applyUnifiedGeometry(ctx);
        }
      }
    });
    doc.documentElement.addEventListener("mouseleave", () => {
      if (ctx.collapseHoverTimer !== null) {
        window.clearTimeout(ctx.collapseHoverTimer);
      }
      ctx.collapseHoverTimer = window.setTimeout(() => {
        ctx.collapseHoverTimer = null;
        if (!ctx.bw || !ctx.win || ctx.win.closed) return;
        const railState = this.getRailState(ctx.side);
        // 未 pin 且 panel 開著時交由 blur/Esc 處理；已 pin 且開啟 auto-hide 時連同 panel 一起縮進
        if (ctx.panelOpen && !(ctx.panelPinned && railState.autoHide)) return;
        const cursor = getCursorScreenPoint();
        if (cursor) {
          const b = cloneRect(ctx.bw.getBounds());
          const pad = 2;
          if (cursor.x >= b.x - pad && cursor.x <= b.x + b.width + pad && cursor.y >= b.y - pad && cursor.y <= b.y + b.height + pad) {
            return;
          }
        }
        ctx.hovered = false;
        this.applyUnifiedGeometry(ctx);
      }, 180);
    });

    this.refreshRailStates(ctx);
  }

  private installRailHotkeyScope(win: Window): void {
    if (!this.railScope) {
      const scope = new Scope(this.app.scope);
      const execCmd = (id: string) => {
        this.popRailScope();
        this.focusMainWindow();
        window.setTimeout(() => {
          // INTERNAL API: App.commands.executeCommandById - forwards global hotkeys out of narrow Rail.
          (this.app as unknown as { commands?: { executeCommandById?(cmdId: string): void } }).commands?.executeCommandById?.(id);
        }, 60);
        return false;
      };
      scope.register(["Mod"], "p", () => execCmd("command-palette:open"));
      scope.register([], "F1", () => execCmd("app:open-help"));
      this.railScope = scope;
    }

    const push = () => {
      if (this.railScope && !this.railScopePushed) {
        this.app.keymap.pushScope(this.railScope);
        this.railScopePushed = true;
      }
    };
    win.addEventListener("focus", push);
    win.addEventListener("blur", () => this.popRailScope());
    if (win.document.hasFocus()) push();
  }

  private popRailScope(): void {
    if (this.railScope && this.railScopePushed) {
      this.app.keymap.popScope(this.railScope);
      this.railScopePushed = false;
    }
  }

  private installRailPointerDrag(ctx: RailSideContext, grip: HTMLElement, win: Window): void {
    let dragging = false;
    let startCursorX = 0;
    let startCursorY = 0;
    let startRailX = 0;
    let startRailY = 0;

    const getPointerDip = (ev: PointerEvent): { x: number; y: number } => {
      return getCursorScreenPoint() ?? { x: ev.screenX, y: ev.screenY };
    };

    grip.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || !ctx.bw) return;
      dragging = true;
      // 拖曳開始時暫時移除貼邊 bleed 與恢復不透明，確保拖曳過程中左右 padding 完全對稱
      ctx.bw.setOpacity?.(1);
      win.document.body.style.removeProperty("--sticky-rail-edge-bleed");
      win.document.body.classList.remove(STICKY_RAIL_FLUSH_EDGE_CLASS);
      const pt = getPointerDip(ev);
      const bounds = cloneRect(ctx.bw.getBounds());
      const ribbonW = readRibbonWidth(win.document);
      const normalW = ctx.panelOpen ? ribbonW + this.state.panelWidth : ribbonW;
      const normalH = ctx.panelOpen ? Math.max(ctx.railContentHeight, PANEL_HEIGHT_DEFAULT) : ctx.railContentHeight;
      startCursorX = pt.x;
      startCursorY = pt.y;
      startRailX = bounds.x;
      startRailY = bounds.y;
      if (bounds.width !== normalW) {
        ctx.bw.setBounds({ x: bounds.x, y: bounds.y, width: normalW, height: normalH });
      }
      win.document.body.classList.add(STICKY_RAIL_DRAGGING_CLASS);
      grip.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });

    win.addEventListener("pointermove", (ev) => {
      if (!dragging || !ctx.bw) return;
      const pt = getPointerDip(ev);
      const ribbonW = readRibbonWidth(win.document);
      const width = ctx.panelOpen ? ribbonW + this.state.panelWidth : ribbonW;
      const height = ctx.panelOpen ? Math.max(ctx.railContentHeight, PANEL_HEIGHT_DEFAULT) : ctx.railContentHeight;
      const nextX = Math.round(startRailX + (pt.x - startCursorX));
      const nextY = Math.round(startRailY + (pt.y - startCursorY));
      ctx.railY = nextY;
      ctx.bw.setBounds({ x: nextX, y: nextY, width, height });
    });

    const endDrag = (ev: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      win.document.body.classList.remove(STICKY_RAIL_DRAGGING_CLASS);
      const pt = getPointerDip(ev);
      const { workArea, displayId, scaleFactor } = getDisplayForPoint(pt);
      const height = ctx.panelOpen ? Math.max(ctx.railContentHeight, PANEL_HEIGHT_DEFAULT) : ctx.railContentHeight;
      const maxY = workArea.y + workArea.height - height;
      const clampedY = Math.max(workArea.y, Math.min(maxY, ctx.railY));
      ctx.railY = clampedY;
      const maxSpan = Math.max(1, workArea.height - ctx.railContentHeight);
      const railState = this.getRailState(ctx.side);
      const previousDisplayId = railState.displayId;
      railState.offsetYRatio = Math.max(0, Math.min(1, (clampedY - workArea.y) / maxSpan));
      railState.displayId = displayId;
      if (railState.autoHide && (!ctx.panelOpen || ctx.panelPinned)) {
        ctx.hovered = false;
        ctx.suppressHoverUntil = Date.now() + 260;
      }
      const dprMismatch =
        typeof scaleFactor === "number" &&
        scaleFactor > 0 &&
        Math.abs(win.devicePixelRatio - scaleFactor) > 0.05;
      if (displayId !== previousDisplayId || dprMismatch) {
        this.scheduleRailDpiSettle(ctx);
      } else {
        this.applyUnifiedGeometry(ctx);
      }
      this.scheduleSave();
    };
    win.addEventListener("pointerup", endDrag);
    win.addEventListener("pointercancel", endDrag);
  }

  private measureRailContentHeight(ctx: RailSideContext): void {
    const win = ctx.win;
    if (!win || win.closed) return;
    // 交界邊縮合為小按鈕（collapsedPill）時所有工具列按鈕為 display:none，量測高度會變成 0，不可覆寫有效高度。
    if (win.document.body.classList.contains(STICKY_COLLAPSED_PILL_CLASS)) return;
    const rail = win.document.querySelector(`.${STICKY_RAIL_CLASS}`);
    if (!rail) return;
    const style = win.getComputedStyle(rail);
    const padY = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
    const gap = Number.parseFloat(style.rowGap || style.gap) || 0;
    const items = Array.from(rail.children).filter(
      (el) => !el.classList.contains("sticky-rail-spacer") && !el.classList.contains("sticky-rail-pill-icon"),
    );
    const itemsHeight = items.reduce((sum, el) => {
      const cs = win.getComputedStyle(el);
      const my = (Number.parseFloat(cs.marginTop) || 0) + (Number.parseFloat(cs.marginBottom) || 0);
      return sum + el.getBoundingClientRect().height + my;
    }, 0);
    if (items.length > 0 && itemsHeight <= 0) return;
    const total = Math.ceil(padY + itemsHeight + Math.max(0, items.length - 1) * gap + 12);
    if (total > 0) {
      ctx.railContentHeight = total;
    }
  }

  private focusMainWindow(): void {
    const mainBw = getBrowserWindow(window);
    mainBw?.show();
    mainBw?.focus();
    window.focus();
    let mainLeaf: WorkspaceLeaf | null = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (!mainLeaf && getLeafWindow(leaf) === window) {
        mainLeaf = leaf;
      }
    });
    if (mainLeaf) {
      this.app.workspace.setActiveLeaf(mainLeaf, { focus: true });
    }
  }

  private openQuickOpenInMainWindow(originWin?: Window | null): void {
    this.focusMainWindow();
    window.setTimeout(() => {
      openStickyQuickOpenModal(this.app, (file) => void this.routeOpenFile(file, undefined, originWin));
    }, 60);
  }

  private togglePanelView(ctx: RailSideContext, kind: string): void {
    if (!ctx.win || ctx.win.closed) return;
    if (!this.checkCompatForView(kind, true)) return;
    if (ctx.panelOpen && ctx.activePanel === kind) {
      this.collapsePanel(ctx);
      return;
    }
    ctx.activePanel = kind;
    ctx.panelOpen = true;
    ctx.hovered = true;
    const rs = this.getRailState(ctx.side);
    rs.activePanel = kind;
    rs.panelOpen = true;
    this.syncStickyActiveFileToTracker(false);
    const targetLeaf = ctx.panelLeaves.get(kind);
    if (targetLeaf) {
      const wasDeferred = Boolean((targetLeaf as unknown as { isDeferred?: boolean }).isDeferred);
      this.app.workspace.setActiveLeaf(targetLeaf, { focus: true });
      if (wasDeferred) {
        void (targetLeaf as unknown as { loadIfDeferred?: () => Promise<void> }).loadIfDeferred?.().then(() => {
          this.syncStickyActiveFileToTracker(true);
        });
      }
    }
    this.refreshRailStates(ctx);
    this.applyUnifiedGeometry(ctx);
    ctx.bw?.focus();
    this.scheduleSave();
  }

  private collapsePanel(ctx: RailSideContext): void {
    if (!ctx.panelOpen) return;
    ctx.panelOpen = false;
    this.getRailState(ctx.side).panelOpen = false;
    this.refreshRailStates(ctx);
    this.applyUnifiedGeometry(ctx);
    this.scheduleSave();
  }

  private applyUnifiedGeometry(ctx: RailSideContext): void {
    if (!ctx.bw || !ctx.win || ctx.win.closed) return;
    const railState = this.getRailState(ctx.side);
    const { workArea, displayId: resolvedDisplayId } = getDisplayMetrics(railState.displayId);
    const doc = ctx.win.document;
    const ribbonW = readRibbonWidth(doc);
    const collapsedW = Math.max(1, Math.round(ribbonW * this.state.collapsedRatio));

    // Pin + AutoHide 連動：當 side panel 已 pin 且 autoHide 啟用時，滑鼠離開後連同 panel 一起收合；
    // 滑鼠移入彈出時自動回復 side panel 顯示。
    // 雙螢幕交界邊（外側仍有其他螢幕）受限於 Windows 非透明視窗最小寬度與 WM_DPICHANGED，無法縮至 7px 細條；
    // 因此交界邊改為縮成小方形圓角按鈕（pill），hover 時展開 Rail（與已 pin 的 panel）。
    const hasBeyond = hasAnyDisplayBeyondEdge(resolvedDisplayId, ctx.side);
    const autoHiddenWithPinnedPanel = ctx.panelOpen && ctx.panelPinned && railState.autoHide && !ctx.hovered;
    const effectivePanelVisible = ctx.panelOpen && !autoHiddenWithPinnedPanel;
    const wantsCollapse = (!ctx.panelOpen || autoHiddenWithPinnedPanel) && railState.autoHide && !ctx.hovered;
    const collapsed = wantsCollapse && !hasBeyond;
    const collapsedPill = wantsCollapse && hasBeyond;

    for (const tabsEl of Array.from(doc.querySelectorAll(".workspace-tabs"))) {
      tabsEl.classList.add("mod-sidedock");
    }
    doc.body.classList.toggle(STICKY_PANEL_OPEN_CLASS, effectivePanelVisible);
    doc.body.classList.toggle(STICKY_COLLAPSED_CLASS, collapsed);
    doc.body.classList.toggle(STICKY_COLLAPSED_PILL_CLASS, collapsedPill);
    doc.body.classList.add(STICKY_RAIL_FLUSH_EDGE_CLASS);
    this.host.applySpaceTheme?.(ctx.win, this.activeLayout);

    // 貼螢幕邊緣那一側若在 Rail 實際垂直區間內無相鄰螢幕，展開時往外推出一小段 bleed 隱藏 OS 圓角與該側外框；
    // 若該垂直區間確實有相鄰螢幕並排，bleed 嚴格為 0 避免溢到另一螢幕。
    // 套用 setBounds 後讀回實際位置，以「實際推到螢幕外的距離」設定 CSS bleed，確保左右 padding 永遠對稱。
    const targetH = effectivePanelVisible
      ? Math.max(ctx.railContentHeight, PANEL_HEIGHT_DEFAULT)
      : ctx.railContentHeight;
    const hasAdjacent = hasAdjacentDisplayAtEdge(resolvedDisplayId, ctx.side, ctx.railY, targetH);
    let requestedBleed = 0;
    if (!collapsed && !hasAdjacent) {
      const detectedRadius = Number.parseFloat(doc.body.style.getPropertyValue("--window-space-detected-corner-radius"));
      const borderInset = Number.parseFloat(doc.body.style.getPropertyValue("--window-space-border-inset"));
      const r = Number.isFinite(detectedRadius) ? detectedRadius : 8;
      const b = Number.isFinite(borderInset) ? borderInset : 1;
      requestedBleed = Math.max(8, Math.ceil(r + b + 2));
    }

    const applyExpandedWithActualBleed = (visibleW: number, height: number) => {
      ctx.bw?.setOpacity?.(1);
      const targetX = ctx.side === "right" ? workArea.x + workArea.width - visibleW : workArea.x - requestedBleed;
      ctx.bw?.setBounds({ x: targetX, y: ctx.railY, width: visibleW + requestedBleed, height });
      let actualBleed = 0;
      if (requestedBleed > 0 && ctx.bw) {
        const live = cloneRect(ctx.bw.getBounds());
        actualBleed = ctx.side === "right"
          ? Math.max(0, Math.min(requestedBleed, (live.x + live.width) - (workArea.x + workArea.width)))
          : Math.max(0, Math.min(requestedBleed, workArea.x - live.x));
        if (actualBleed !== requestedBleed) {
          const correctedX = ctx.side === "right" ? workArea.x + workArea.width - visibleW : workArea.x - actualBleed;
          ctx.bw.setBounds({ x: correctedX, y: ctx.railY, width: visibleW + actualBleed, height });
        }
      } else if (hasAdjacent && ctx.bw) {
        const live = cloneRect(ctx.bw.getBounds());
        if (ctx.side === "right" && live.x + live.width > workArea.x + workArea.width) {
          const overshoot = (live.x + live.width) - (workArea.x + workArea.width);
          ctx.bw.setBounds({ x: live.x - overshoot, y: ctx.railY, width: live.width, height });
        } else if (ctx.side === "left" && live.x < workArea.x) {
          ctx.bw.setBounds({ x: workArea.x, y: ctx.railY, width: live.width, height });
        }
      }
      if (actualBleed > 0) {
        doc.body.style.setProperty("--sticky-rail-edge-bleed", `${actualBleed}px`);
      } else {
        doc.body.style.removeProperty("--sticky-rail-edge-bleed");
      }
    };

    if (effectivePanelVisible) {
      ctx.bw.setResizable?.(true);
      const panelW = this.state.panelWidth || STICKY_DEFAULT_PANEL_WIDTH;
      const visibleW = ribbonW + panelW;
      applyExpandedWithActualBleed(visibleW, targetH);
    } else if (collapsed) {
      doc.body.style.removeProperty("--sticky-rail-edge-bleed");
      ctx.bw.setResizable?.(false);
      // 僅外緣邊（!hasBeyond）會進入 collapsed：直接將超出 collapsedW 的寬度推出螢幕外
      const computeCollapsedX = (w: number): number => {
        const offscreen = Math.max(0, w - collapsedW);
        return ctx.side === "right"
          ? workArea.x + workArea.width - (w - offscreen)
          : workArea.x - offscreen;
      };
      const desiredW = Math.max(1, collapsedW);
      const initialX = computeCollapsedX(ctx.railMinWidth);
      ctx.bw.setBounds({ x: initialX, y: ctx.railY, width: desiredW, height: ctx.railContentHeight });
      const actualW = ctx.bw.getBounds().width;
      if (Number.isFinite(actualW) && actualW > 0) {
        ctx.railMinWidth = actualW;
        const correctedX = computeCollapsedX(actualW);
        if (correctedX !== initialX) {
          ctx.bw.setBounds({ x: correctedX, y: ctx.railY, width: actualW, height: ctx.railContentHeight });
        }
      }
      ctx.bw.setOpacity?.(1);
    } else if (collapsedPill) {
      doc.body.style.removeProperty("--sticky-rail-edge-bleed");
      ctx.bw.setResizable?.(false);
      // 交界邊收合成貼邊最小方形圓角按鈕：
      // 以 safeW (至少 36px) 計算右側起點，確保即使 Windows 在低 DPI 下將 20px 夾緊為 ~35px，
      // 也不會跨入相鄰高 DPI 螢幕觸發 WM_DPICHANGED，同時避免大距離跳動造成視覺抖動。
      ctx.bw.setMinimumSize?.(1, 1);
      const reqSize = 20;
      const safeW = Math.max(ctx.railMinWidth, 36);
      const initialX = ctx.side === "right" ? workArea.x + workArea.width - safeW : workArea.x;
      ctx.bw.setBounds({ x: initialX, y: ctx.railY, width: reqSize, height: reqSize });
      const probed = ctx.bw.getBounds();
      const actualW = Number.isFinite(probed.width) && probed.width > 0 ? probed.width : reqSize;
      const actualH = Number.isFinite(probed.height) && probed.height > 0 ? probed.height : reqSize;
      const targetPillH = Math.min(actualH, actualW);
      let alignedX = ctx.side === "right" ? workArea.x + workArea.width - actualW : workArea.x;
      if (alignedX !== probed.x || targetPillH !== probed.height) {
        ctx.bw.setBounds({ x: alignedX, y: ctx.railY, width: actualW, height: targetPillH });
      }
      const finalBounds = ctx.bw.getBounds();
      if (ctx.side === "right" && finalBounds.x + finalBounds.width > workArea.x + workArea.width) {
        const overshoot = (finalBounds.x + finalBounds.width) - (workArea.x + workArea.width);
        alignedX = finalBounds.x - overshoot;
        ctx.bw.setBounds({ x: alignedX, y: ctx.railY, width: finalBounds.width, height: targetPillH });
      } else if (ctx.side === "left" && finalBounds.x < workArea.x) {
        ctx.bw.setBounds({ x: workArea.x, y: ctx.railY, width: finalBounds.width, height: targetPillH });
      }
      ctx.bw.setOpacity?.(1);
    } else {
      ctx.bw.setResizable?.(false);
      // 貼邊時可見 Rail 寬度同步縮減 4px（對應 CSS --size-2-2），與展開 Panel 時的 Rail 寬度 1:1 對齊
      const flushRailW = Math.max(32, ribbonW - 4);
      applyExpandedWithActualBleed(flushRailW, ctx.railContentHeight);
    }
    ctx.bw.moveTop();
  }

  private isRailBoundaryDpiMismatch(
    ctx: RailSideContext,
    metrics: ReturnType<typeof getDisplayMetrics>,
  ): boolean {
    if (!ctx.win || ctx.win.closed || !ctx.bw) return false;
    if (!hasAnyDisplayBeyondEdge(metrics.displayId, ctx.side)) return false;
    const expectedScale = metrics.scaleFactor;
    const dprMismatch =
      typeof expectedScale === "number" &&
      expectedScale > 0 &&
      Math.abs(ctx.win.devicePixelRatio - expectedScale) > 0.05;
    const live = cloneRect(ctx.bw.getBounds());
    const crossedRight = ctx.side === "right" && live.x + live.width > metrics.workArea.x + metrics.workArea.width + 4;
    const crossedLeft = ctx.side === "left" && live.x < metrics.workArea.x - 4;
    return dprMismatch || crossedRight || crossedLeft;
  }

  /**
   * 螢幕熱插拔或拖曳換螢幕後，立即套用目標螢幕幾何，並在 180ms 後做一次靜默檢查
   * （僅當 Windows/Chromium 完成 WM_DPICHANGED 後 DPR 或交界越線時才補調，避免視覺抖動）。
   */
  private scheduleRailDpiSettle(ctx: RailSideContext): void {
    this.clearRailDpiSettleTimers(ctx);
    if (!ctx.bw || !ctx.win || ctx.win.closed) return;

    const applyForCurrentDisplay = () => {
      if (!ctx.bw || !ctx.win || ctx.win.closed) return;
      const liveState = this.getRailState(ctx.side);
      const liveMetrics = getDisplayMetrics(liveState.displayId);
      liveState.displayId = liveMetrics.displayId;
      this.measureRailContentHeight(ctx);
      const maxSpan = Math.max(0, liveMetrics.workArea.height - ctx.railContentHeight);
      ctx.railY = liveMetrics.workArea.y + Math.round(maxSpan * liveState.offsetYRatio);
      this.host.applySpaceTheme?.(ctx.win, this.activeLayout);
      this.applyUnifiedGeometry(ctx);
    };

    const hopInsideTargetDisplay = () => {
      if (!ctx.bw || !ctx.win || ctx.win.closed) return;
      const liveState = this.getRailState(ctx.side);
      const liveMetrics = getDisplayMetrics(liveState.displayId);
      liveState.displayId = liveMetrics.displayId;
      const ribbonW = readRibbonWidth(ctx.win.document);
      const targetW = ctx.panelOpen
        ? ribbonW + (this.state.panelWidth || STICKY_DEFAULT_PANEL_WIDTH)
        : ribbonW;
      const targetH = ctx.panelOpen
        ? Math.max(ctx.railContentHeight, PANEL_HEIGHT_DEFAULT)
        : ctx.railContentHeight;
      const maxSpan = Math.max(0, liveMetrics.workArea.height - ctx.railContentHeight);
      ctx.railY = liveMetrics.workArea.y + Math.round(maxSpan * liveState.offsetYRatio);
      const hopRect = computeSafeInwardRailRect(ctx.side, liveMetrics.workArea, targetW, targetH, ctx.railY);
      ctx.bw.setBounds(hopRect);
    };

    const initialDpr = ctx.win.devicePixelRatio;
    const initialMetrics = getDisplayMetrics(this.getRailState(ctx.side).displayId);
    let hopped = false;

    // If a boundary rail starts or lands on an adjacent higher-DPI monitor, stepping flush to
    // the edge in one call keeps half its physical width across the boundary (no WM_DPICHANGED).
    // Hop safely inside the target display first so Windows switches DPI before aligning flush.
    if (this.isRailBoundaryDpiMismatch(ctx, initialMetrics)) {
      hopped = true;
      hopInsideTargetDisplay();
    } else {
      applyForCurrentDisplay();
    }

    const timer = window.setTimeout(() => {
      ctx.dpiSettleTimers = ctx.dpiSettleTimers.filter((t) => t !== timer);
      if (!ctx.bw || !ctx.win || ctx.win.closed) return;
      if (ctx.win.document.body.classList.contains(STICKY_RAIL_DRAGGING_CLASS)) return;
      const liveState = this.getRailState(ctx.side);
      const liveMetrics = getDisplayMetrics(liveState.displayId);
      const live = cloneRect(ctx.bw.getBounds());
      const dprChanged = ctx.win.devicePixelRatio !== initialDpr;
      const crossedRight = ctx.side === "right" && live.x + live.width > liveMetrics.workArea.x + liveMetrics.workArea.width;
      const crossedLeft = ctx.side === "left" && live.x < liveMetrics.workArea.x && hasAnyDisplayBeyondEdge(liveMetrics.displayId, "left");
      if (hopped || dprChanged || crossedRight || crossedLeft) {
        applyForCurrentDisplay();
        if (!hopped && this.isRailBoundaryDpiMismatch(ctx, liveMetrics)) {
          hopped = true;
          hopInsideTargetDisplay();
          const recoveryTimer = window.setTimeout(() => {
            ctx.dpiSettleTimers = ctx.dpiSettleTimers.filter((t) => t !== recoveryTimer);
            if (!ctx.bw || !ctx.win || ctx.win.closed) return;
            if (ctx.win.document.body.classList.contains(STICKY_RAIL_DRAGGING_CLASS)) return;
            applyForCurrentDisplay();
          }, 180);
          ctx.dpiSettleTimers.push(recoveryTimer);
        }
      }
    }, 180);
    ctx.dpiSettleTimers.push(timer);
  }

  /**
   * 螢幕熱插拔、主螢幕切換或 DPI／解析度變更時，重新對齊左右 Rail 所在螢幕、
   * `railY`、`railMinWidth` 收合偏移、Space 外框圓角與縮成小圖示之 Float View 座標。
   */
  handleDisplayMetricsChanged(): void {
    if (!this.isOpen()) return;
    for (const ctx of this.getOpenRailContexts()) {
      this.scheduleRailDpiSettle(ctx);
    }

    this.floats = this.floats.filter((f) => !f.win.closed);
    for (const f of this.floats) {
      this.host.applySpaceTheme?.(f.win, this.activeLayout);
      if (f.collapseMode === "icon") {
        this.setFloatCollapseMode(f, "icon", { isToggle: false, skipSave: true });
      }
    }
  }

  private refreshRailStates(ctx: RailSideContext): void {
    const railState = this.getRailState(ctx.side);
    for (const item of ctx.items) {
      ctx.buttons.get(item.viewType)?.classList.toggle("is-active", ctx.panelOpen && ctx.activePanel === item.viewType);
    }
    const autoBtn = ctx.buttons.get("autohide");
    if (autoBtn) {
      autoBtn.classList.toggle("is-active", railState.autoHide);
      autoBtn.setAttribute("title", railState.autoHide ? t("sticky.autoHideOnHint") : t("sticky.autoHideOffHint"));
    }
    const hideBtn = ctx.buttons.get("hidefloats");
    if (hideBtn) {
      hideBtn.classList.toggle("is-active", this.floatsHidden);
      setIcon(hideBtn, this.floatsHidden ? "eye-off" : "eye");
      hideBtn.setAttribute("title", this.floatsHidden ? t("sticky.showFloatsHint") : t("sticky.hideFloatsHint"));
    }
  }

  private getActiveFloat(): FloatRecord | null {
    this.floats = this.floats.filter((f) => !f.win.closed);
    if (this.activeFloatId !== null) {
      const found = this.floats.find((f) => f.id === this.activeFloatId);
      if (found) return found;
    }
    return this.floats.length > 0 ? this.floats[this.floats.length - 1] : null;
  }

  private async routeOpenFile(
    file: TFile,
    linkOpts?: { linktext: string; sourcePath: string; openViewState?: unknown },
    originWin?: Window | null,
  ): Promise<void> {
    this.floats = this.floats.filter((f) => !f.win.closed);
    if (this.floatsHidden) {
      this.floatsHidden = false;
      for (const f of this.floats) f.bw?.show();
      for (const ctx of this.getOpenRailContexts()) this.refreshRailStates(ctx);
    }

    const active = this.getActiveFloat();
    const decision = decideStickyRoute(file.path, active ? active.id : null, this.collectCandidateTabs());

    const invokeLeafOpenLink = async (leaf: WorkspaceLeaf): Promise<void> => {
      if (!linkOpts) {
        await leaf.openFile(file);
        return;
      }
      // INTERNAL API: WorkspaceLeaf.openLinkText - preserves heading/block subpath navigation when routing openLinkText calls.
      const leafWithOpenLink = leaf as unknown as {
        openLinkText?: (linktext: string, sourcePath: string, openViewState?: unknown) => Promise<void>;
      };
      if (typeof leafWithOpenLink.openLinkText === "function") {
        await leafWithOpenLink.openLinkText(linkOpts.linktext, linkOpts.sourcePath, linkOpts.openViewState);
      } else {
        await leaf.openFile(file);
      }
    };

    if (decision.kind === "raise-existing") {
      const rec = this.floats.find((f) => f.id === decision.windowId);
      const leaf = this.findLeafByIdInFloats(decision.leafId);
      if (rec && leaf) {
        this.focusExistingFloatLeaf(rec, leaf);
        if (linkOpts && (linkOpts.linktext.includes("#") || linkOpts.linktext.includes("^"))) {
          await invokeLeafOpenLink(leaf);
        }
        return;
      }
    }

    const openTarget = invokeLeafOpenLink;

    if (decision.kind === "reuse-active-tab") {
      const rec = this.floats.find((f) => f.id === decision.windowId);
      const leaf = this.findLeafByIdInFloats(decision.leafId);
      if (rec && leaf) {
        this.wakeFloatRecord(rec);
        this.activeFloatId = rec.id;
        await openTarget(leaf);
        this.app.workspace.setActiveLeaf(leaf, { focus: true });
        this.updateFloatMetadata(rec);
        this.syncStickyActiveFileToTracker(true);
        rec.bw?.show();
        rec.bw?.moveTop();
        rec.bw?.focus();
        this.scheduleSave();
        return;
      }
    }

    if (decision.kind === "new-tab-in-window") {
      const rec = this.floats.find((f) => f.id === decision.windowId);
      const refLeaf = this.findLeafByIdInFloats(decision.referenceLeafId);
      const ws = this.app.workspace as unknown as {
        createLeafInParent?(parent: unknown, index: number): WorkspaceLeaf;
      };
      const parent = (refLeaf as unknown as { parent?: unknown } | null)?.parent;
      // INTERNAL API: Workspace.createLeafInParent - creates new tab in Float View when active tab is pinned.
      if (rec && parent && typeof ws.createLeafInParent === "function") {
        this.wakeFloatRecord(rec);
        this.activeFloatId = rec.id;
        this.internalLeafCreationDepth += 1;
        let newTab: WorkspaceLeaf;
        try {
          newTab = ws.createLeafInParent(parent, 999);
        } finally {
          this.internalLeafCreationDepth = Math.max(0, this.internalLeafCreationDepth - 1);
        }
        await openTarget(newTab);
        this.app.workspace.setActiveLeaf(newTab, { focus: true });
        this.updateFloatMetadata(rec);
        this.syncStickyActiveFileToTracker(true);
        rec.bw?.show();
        rec.bw?.moveTop();
        rec.bw?.focus();
        this.scheduleSave();
        return;
      }
    }

    const targetBounds = this.resolveNewFloatBounds(originWin);
    const opened = await openBlankPopout(
      this.app,
      {
        x: targetBounds.x,
        y: targetBounds.y,
        width: targetBounds.width,
        height: targetBounds.height,
        size: { width: targetBounds.width, height: targetBounds.height },
      },
      () => {
        this.pendingStickyOpenTokens += 1;
      },
    );
    if (!opened) {
      this.pendingStickyOpenTokens = Math.max(0, this.pendingStickyOpenTokens - 1);
      return;
    }
    this.stickyWindows.add(opened.win);
    const rec = this.attachFloatChrome(opened.win);
    if (rec.bw) {
      rec.bw.setBounds(targetBounds);
    }
    this.activeFloatId = rec.id;
    await openTarget(opened.leaf);
    await (opened.leaf as unknown as { loadIfDeferred?: () => Promise<void> }).loadIfDeferred?.();
    this.app.workspace.setActiveLeaf(opened.leaf, { focus: true });
    this.updateFloatMetadata(rec);
    this.syncStickyActiveFileToTracker(true);
    this.scheduleSave();
  }

  private isNativeWindowFrame(): boolean {
    // INTERNAL API: Vault.getConfig - checks Obsidian windowFrameStyle to disable mini-icon mode under native frames.
    const frameStyle = (this.app.vault as unknown as { getConfig?(k: string): unknown }).getConfig?.("windowFrameStyle");
    return frameStyle === "native";
  }

  private refreshFloatNoteTint(record: FloatRecord): void {
    if (record.win.closed) return;
    const body = record.win.document.body;
    const activeFile = this.getActiveFileInFloat(record);
    const fm = activeFile ? (this.app.metadataCache.getFileCache(activeFile)?.frontmatter as Record<string, unknown> | undefined) : undefined;
    const color = resolveStickyNoteColor(fm, this.activeLayout?.color);
    if (color) {
      body.style.setProperty("--sticky-note-bg-color", color);
      body.classList.add(STICKY_NOTE_TINT_CLASS);
    } else {
      body.style.removeProperty("--sticky-note-bg-color");
      body.classList.remove(STICKY_NOTE_TINT_CLASS);
    }
  }

  private updateFloatMetadata(record: FloatRecord): void {
    const activeLeaf = this.getActiveLeafInFloat(record);
    const viewState = activeLeaf?.getViewState();
    const fileName = (viewState?.state as { file?: string } | undefined)?.file;
    const displayText = activeLeaf?.view?.getDisplayText?.();
    const title = fileName
      ? (fileName.split("/").pop() ?? fileName)
      : (displayText || viewState?.type || "Sticky Note");
    record.iconBadgeEl?.setAttribute("title", `${title} — ${t("sticky.restoreFloatHint")}`);
    this.refreshFloatNoteTint(record);
  }

  private async setFrontmatterStickyColor(file: TFile, value: string | null): Promise<void> {
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      if (value === null) {
        delete fm["sticky-color"];
        delete fm.stickyColor;
      } else {
        fm["sticky-color"] = value;
      }
    });
  }

  private setFloatCollapseMode(
    record: FloatRecord,
    requested: "none" | "shade" | "icon",
    opts?: { isToggle?: boolean; iconPos?: { x: number; y: number }; skipSave?: boolean },
  ): void {
    const isToggle = opts?.isToggle !== false;
    let targetMode: "none" | "shade" | "icon" = requested;
    if (targetMode === "icon" && this.isNativeWindowFrame()) {
      if (isToggle) return;
      targetMode = "shade";
    }
    const nextMode: "none" | "shade" | "icon" = isToggle && targetMode === record.collapseMode ? "none" : targetMode;
    const doc = record.win.document;

    if (record.collapseMode === "none" && nextMode !== "none" && record.bw && !record.expandedBounds) {
      record.expandedBounds = cloneRect(record.bw.getBounds());
    }

    if (nextMode === "none") {
      doc.body.classList.remove(STICKY_SHADE_CLASS, STICKY_ICON_CLASS);
      record.bw?.setResizable?.(true);
      record.bw?.setMinimumSize(200, 150);
      if (record.expandedBounds && record.bw) {
        record.bw.setBounds(record.expandedBounds);
      }
      record.expandedBounds = null;
    } else if (nextMode === "shade") {
      // 必須在加入 STICKY_SHADE_CLASS 前量測原生 tab header 高度，避免樣式變更影響量測。
      const headerEl = doc.querySelector(".workspace-tab-header-container");
      const measured = Math.round(headerEl?.getBoundingClientRect().height || readRibbonWidth(doc));
      const headerH = Math.max(40, measured + 2);
      doc.body.classList.remove(STICKY_ICON_CLASS);
      doc.body.classList.add(STICKY_SHADE_CLASS);
      record.bw?.setResizable?.(true);
      record.bw?.setMinimumSize(180, headerH);
      const base = record.expandedBounds ?? (record.bw ? cloneRect(record.bw.getBounds()) : null);
      if (base && record.bw) {
        record.bw.setBounds({ x: base.x, y: base.y, width: base.width, height: headerH });
      }
    } else {
      doc.body.classList.remove(STICKY_SHADE_CLASS);
      doc.body.classList.add(STICKY_ICON_CLASS);
      const size = readRibbonWidth(doc);
      const base = record.expandedBounds ?? (record.bw ? cloneRect(record.bw.getBounds()) : { x: 0, y: 0, width: size, height: size });
      const desired = opts?.iconPos ?? { x: base.x, y: base.y };
      const { workArea } = getDisplayForRect({ x: desired.x, y: desired.y, width: base.width, height: base.height });
      const existingIcons = this.floats
        .flatMap((f) => (f !== record && f.collapseMode === "icon" && !f.win.closed && f.bw ? [cloneRect(f.bw.getBounds())] : []));
      const pos = computeNonOverlappingIconPos(desired, size, existingIcons, workArea);
      record.bw?.setMinimumSize(size, size);
      record.bw?.setResizable?.(false);
      record.bw?.setBounds({ x: pos.x, y: pos.y, width: size, height: size });
    }

    record.collapseMode = nextMode;
    if (!opts?.skipSave) {
      this.scheduleSave();
    }
  }

  private applySavedFloatCollapse(record: FloatRecord, saved: StickyFloatLayoutEntry): void {
    const mode = saved.collapseMode ?? "none";
    if (mode === "none") return;
    record.expandedBounds = cloneRect(saved.bounds);
    this.setFloatCollapseMode(record, mode, {
      isToggle: false,
      iconPos: saved.iconPos,
      skipSave: true,
    });
  }

  private applyFloatChromeState(record: FloatRecord): void {
    const doc = record.win.document;
    doc.body.classList.toggle(STICKY_SIMPLIFY_CLASS, record.simplify);
    record.topBtn?.classList.toggle("is-active", record.onTop);
    this.updateFloatMetadata(record);
    record.bw?.setOpacity?.(record.opacity);
    record.bw?.setSkipTaskbar?.(record.skipTaskbar);
  }

  private applySavedFloatChrome(record: FloatRecord, saved: StickyFloatLayoutEntry): void {
    record.onTop = saved.onTop;
    record.simplify = saved.simplify ?? true;
    record.opacity = typeof saved.opacity === "number" ? saved.opacity : 1;
    record.skipTaskbar = Boolean(saved.skipTaskbar);
    this.applyFloatChromeState(record);
  }

  private installActiveTabHeaderShadeToggle(record: FloatRecord, tabHeader: Element): void {
    let pressedActiveHeader: Element | null = null;
    let startX = 0;
    let startY = 0;

    tabHeader.addEventListener("pointerdown", (rawEv) => {
      const ev = rawEv as PointerEvent;
      if (ev.button !== 0) {
        pressedActiveHeader = null;
        return;
      }
      const target = ev.target as HTMLElement | null;
      if (!target) {
        pressedActiveHeader = null;
        return;
      }
      if (target.closest(`.${STICKY_TAB_CONTROLS_CLASS}, .workspace-tab-header-inner-close-button, button`)) {
        pressedActiveHeader = null;
        return;
      }
      const tabEl = target.closest(".workspace-tab-header");
      if (tabEl && tabEl.classList.contains("is-active")) {
        pressedActiveHeader = tabEl;
        startX = ev.clientX;
        startY = ev.clientY;
      } else {
        pressedActiveHeader = null;
      }
    }, true);

    tabHeader.addEventListener("click", (rawEv) => {
      const ev = rawEv as MouseEvent;
      if (!pressedActiveHeader) return;
      const target = ev.target as HTMLElement | null;
      const tabEl = target?.closest(".workspace-tab-header") ?? null;
      const dx = Math.abs(ev.clientX - startX);
      const dy = Math.abs(ev.clientY - startY);
      const matched = tabEl === pressedActiveHeader && dx <= 4 && dy <= 4;
      pressedActiveHeader = null;
      if (matched) {
        this.setFloatCollapseMode(record, "shade");
      }
    });

    // Stacked Tabs 模式：titlebar 上沒有 tab header，改於空白 spacer 支援
    // 單擊收合／展開、雙擊最大化／還原、拖曳移動視窗（含邊緣吸附）。
    const spacer = tabHeader.querySelector<HTMLElement>(".workspace-tab-header-spacer");
    if (spacer) {
      let dragging = false;
      let moved = false;
      let dragStartCursorX = 0;
      let dragStartCursorY = 0;
      let dragStartBounds: StickyRect | null = null;
      let singleClickTimer: number | null = null;
      let lastTapTime = 0;

      const isStacked = () => Boolean(spacer.closest(".workspace-tabs.mod-stacked"));
      const getPt = (ev: PointerEvent) => getCursorScreenPoint() ?? { x: ev.screenX, y: ev.screenY };

      spacer.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0 || !isStacked() || !record.bw) return;
        dragging = true;
        moved = false;
        const pt = getPt(ev);
        dragStartCursorX = pt.x;
        dragStartCursorY = pt.y;
        dragStartBounds = cloneRect(record.bw.getBounds());
        spacer.setPointerCapture(ev.pointerId);
        ev.preventDefault();
      });

      spacer.addEventListener("pointermove", (ev) => {
        if (!dragging || !dragStartBounds || !record.bw) return;
        const pt = getPt(ev);
        const dx = pt.x - dragStartCursorX;
        const dy = pt.y - dragStartCursorY;
        if (!moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
          moved = true;
          if (singleClickTimer !== null) {
            window.clearTimeout(singleClickTimer);
            singleClickTimer = null;
          }
          if (record.bw.isMaximized?.()) {
            record.bw.unmaximize?.();
          }
        }
        if (moved) {
          record.bw.setBounds({
            x: Math.round(dragStartBounds.x + dx),
            y: Math.round(dragStartBounds.y + dy),
            width: dragStartBounds.width,
            height: dragStartBounds.height,
          });
        }
      });

      const finishSpacerPointer = () => {
        if (!dragging) return;
        dragging = false;
        dragStartBounds = null;
        if (moved) {
          moved = false;
          if (record.bw && !record.win.closed) {
            const current = cloneRect(record.bw.getBounds());
            const { workArea } = getDisplayForRect(current);
            const snap = computeEdgeSnap(current, workArea, readEdgeSnapThreshold());
            if (snap.snapped && !isWithinBoundsTolerance(current, snap.rect, 1)) {
              record.bw.setBounds(snap.rect);
            }
          }
          this.scheduleSave();
          return;
        }
        const now = Date.now();
        if (now - lastTapTime <= 260) {
          lastTapTime = 0;
          if (singleClickTimer !== null) {
            window.clearTimeout(singleClickTimer);
            singleClickTimer = null;
          }
          if (record.bw) {
            if (record.bw.isMaximized?.()) record.bw.unmaximize?.();
            else record.bw.maximize?.();
          }
        } else {
          lastTapTime = now;
          if (singleClickTimer !== null) window.clearTimeout(singleClickTimer);
          singleClickTimer = window.setTimeout(() => {
            singleClickTimer = null;
            this.setFloatCollapseMode(record, "shade");
          }, 260);
        }
      };

      spacer.addEventListener("pointerup", finishSpacerPointer);
      spacer.addEventListener("pointercancel", () => {
        dragging = false;
        moved = false;
        dragStartBounds = null;
      });
    }
  }

  private attachFloatChrome(win: Window): FloatRecord {
    this.host.onStickyWindowClaimed?.(win);
    const bw = getBrowserWindow(win);
    const id = this.nextFloatId++;
    const doc = win.document;
    doc.body.classList.add(STICKY_FLOAT_CLASS);
    this.host.applySpaceTheme?.(win, this.activeLayout);

    const record: FloatRecord = {
      id,
      floatingId: this.host.getWindowId(win),
      win,
      bw,
      onTop: false,
      simplify: true,
      opacity: 1,
      skipTaskbar: false,
      collapseMode: "none",
      expandedBounds: null,
      topBtn: null,
      iconBadgeEl: null,
    };

    const toggleOnTop = () => {
      record.onTop = applyAlwaysOnTop(record.bw, !record.onTop, "floating");
      this.applyFloatChromeState(record);
      this.scheduleSave();
    };

    const openChromeMenu = (ev: MouseEvent) => {
      const menu = new Menu();
      if (record.collapseMode === "shade" || win.innerWidth < 260 || win.innerHeight < 260) {
        menu.setUseNativeMenu?.(true);
      }
      const isNativeFrame = this.isNativeWindowFrame();

      menu.addItem((item) => {
        item
          .setTitle(t("sticky.collapseToTitlebarLabel"))
          .setIcon("chevron-up")
          .setChecked(record.collapseMode === "shade")
          .onClick(() => {
            this.setFloatCollapseMode(record, "shade");
          });
      });

      menu.addItem((item) => {
        item
          .setTitle(isNativeFrame ? t("sticky.minimizeToIconNativeUnsupported") : t("sticky.minimizeToIconLabel"))
          .setIcon("minimize-2")
          .setChecked(!isNativeFrame && record.collapseMode === "icon")
          .setDisabled(isNativeFrame)
          .onClick(() => {
            this.setFloatCollapseMode(record, "icon");
          });
      });

      menu.addSeparator();

      menu.addItem((item) => {
        item
          .setTitle(t("sticky.simplifyContentLabel"))
          .setIcon("panel-top-close")
          .setChecked(record.simplify)
          .onClick(() => {
            record.simplify = !record.simplify;
            this.applyFloatChromeState(record);
            this.scheduleSave();
          });
      });

      menu.addItem((item) => {
        item
          .setTitle(t("sticky.skipTaskbarLabel"))
          .setIcon("eye-off")
          .setChecked(record.skipTaskbar)
          .onClick(() => {
            record.skipTaskbar = !record.skipTaskbar;
            this.applyFloatChromeState(record);
            this.scheduleSave();
          });
      });

      menu.addSeparator();
      for (const pct of [100, 90, 80, 70, 60]) {
        const val = pct / 100;
        menu.addItem((item) => {
          item
            .setTitle(`${t("sticky.opacityLabel")} ${pct}%`)
            .setChecked(Math.abs(record.opacity - val) < 0.02)
            .onClick(() => {
              record.opacity = val;
              this.applyFloatChromeState(record);
              this.scheduleSave();
            });
        });
      }

      const activeFile = this.getActiveFileInFloat(record);
      if (activeFile) {
        const fm = this.app.metadataCache.getFileCache(activeFile)?.frontmatter as Record<string, unknown> | undefined;
        const currentFmColor = typeof fm?.["sticky-color"] === "string"
          ? fm["sticky-color"].trim().toLowerCase()
          : typeof fm?.stickyColor === "string"
            ? fm.stickyColor.trim().toLowerCase()
            : "";

        menu.addSeparator();
        menu.addItem((item) => {
          item
            .setTitle(`${t("sticky.noteColorLabel")}: ${t("sticky.noteColorFollowSpace")}`)
            .setIcon("palette")
            .setChecked(!currentFmColor)
            .onClick(() => {
              void this.setFrontmatterStickyColor(activeFile, null).then(() => this.refreshFloatNoteTint(record));
            });
        });
        menu.addItem((item) => {
          item
            .setTitle(`${t("sticky.noteColorLabel")}: ${t("sticky.noteColorNone")}`)
            .setIcon("ban")
            .setChecked(currentFmColor === "none")
            .onClick(() => {
              void this.setFrontmatterStickyColor(activeFile, "none").then(() => this.refreshFloatNoteTint(record));
            });
        });
        for (const presetName of ["yellow", "pink", "blue", "green", "purple"]) {
          const hex = STICKY_NOTE_COLOR_PRESETS[presetName];
          menu.addItem((item) => {
            item
              .setTitle(`${t("sticky.noteColorLabel")}: ${presetName}`)
              .setIcon("circle")
              .setChecked(currentFmColor === presetName || currentFmColor === hex.toLowerCase())
              .onClick(() => {
                void this.setFrontmatterStickyColor(activeFile, presetName).then(() => this.refreshFloatNoteTint(record));
              });
          });
        }
      }

      menu.showAtMouseEvent(ev);
    };

    const tabHeader = doc.querySelector<HTMLElement>(".workspace-tab-header-container");
    if (tabHeader) {
      if (!tabHeader.querySelector(`.${STICKY_TAB_CONTROLS_CLASS}`)) {
        const controls = tabHeader.createDiv(STICKY_TAB_CONTROLS_CLASS);
        createStickyIconButton(controls, "sliders-horizontal", t("sticky.chromeSettingsHint"), openChromeMenu);
        const topBtn = createStickyIconButton(controls, "arrow-up-to-line", t("sticky.alwaysOnTopHint"), toggleOnTop);
        createStickyIconButton(controls, "x", t("sticky.closeFloatHint"), () => win.close());
        record.topBtn = topBtn;
      }
      this.installActiveTabHeaderShadeToggle(record, tabHeader);
    }

    // Mini square icon badge shown when minimized to icon
    const badge = doc.body.createDiv(STICKY_ICON_BADGE_CLASS);
    setIcon(badge, "sticky-note");
    let iconDragging = false;
    let iconMoved = false;
    let iconStartX = 0;
    let iconStartY = 0;
    let iconWinX = 0;
    let iconWinY = 0;
    badge.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || !record.bw) return;
      iconDragging = true;
      iconMoved = false;
      const pt = getCursorScreenPoint() ?? { x: ev.screenX, y: ev.screenY };
      const b = cloneRect(record.bw.getBounds());
      iconStartX = pt.x;
      iconStartY = pt.y;
      iconWinX = b.x;
      iconWinY = b.y;
      badge.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    badge.addEventListener("pointermove", (ev) => {
      if (!iconDragging || !record.bw) return;
      const pt = getCursorScreenPoint() ?? { x: ev.screenX, y: ev.screenY };
      const dx = pt.x - iconStartX;
      const dy = pt.y - iconStartY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) iconMoved = true;
      if (iconMoved) {
        const size = readRibbonWidth(doc);
        record.bw.setBounds({ x: Math.round(iconWinX + dx), y: Math.round(iconWinY + dy), width: size, height: size });
      }
    });
    const onBadgeUp = () => {
      if (!iconDragging) return;
      iconDragging = false;
      if (iconMoved) {
        this.scheduleSave();
      } else {
        this.setFloatCollapseMode(record, "none");
      }
    };
    badge.addEventListener("pointerup", onBadgeUp);
    badge.addEventListener("pointercancel", onBadgeUp);
    record.iconBadgeEl = badge;

    this.floats.push(record);
    this.applyFloatChromeState(record);
    this.refreshFloatNoteTint(record);
    this.activeFloatId = id;

    win.addEventListener("focus", () => {
      this.activeFloatId = id;
      this.syncStickyActiveFileToTracker(false);
    });
    const markFloatTabDrag = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest?.(".workspace-tab-header")) {
        this.lastFloatTabDragAt = Date.now();
      }
    };
    doc.addEventListener("dragstart", markFloatTabDrag, true);
    doc.addEventListener("pointerdown", markFloatTabDrag, true);
    let snapTimer: number | null = null;
    bw?.on?.("moved", () => {
      if (record.collapseMode === "icon") {
        this.scheduleSave();
        return;
      }
      if (snapTimer !== null) window.clearTimeout(snapTimer);
      snapTimer = window.setTimeout(() => {
        snapTimer = null;
        if (record.win.closed || !record.bw) return;
        const current = cloneRect(record.bw.getBounds());
        const { workArea } = getDisplayForRect(current);
        const snap = computeEdgeSnap(current, workArea, readEdgeSnapThreshold());
        if (snap.snapped && !isWithinBoundsTolerance(current, snap.rect, 1)) {
          record.bw.setBounds(snap.rect);
        }
        this.scheduleSave();
      }, 160);
    });
    bw?.on?.("resized", () => this.scheduleSave());
    win.addEventListener("beforeunload", () => {
      if (snapTimer !== null) {
        window.clearTimeout(snapTimer);
        snapTimer = null;
      }
      if (this.isAppQuitting) return;
      this.floats = this.floats.filter((f) => f.id !== id);
      if (this.activeFloatId === id) {
        this.activeFloatId = this.floats.length > 0 ? this.floats[this.floats.length - 1].id : null;
      }
      this.syncStickyActiveFileToTracker(true);
      this.scheduleSave();
    });
    return record;
  }

  private async createStickyNote(originWin?: Window | null): Promise<void> {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const file = await this.app.vault.create(`Sticky Note ${stamp}.md`, `# Sticky Note\n\n`);
    await this.routeOpenFile(file, undefined, originWin);
  }

  private toggleHideFloats(): void {
    this.floats = this.floats.filter((f) => !f.win.closed);
    this.floatsHidden = !this.floatsHidden;
    for (const f of this.floats) {
      if (this.floatsHidden) f.bw?.hide();
      else f.bw?.show();
    }
    for (const ctx of this.getOpenRailContexts()) {
      this.refreshRailStates(ctx);
    }
  }

  private scheduleSave(): void {
    if (this.isAppQuitting) return;
    if (!this.activeLayout?.autoSave) return;
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.persistNow(true);
    }, 300);
  }

  private collectFloatTabPaths(win: Window): string[] {
    const paths: string[] = [];
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (getLeafWindow(leaf) !== win) return;
      const filePath = (leaf.getViewState()?.state as { file?: string } | undefined)?.file;
      if (filePath && !paths.includes(filePath)) paths.push(filePath);
    });
    return paths;
  }

  private snapshotLiveFloats(): StickyFloatLayoutEntry[] {
    const liveFloats: StickyFloatLayoutEntry[] = [];
    for (const f of this.floats) {
      if (f.win.closed || !f.bw) continue;
      const floatingId = this.host.getWindowId(f.win) ?? f.floatingId ?? `sticky-float-${f.id}`;
      const activeLeaf = this.getActiveLeafInFloat(f);
      const filePath = (activeLeaf?.getViewState()?.state as { file?: string } | undefined)?.file;
      const filePaths = this.collectFloatTabPaths(f.win);
      const liveBounds = cloneRect(f.bw.getBounds());
      liveFloats.push({
        id: floatingId,
        bounds: f.expandedBounds ? cloneRect(f.expandedBounds) : liveBounds,
        onTop: f.onTop,
        simplify: f.simplify,
        opacity: f.opacity,
        skipTaskbar: f.skipTaskbar,
        collapseMode: f.collapseMode,
        ...(f.collapseMode === "icon" ? { iconPos: { x: liveBounds.x, y: liveBounds.y } } : {}),
        filePath,
        filePaths: filePaths.length > 0 ? filePaths : undefined,
      });
    }
    return liveFloats;
  }

  private snapshotSidePanelSplits(ctx: RailSideContext): StickyPanelSplitGroup[] | undefined {
    const win = ctx.win;
    if (!win || win.closed) return undefined;

    const groupMap = new Map<unknown, { containerEl?: HTMLElement; leaves: WorkspaceLeaf[] }>();
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (getLeafWindow(leaf) !== win) return;
      const parent = (leaf as unknown as { parent?: { containerEl?: HTMLElement } }).parent;
      const key = parent ?? leaf;
      let entry = groupMap.get(key);
      if (!entry) {
        entry = { containerEl: parent?.containerEl, leaves: [] };
        groupMap.set(key, entry);
      }
      entry.leaves.push(leaf);
    });

    if (groupMap.size === 0) return undefined;

    const orderedGroups = Array.from(groupMap.values()).sort((a, b) => {
      const topA = a.containerEl?.getBoundingClientRect?.().top ?? 0;
      const topB = b.containerEl?.getBoundingClientRect?.().top ?? 0;
      if (topA !== topB) return topA - topB;
      if (a.containerEl && b.containerEl && typeof a.containerEl.compareDocumentPosition === "function") {
        const pos = a.containerEl.compareDocumentPosition(b.containerEl);
        if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
        if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      }
      return 0;
    });

    const result: StickyPanelSplitGroup[] = [];
    for (const grp of orderedGroups) {
      const leaves: StickyPanelSplitLeaf[] = [];
      let activeIndex = 0;
      grp.leaves.forEach((leaf) => {
        const vs = leaf.getViewState();
        if (!vs?.type) return;
        const headerEl = (leaf as unknown as { tabHeaderEl?: HTMLElement }).tabHeaderEl;
        if (headerEl?.classList.contains("is-active")) {
          activeIndex = leaves.length;
        }
        const stateObj = vs.state && typeof vs.state === "object" && !Array.isArray(vs.state)
          ? { ...vs.state }
          : undefined;
        leaves.push({
          type: vs.type,
          ...(stateObj && Object.keys(stateObj).length > 0 ? { state: stateObj } : {}),
        });
      });
      if (leaves.length > 0) {
        result.push({ leaves, activeIndex });
      }
    }
    return result.length > 0 ? result : undefined;
  }

  private syncRailStatesBeforePersist(): void {
    for (const side of RAIL_SIDES) {
      const ctx = this.rails[side];
      if (!ctx.win || ctx.win.closed) continue;
      const rs = this.getRailState(side);
      rs.panelPinned = ctx.panelPinned;
      rs.panelOpen = ctx.panelOpen;
      rs.activePanel = ctx.activePanel;
      const splits = this.snapshotSidePanelSplits(ctx);
      if (splits) {
        rs.panelSplits = splits;
      }
    }
  }

  private async persistNow(activeFlag = this.state.active, forceActiveFlagOnlyWhenManual = false): Promise<void> {
    if (!this.activeLayout) return;
    this.state.active = activeFlag;
    this.syncRailStatesBeforePersist();
    if (this.activeLayout.autoSave || !forceActiveFlagOnlyWhenManual) {
      this.state.floats = this.snapshotLiveFloats();
      await this.store.saveSpace(this.activeLayout, this.state);
    } else {
      const persisted = sanitizeStickyLayoutData(this.activeLayout.sticky);
      persisted.active = activeFlag;
      // floatingId 屬於系統運行期視窗識別，無論 autoSave 開關皆須保存，避免重啟時原生 restore 無法回收 Rail。
      persisted.rail.floatingId = this.state.rail.floatingId;
      if (this.state.rightRail?.floatingId) {
        persisted.rightRail = persisted.rightRail ?? createDefaultStickyRailSideState();
        persisted.rightRail.floatingId = this.state.rightRail.floatingId;
      }
      await this.store.saveSpace(this.activeLayout, persisted);
    }
  }
}
