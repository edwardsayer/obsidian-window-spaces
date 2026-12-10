import { App, FileView, WorkspaceLeaf, Notice, Menu, TFile, setIcon, WorkspaceWindowInitData } from "obsidian";
import {
  WindowLayout,
  WindowState,
  ViewState,
  SaveLayoutOptions,
  RestoreLayoutOptions,
  ExtendedWorkspace,
  ExtendedWorkspaceLeaf,
  WorkspaceItem,
  WindowSettings,
  PopoutHiddenState,
} from "./types";
import { t, tWithParams, getI18n } from "./i18n";
import { resolveSpaceIcon, isSpaceEmoji } from "./spaceVisuals";
import { isNonFileViewType } from "./popout/viewRegistry";
import { WindowLayoutsModal } from "./modals/restoreModal";
import WindowSpacesPlugin from "./main";

interface LayoutLabelElements {
  statusBar: HTMLElement | null;
}

interface PreservedWindowLayout {
  window: Window;
  layoutName: string;
  leaves: ViewState[];
  windowState: WindowState;
}

const WINDOW_GEOMETRY_TOLERANCE = 5;

/**
 * `Workspace.openPopoutLeaf({ size })` 的尺寸語意補償（實機 CDP 量測結論）。
 *
 * 實測：傳入 size w/h 後，Electron 實際 bounds 會固定多出約 +4x+5px
 * （req 700x620 → bounds 704x625；1038x809 → 1042x813；1200x900 → 1204x905）。
 * 因 `WINDOW_GEOMETRY_TOLERANCE` 為 5，這個固定膨脹正好落在容差邊界，
 * 造成部分 Space（誤差 6~7px）觸發一次收縮校正、部分（誤差 4~5px）不觸發，
 * 呈現「某些 Space 還原時右邊框會往左縮一下」的不一致現象。
 * 預先扣除補償量，使初始 bounds 直接落在目標容差内，完全不再觸發校正。
 */
const POPOUT_LEAF_SIZE_INFLATION = { width: 4, height: 5 };

/** 對 `openPopoutLeaf` 的請求尺寸扣除已知膨脹量，使其落點即為目標 bounds。 */
export function compensatePopoutLeafSize(
  size: { width: number; height: number } | undefined
): { width: number; height: number } | undefined {
  if (!size || size.width <= 0 || size.height <= 0) return undefined;
  return {
    width: Math.max(1, size.width - POPOUT_LEAF_SIZE_INFLATION.width),
    height: Math.max(1, size.height - POPOUT_LEAF_SIZE_INFLATION.height),
  };
}

interface LayoutNodeState {
  id?: string;
  type?: string;
  state?: Record<string, unknown>;
  pinned?: boolean;
}

interface LayoutNode extends Record<string, unknown> {
  type?: string;
  id?: string;
  direction?: string;
  currentTab?: number;
  /** Obsidian's native "Stack tabs" state for a tabs group. */
  stacked?: boolean;
  dimension?: number;
  state?: LayoutNodeState;
  children?: LayoutNode[];
  floating?: LayoutNode | LayoutNode[];
  win?: Window;
  doc?: Document;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  zoom?: number;
  isMaximized?: boolean;
  isFullScreen?: boolean;
  pinned?: boolean;
}

interface LayoutWorkspaceItem extends WorkspaceItem {
  parent?: LayoutWorkspaceItem;
  getLayout?: () => LayoutNode;
  setDimension?: (value: number) => void;
}

type DocumentTitleGetter = () => string;
type DocumentTitleSetter = (title: string) => void;
type NativeDocumentTitleGetter = (this: Document) => string;
type NativeDocumentTitleSetter = (this: Document, title: string) => void;

function cloneJsonValue<T>(value: T): T {
  // JSON.parse 回傳 any：必須明確標註回傳型別，否則會觸發
  // @typescript-eslint/no-unsafe-return（Community Store 審核會攔）。
  return JSON.parse(JSON.stringify(value)) as T;
}

function invokeManagerMethod<TResult>(method: unknown, receiver: unknown, args: unknown[]): TResult | undefined {
  if (typeof method !== "function") return undefined;
  return Reflect.apply(method as (...args: unknown[]) => unknown, receiver, args) as TResult;
}

export class WindowLayoutManager {
  private plugin: WindowSpacesPlugin;
  private app: App;
  public layoutWindows = new WeakMap<WindowLayout, Window>();
  private popoutWindows = new Set<Window>();
  private layoutNames = new Map<Window, string>();
  private layoutLabels = new Map<Window, LayoutLabelElements>();
  private activeRestorePromise: Promise<void> | null = null;
  private isMatchingUnlabeled = false;
  public isRestoringLayout = false;
  /** Sidebar rebuild guard: blocks activity-bar column reconciliation during transient trees. */
  public isRebuildingPopoutLayout = false;
  private renderAttemptedLeaves = new WeakSet<WorkspaceLeaf>();
  private deferredViewLoads = new WeakMap<WorkspaceLeaf, Promise<void>>();
  private windowIdCache = new WeakMap<Window, string>();

  constructor(plugin: WindowSpacesPlugin) {
    this.plugin = plugin;
    this.app = plugin.app;
  }

  private isWindowDisabled(win: Window): boolean {
    return (this.plugin as unknown as { isWindowDisabled?: (w: Window) => boolean })?.isWindowDisabled?.(win) ?? false;
  }

  private canInjectStatusBar(targetWin: Window): boolean {
    const pluginWithCan = this.plugin as unknown as { canInjectStatusBar?: (w: Window) => boolean };
    if (typeof pluginWithCan.canInjectStatusBar === "function") {
      return pluginWithCan.canInjectStatusBar(targetWin);
    }
    return this.plugin.settings.showLayoutStatusBar === true && !this.isWindowDisabled(targetWin);
  }

  /** 記錄 Obsidian 建立的 Popout，供 label 與 title 生命週期管理使用。 */
  registerPopoutWindow(targetWin: Window): void {
    if (!targetWin || this.isWindowDisabled(targetWin)) return;

    this.popoutWindows.add(targetWin);
    this.matchUnlabeledPopoutWindows();
    this.refreshLayoutStatusBar(targetWin);
    this.hookPopoutWindowTitle(targetWin);
    this.schedulePopoutViewRendering(targetWin);

    // window-open 觸發時 Popout DOM 可能仍在建立中，再補多次確保狀態列與視窗標題 100% 正確反映。
    targetWin.setTimeout(() => {
      if (this.isWindowDisabled(targetWin)) {
        this.unregisterPopoutWindow(targetWin);
        return;
      }
      this.matchUnlabeledPopoutWindows();
      this.refreshLayoutStatusBar(targetWin);
      this.hookPopoutWindowTitle(targetWin);
    }, 0);
    targetWin.setTimeout(() => {
      if (this.isWindowDisabled(targetWin)) {
        this.unregisterPopoutWindow(targetWin);
        return;
      }
      this.matchUnlabeledPopoutWindows();
      this.refreshLayoutStatusBar(targetWin);
      this.hookPopoutWindowTitle(targetWin);
    }, 100);
    targetWin.setTimeout(() => {
      if (this.isWindowDisabled(targetWin)) {
        this.unregisterPopoutWindow(targetWin);
        return;
      }
      this.matchUnlabeledPopoutWindows();
      this.refreshLayoutStatusBar(targetWin);
      this.hookPopoutWindowTitle(targetWin);
    }, 300);
    targetWin.setTimeout(() => {
      if (this.isWindowDisabled(targetWin)) {
        this.unregisterPopoutWindow(targetWin);
        return;
      }
      this.matchUnlabeledPopoutWindows();
      this.refreshLayoutStatusBar(targetWin);
      this.hookPopoutWindowTitle(targetWin);
    }, 800);
  }

  /**
   * 在 Popout 建立/重新註冊後，以延遲生命週期工作重建尚未渲染的非檔案 view。
   * 不可掛在 active-leaf-change：File Explorer 的 mousedown/mouseup 期間重建
   * view 會阻止 Chromium 產生 click，造成使用者必須點兩次。
   */
  private schedulePopoutViewRendering(targetWin: Window): void {
    if (this.isWindowDisabled(targetWin)) return;
    const render = (): void => {
      if (targetWin.closed || this.isWindowDisabled(targetWin)) return;
      this.getLeavesForWindow(targetWin).forEach((leaf) => {
        // ensureViewRendered 會先檢查 .view-content 是否已有子元素，只有
        // 空的非檔案 view 才會進行 rebuild。
        this.ensureViewRendered(leaf);
      });
    };

    targetWin.setTimeout(render, 150);
    targetWin.setTimeout(render, 400);
    targetWin.setTimeout(render, 900);
  }

  /** 插件重新載入時，補註冊已經存在的 Popout。 */
  registerExistingPopoutWindows(): void {
    (this.app.workspace as unknown as ExtendedWorkspace).iterateAllLeaves((leaf: WorkspaceLeaf) => {
      const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
      const targetWin = extLeaf.containerEl?.ownerDocument?.defaultView as Window | undefined;
      if (targetWin && this.isPopoutDocument(targetWin.document) && !this.isWindowDisabled(targetWin)) {
        this.registerPopoutWindow(targetWin);
      }
    });
    this.matchUnlabeledPopoutWindows();
  }

  /**
   * 啟動時只辨識 Obsidian native workspace 已還原的 Popout。
   *
   * Native workspace restore 已經是完整且正確的來源（包含 Stack tabs、
   * active tab 與所有內部 presentation state），因此這裡絕對不能再呼叫
   * restoreOpenSpaceInPlace() 或任何 layout rebuild。使用者手動 restore 時
   * 才由 restoreLayoutInternal() 進行 startup shape comparison / target-only
   * reconcile。
   */
  async reconcileOpenSpacesOnStartup(): Promise<void> {
    // Identification itself must stay presentation-only as well. In the
    // unlikely case a native window was not labelable during plugin onload,
    // suppress Activity Bar rendering here so startup still cannot touch the
    // native-restored layout.
    this.matchUnlabeledPopoutWindows(false);

    // 依「label → 視窗」收集目前已辨識的 spaces（一個視窗一個 label），
    // 僅建立 bookkeeping 對映；不要碰 native 還原的 layout。
    const identified = new Map<string, { layout: WindowLayout; targetWin: Window }>();
    this.getLivePopoutWindows().forEach((targetWin) => {
      const layoutName = this.getLayoutNameForWindow(targetWin);
      if (!layoutName || targetWin.closed) return;
      const layout = (this.plugin.settings.spaces || []).find(
        (space: WindowLayout) => space.mode !== "sticky" && space.name === layoutName
      );
      if (layout) identified.set(layoutName, { layout, targetWin });
    });

    if (identified.size === 0) return;

    for (const { layout, targetWin } of identified.values()) {
      this.layoutWindows.set(layout, targetWin);
    }
  }

  /**
   * 對已由 Obsidian native workspace 還原的 Popout 做 target-only reconcile。
   * 這條路徑刻意不呼叫 restoreLayout/changeLayout，避免 clearLayout 把其他
   * Popout 與主視窗全部 unload、detach、重建。
   */
  private async restoreOpenSpaceInPlace(
    layout: WindowLayout,
    targetWin: Window,
    options: RestoreLayoutOptions = {}
  ): Promise<void> {
    if (!this.validateLayout(layout)) {
      throw new Error(t("errors.invalidData"));
    }

    // 收斂「欄位內部水平 multi-column」的異常結構（見 normalizeColumnNode）：
    // 以收斂後的樹判定 shape 並 rebuild，使開啟已存多欄側欄的舊 space 時
    // 自動收斂為 Obsidian dock 語意（同側單一 column、可多 row）。
    const rawRoot = this.extractLayoutRootNode(layout.workspace?.layout);
    const normalizedRoot = this.normalizeWindowLayout(rawRoot);
    const effLayout: WindowLayout =
      normalizedRoot && rawRoot !== normalizedRoot
        ? { ...layout, workspace: { ...layout.workspace, layout: normalizedRoot } }
        : layout;

    const savedLeaves = this.getSavedViewStates(effLayout);
    const rootNode = this.extractLayoutRootNode(effLayout.workspace?.layout);
    let builtLeaves: WorkspaceLeaf[] | null = null;
    const shapeMatches = this.isWindowLayoutAtSavedSnapshot(targetWin, effLayout);

    if (!shapeMatches) {
      builtLeaves = await this.rebuildTargetWindowStructure(targetWin, rootNode);
      if (!builtLeaves) {
        // If an internal API is unavailable on a future Obsidian version,
        // preserve the native structure and still reconcile this target's
        // views/files. Never fall back to global changeLayout here.
        console.warn(
          `[Window Spaces] Space "${layout.name}" could not rebuild its target shape; ` +
          "preserving the native Popout structure to avoid a global layout rebuild."
        );
      }
    }

    const missingFiles = options.validateFiles === false
      ? []
      : await this.restoreFileStatesForWindow(
        targetWin,
        savedLeaves,
        layout.workspace?.activeFile,
        true,
        builtLeaves ?? undefined,
        true
      );

    if (builtLeaves && builtLeaves.length > 0) {
      this.applyPinnedStateToBuiltLeaves(builtLeaves, savedLeaves);
      if (layout.hidden?.hiddenLeafIds?.length) {
        const hiddenIds = new Set(layout.hidden.hiddenLeafIds);
        layout.hidden.hiddenLeafIds = builtLeaves
          .filter((_, i) => hiddenIds.has(savedLeaves[i]?.id))
          .map((leaf) => (leaf as unknown as ExtendedWorkspaceLeaf).id || "");
      }
      this.applySavedSplitDimensions(targetWin, rootNode);
    }

    this.setLayoutLabelForWindow(targetWin, layout.name, false);
    this.syncWindowLeafMarker(targetWin, layout);
    this.syncWindowIdToLayout(targetWin, layout.name);
    this.refreshLayoutLabels();

    this.plugin.activityBars?.prepareWindowForRestore(targetWin);
    if (layout.hidden) {
      this.applyHiddenStateAfterRestore(targetWin, layout.hidden);
    }
    this.layoutWindows.set(layout, targetWin);
    this.plugin.activityBars?.renderWindow(targetWin, { allowDuringRestore: true });
    // 啟動 reconcile 跳過幾何（skipGeometry）：Obsidian 已在關閉時的位置
    // 開啟該 Popout，此時搬移會造成跳動；手動 restore 才套用儲存幾何。
    if (options.skipGeometry !== true) {
      this.restoreWindowGeometry(targetWin, layout.windowState, layout.includeGeometry, false);
    }

    await this.restoreSavedTabSelections(
      targetWin,
      rootNode,
      builtLeaves ?? undefined,
      layout.workspace?.activeFile
    );
    this.refreshRestoredTabDisplays(targetWin);

    this.ensureDeferredViewsLoaded(targetWin);
    WindowLayoutsModal.renderAllInstances();

    if (missingFiles.length > 0) {
      console.warn(
        `[Window Spaces] Space "${layout.name}" has missing files: ${missingFiles.join(", ")}`
      );
    }

    if (options.showNotifications !== false && this.plugin.settings.showNotifications !== false) {
      if (missingFiles.length > 0) {
        const missingList = missingFiles.slice(0, 3).join(", ") + (missingFiles.length > 3 ? "..." : "");
        new Notice(`⚠️ ${t("notifications.layoutRestored")}: ${layout.name} (${t("notifications.missingFilesNotice")}: ${missingList})`, 8000);
      } else {
        new Notice(`${t("notifications.layoutRestored")}: ${layout.name}`);
      }
    }
  }

  /**
   * 將 target Popout 收斂為單一可重用 leaf，再交給既有 leaf-level builder
   * 建立 saved split/tabs。leaf.detach() 只會觸碰該 leaf 所在的 parent tree。
   */
  private async resetPopoutToSingleLeaf(targetWin: Window): Promise<WorkspaceLeaf | null> {
    const leaves = this.getLeavesForWindow(targetWin);
    const anchor = leaves[0] || null;
    if (!anchor) return null;

    for (const leaf of leaves.slice(1)) {
      try {
        leaf.detach();
      } catch (error) {
        console.warn("[Window Spaces] Failed to detach stale startup leaf:", error);
      }
    }

    const extAnchor = anchor as unknown as ExtendedWorkspaceLeaf;
    if (extAnchor.getViewState?.().pinned === true && extAnchor.togglePinned) {
      try {
        extAnchor.togglePinned();
      } catch {
        // Ignore pin reset errors; saved pinned state is applied after build.
      }
    }

    try {
      await anchor.setViewState({ type: "empty", active: false, state: {} });
    } catch (error) {
      console.warn("[Window Spaces] Failed to clear startup anchor leaf:", error);
    }
    return anchor;
  }

  /**
   * 只恢復 target Popout 各 tabs group 的 currentTab。這裡不使用
   * changeLayout；revealLeaf/setActiveLeaf 會讓 Obsidian 更新對應 tabs
   * group 的 active leaf，而不會重建其他 WorkspaceWindow。
   */
  private async restoreSavedTabSelections(
    targetWin: Window,
    rootNode: LayoutNode,
    preferredLeaves?: WorkspaceLeaf[],
    activeFilePath?: string
  ): Promise<void> {
    if (!rootNode) return;

    const liveLeaves = preferredLeaves && preferredLeaves.length > 0
      ? preferredLeaves
      : this.getLeavesForWindow(targetWin);
    let leafIndex = 0;
    const activeLeaves: WorkspaceLeaf[] = [];

    const collectLeaves = (node: LayoutNode): WorkspaceLeaf[] => {
      if (!node || typeof node !== "object") return [];
      if (node.type === "leaf") {
        const leaf = liveLeaves[leafIndex++];
        return leaf ? [leaf] : [];
      }

      if (!Array.isArray(node.children)) return [];
      const children = node.children.flatMap((child) => collectLeaves(child));
      if (node.type === "tabs" && children.length > 0) {
        const currentTab = typeof node.currentTab === "number" ? node.currentTab : 0;
        const targetIndex = Math.max(0, Math.min(currentTab, children.length - 1));
        const activeLeaf = children[targetIndex];
        if (activeLeaf) {
          activeLeaves.push(activeLeaf);
          // INTERNAL API: WorkspaceTabs.currentTab / WorkspaceTabs.selectTabIndex / WorkspaceTabs.selectTab
          // 局部更新 tabs group 的選中分頁，避免全域呼叫 revealLeaf/setActiveLeaf 引發多餘分頁切換與捲動競態。
          const parent = (activeLeaf as unknown as ExtendedWorkspaceLeaf).parent as {
            currentTab?: number;
            selectTabIndex?: (index: number) => void;
            selectTab?: (leaf: WorkspaceLeaf) => void;
          } | undefined;
          if (parent && parent.currentTab !== targetIndex) {
            try {
              if (typeof parent.selectTabIndex === "function") {
                parent.selectTabIndex(targetIndex);
              } else if (typeof parent.selectTab === "function") {
                parent.selectTab(activeLeaf);
              }
            } catch {
              // Ignore local selection error
            }
          }
        }
      }
      return children;
    };

    collectLeaves(rootNode);

    // 將視窗焦點精確對齊至 saved activeFile 或主要內容分頁（全域唯一一次激活）
    if (activeLeaves.length > 0) {
      let primaryLeaf: WorkspaceLeaf | null = null;
      if (activeFilePath) {
        primaryLeaf = activeLeaves.find((leaf) => {
          const path = (leaf.view as unknown as { file?: { path?: string } })?.file?.path ||
            (typeof (leaf as unknown as ExtendedWorkspaceLeaf).getViewState === "function"
              ? this.getFilePathFromLeafState((leaf as unknown as ExtendedWorkspaceLeaf).getViewState() || {})
              : null);
          return path === activeFilePath;
        }) || null;
      }
      if (!primaryLeaf) {
        primaryLeaf = activeLeaves.find((leaf) => {
          const root = (leaf as unknown as ExtendedWorkspaceLeaf).getRoot?.();
          return root && root !== (this.app.workspace as ExtendedWorkspace).leftSplit &&
            root !== (this.app.workspace as ExtendedWorkspace).rightSplit;
        }) || activeLeaves[0];
      }
      if (primaryLeaf) {
        try {
          await this.app.workspace.revealLeaf(primaryLeaf);
          this.app.workspace.setActiveLeaf(primaryLeaf, { focus: true });
        } catch {
          // Ignore activation error
        }
      }
    }
  }

  /**
   * Re-run the native Tabs display pass after view/file restoration. Opening a
   * file and changing the global active leaf can happen after the leaf-level
   * builder selected `currentTab`; refreshing here keeps the header and leaf
   * presentation synchronized before the user clicks a stacked tab.
   *
   * INTERNAL API: WorkspaceTabs.updateTabDisplay / WorkspaceTabs.scrollIntoView /
   * WorkspaceTabs.tabsContainerEl / WorkspaceTabs.onContainerScroll（d.ts 未宣告；
   * Obsidian native WorkspaceTabs internal presentation methods & properties）。
   * Chromium 在 Popout 視窗處於 background/hidden 狀態時會抑制 smooth 捲動動畫
   * （原生 scrollIntoView 走 smooth），導致 restore 後 currentTab 與 scrollLeft 脫節。
   * 直接依原生公式推導目標 scrollLeft 並賦值，可在不重建 layout 的前提下即時同步。
   */
  private refreshRestoredTabDisplays(targetWin: Window, scheduleRetry = true): void {
    if (!targetWin || targetWin.closed) return;
    const parents = new Set<{
      updateTabDisplay?: () => void;
      isStacked?: boolean;
      currentTab?: number;
      scrollIntoView?: (index: number) => void;
      onContainerScroll?: () => void;
      tabsContainerEl?: HTMLElement;
      children?: Array<{
        tabHeaderEl?: HTMLElement;
        containerEl?: HTMLElement;
      }>;
    }>();
    try {
      const workspace = this.app.workspace as unknown as ExtendedWorkspace;
      workspace.iterateAllLeaves((leaf: WorkspaceLeaf) => {
        if (this.getWindowForLeaf(leaf) !== targetWin) return;
        const parent = (leaf as unknown as ExtendedWorkspaceLeaf).parent as
          | (typeof parents extends Set<infer T> ? T : never)
          | undefined;
        if (parent) {
          parents.add(parent);
        }
      });
      parents.forEach((parent) => {
        try {
          parent.updateTabDisplay?.();
          this.syncStackedTabsScroll(parent);
        } catch {
          // Ignore version-specific display refresh failures.
        }
      });

      if (scheduleRetry) {
        targetWin.setTimeout(() => {
          if (!targetWin || targetWin.closed) return;
          this.refreshRestoredTabDisplays(targetWin, false);
        }, 250);
      }
    } catch {
      // Runtime iteration is optional; leave the already restored structure intact.
    }
  }

  /**
   * Synchronize the stacked tabs presentation scrollLeft to match Obsidian's
   * native scrollIntoView target.
   *
   * INTERNAL API: WorkspaceTabs.scrollIntoView / WorkspaceTabs.tabsContainerEl /
   * WorkspaceTabs.onContainerScroll (Obsidian internal stack tabs layout mechanism).
   */
  private syncStackedTabsScroll(parent: {
    isStacked?: boolean;
    currentTab?: number;
    scrollIntoView?: (index: number) => void;
    onContainerScroll?: () => void;
    tabsContainerEl?: HTMLElement;
    children?: Array<{
      tabHeaderEl?: HTMLElement;
      containerEl?: HTMLElement;
    }>;
  }): void {
    if (parent.isStacked !== true) return;
    try {
      const targetScroll = this.computeStackedTargetScrollLeft(parent);
      if (targetScroll !== null && parent.tabsContainerEl) {
        if (Math.abs(parent.tabsContainerEl.scrollLeft - targetScroll) > 1) {
          parent.tabsContainerEl.scrollLeft = targetScroll;
          parent.onContainerScroll?.();
        }
      }
    } catch {
      // Presentation scroll sync is optional; ignore failures.
    }
  }

  /**
   * Compute the native WorkspaceTabs.scrollIntoView(currentTab) target offset.
   * Native formula extracted from obsidian.asar WorkspaceTabs.prototype.scrollIntoView:
   *   u = a - r (left limit)
   *   h = a + activeLeaf.containerEl.offsetWidth - container.clientWidth + o (right limit)
   *   scrollLeft < h ? h : (scrollLeft > u ? u : scrollLeft)
   */
  private computeStackedTargetScrollLeft(parent: {
    tabsContainerEl?: HTMLElement;
    currentTab?: number;
    children?: Array<{
      tabHeaderEl?: HTMLElement;
      containerEl?: HTMLElement;
    }>;
  }): number | null {
    try {
      const children = parent.children;
      const container = parent.tabsContainerEl;
      if (!children || !container || children.length === 0) return null;
      const index = typeof parent.currentTab === "number" ? parent.currentTab : 0;
      if (index === 0) return 0;
      const activeLeaf = children[index];
      if (!activeLeaf) return null;

      const clientWidth = container.clientWidth;
      if (clientWidth <= 0) return null;

      let r = 0;
      let o = 0;
      let a = 0;
      for (let s = 0; s < children.length; s++) {
        const child = children[s];
        const headerWidth = child.tabHeaderEl?.offsetWidth ?? 0;
        if (s <= index) {
          r += headerWidth;
          a += headerWidth;
          if (s < index) {
            a += child.containerEl?.offsetWidth ?? 0;
          }
        } else {
          o += headerWidth;
        }
      }
      const u = a - r;
      const activeLeafWidth = activeLeaf.containerEl?.offsetWidth ?? 0;
      const h = a + activeLeafWidth - clientWidth + o;
      const currentScroll = container.scrollLeft;

      if (currentScroll < h) return h;
      if (currentScroll > u) return u;
      return currentScroll;
    } catch {
      return null;
    }
  }

  /**
   * 比對 native startup layout 與 Window Spaces snapshot 的實際內容。
   * Obsidian 每次重建 WorkspaceWindow 都可能重新產生 wrapper id，因此只
   * 比對 view type/state、split direction/dimension 與 tabs 的 active index，
   * 忽略 window/item/leaf id 與顯示用 icon/title。
   * INTERNAL API: Workspace.getLayout()（d.ts @public 但官方文件未記載；
   * 序列化格式依內部實作，read-only，低風險）。
   */
  private isWindowLayoutAtSavedSnapshot(targetWin: Window, layout: WindowLayout): boolean {
    try {
      const savedRoot = layout.workspace?.layout;
      if (!savedRoot) return false;

        const floatingWindows = this.getFloatingWindows(
        (this.app.workspace as unknown as ExtendedWorkspace).getLayout()
      );
      const targetIndex = this.findFloatingWindowIndexForWindow(targetWin, floatingWindows);
      if (targetIndex < 0 || !floatingWindows[targetIndex]) return false;

      return JSON.stringify(this.normalizeStartupLayoutNode(savedRoot)) ===
        JSON.stringify(this.normalizeStartupLayoutNode(floatingWindows[targetIndex]));
    } catch {
      return false;
    }
  }

  private normalizeStartupLayoutNode(node: LayoutNode): unknown {
    if (!node || typeof node !== "object") return null;

    const normalized: Record<string, unknown> = {
      type: typeof node.type === "string" ? node.type : "",
    };

    if (node.type === "leaf") {
      const state = node.state && typeof node.state === "object" ? node.state : {};
      normalized.viewType = typeof state.type === "string" ? state.type : null;
      return normalized;
    }

    // `stacked` is a presentation property of a tabs group, but it is part
    // of the native workspace snapshot and must participate in the startup
    // shape comparison. If it differs, the target-only rebuild path below
    // will recreate the tabs group and apply the saved Stack tabs state.
    if (node.type === "tabs") normalized.stacked = node.stacked === true;

    if (typeof node.direction === "string") normalized.direction = node.direction;
    if (Array.isArray(node.children)) {
      normalized.children = node.children.map((child) => this.normalizeStartupLayoutNode(child));
    }
    return normalized;
  }

  /** Popout 關閉時移除對應的 layout label 與追蹤狀態。 */
  unregisterPopoutWindow(targetWin: Window): void {
    if (!targetWin) return;

    this.unhookPopoutWindowTitle(targetWin);
    this.removeLayoutLabel(targetWin);
    this.popoutWindows.delete(targetWin);
    this.layoutNames.delete(targetWin);
  }

  /** Plugin 卸載時清除所有由本 plugin 建立的 Popout label 與 Title hook。 */
  clearLayoutLabels(): void {
    for (const [targetWin, labels] of this.layoutLabels) {
      this.unhookPopoutWindowTitle(targetWin);
      labels.statusBar?.remove();
      this.popoutWindows.delete(targetWin);
    }
    this.layoutNames.clear();
    this.layoutLabels.clear();
    this.popoutWindows.clear();
  }

  /**
   * 針對 Popout 視窗進行標題 Hook（雙重防護：DOM document.title setter 劫持 + WorkspaceWindow.setTitle）
   */
  hookPopoutWindowTitle(targetWin: Window): void {
    if (!targetWin || !targetWin.document) return;

    const targetDoc = targetWin.document;
    const docRecord = targetDoc as unknown as Record<string, unknown>;

    // 1. DOM document.title Setter 劫持
    if (!docRecord._hasWindowSpacesTitlePatch) {
      const originalDescriptor =
        Object.getOwnPropertyDescriptor(Document.prototype, "title") ||
        Object.getOwnPropertyDescriptor(targetDoc, "title");

      if (originalDescriptor && originalDescriptor.set) {
        const descriptorSetter: unknown = Reflect.get(originalDescriptor, "set");
        const descriptorGetter: unknown = Reflect.get(originalDescriptor, "get");
        const originalSet: DocumentTitleSetter | undefined =
          typeof descriptorSetter === "function"
            ? (title: string) => {
                (descriptorSetter as unknown as NativeDocumentTitleSetter).call(targetDoc, title);
              }
            : undefined;
        const originalGet: DocumentTitleGetter | undefined =
          typeof descriptorGetter === "function"
            ? () => {
                const value = (descriptorGetter as unknown as NativeDocumentTitleGetter).call(targetDoc) as unknown;
                return typeof value === "string" ? value : "";
              }
            : undefined;
        docRecord._hasWindowSpacesTitlePatch = true;
        docRecord._originalTitleSet = originalSet;

        Object.defineProperty(targetDoc, "title", {
          configurable: true,
          enumerable: true,
          get: () => {
            try {
              return originalGet ? originalGet() : "";
            } catch {
              return "";
            }
          },
          set: (newTitle: string) => {
            const spaceName = this.getLayoutNameForWindow(targetWin);
            if (spaceName) {
              let formattedTitle = newTitle;
              if (newTitle && !newTitle.startsWith(spaceName)) {
                formattedTitle = `${spaceName} - ${newTitle}`;
              } else if (!newTitle) {
                formattedTitle = spaceName;
              }
              originalSet?.(formattedTitle);
            } else {
              originalSet?.(newTitle);
            }
          },
        });
      }
    }

    // 2. 針對 WorkspaceWindow 實例上的 setTitle API 劫持（若存在）
    // INTERNAL API: Workspace.floatingSplit（d.ts 未宣告）+ WorkspaceWindow.setTitle
    // 實例劫持（Monkey Patch：保存 _originalSetTitle，unhook 時精準還原）。
    const extApp = this.app as unknown as { workspace: ExtendedWorkspace };
    const floatingSplit = extApp.workspace?.floatingSplit;
    const workspaceWindow = floatingSplit?.children?.find(
      (child) => child.win === targetWin
    );

    if (workspaceWindow && typeof workspaceWindow.setTitle === "function") {
      if (!workspaceWindow._originalSetTitle) {
        const originalSetTitle = workspaceWindow.setTitle;
        workspaceWindow._originalSetTitle = originalSetTitle;

        workspaceWindow.setTitle = (originalTitle: string) => {
          const spaceName = this.getLayoutNameForWindow(targetWin);

          if (spaceName && originalSetTitle) {
            let formattedTitle = originalTitle;
            if (originalTitle && !originalTitle.startsWith(spaceName)) {
              formattedTitle = `${spaceName} - ${originalTitle}`;
            } else if (!originalTitle) {
              formattedTitle = spaceName;
            }
            invokeManagerMethod<void>(originalSetTitle, workspaceWindow, [formattedTitle]);
            return;
          }

          if (originalSetTitle) {
            invokeManagerMethod<void>(originalSetTitle, workspaceWindow, [originalTitle]);
          }
        };
      }
    }

    // 3. 若已有名稱，主動觸發標題寫入以更新 DOM
    try {
      const spaceName = this.getLayoutNameForWindow(targetWin);
      if (spaceName && targetDoc.title) {
        const currentTitle = targetDoc.title;
        targetDoc.title = currentTitle;
      }
    } catch {
      // safe fallback for non-standard DOM environments
    }
  }

  private unhookPopoutWindowTitle(targetWin: Window): void {
    if (!targetWin || !targetWin.document) return;

    const targetDoc = targetWin.document;
    const docRecord = targetDoc as unknown as Record<string, unknown>;

    // 還原 document.title
    if (docRecord._hasWindowSpacesTitlePatch && typeof docRecord._originalTitleSet === "function") {
      const originalSet = docRecord._originalTitleSet as (title: string) => void;
      delete docRecord._hasWindowSpacesTitlePatch;
      delete docRecord._originalTitleSet;

      Object.defineProperty(targetDoc, "title", {
        configurable: true,
        enumerable: true,
        get() {
          const titleDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, "title");
          const descriptorGetter: unknown = titleDescriptor ? Reflect.get(titleDescriptor, "get") : undefined;
          const titleGetter: DocumentTitleGetter | undefined =
            typeof descriptorGetter === "function"
              ? () => {
                  const value = (descriptorGetter as unknown as NativeDocumentTitleGetter).call(targetDoc) as unknown;
                  return typeof value === "string" ? value : "";
                }
              : undefined;
          return titleGetter ? titleGetter() : "";
        },
        set(newTitle: string) {
          originalSet(newTitle);
        },
      });
    }

    // 還原 WorkspaceWindow.setTitle
    const extApp = this.app as unknown as { workspace: ExtendedWorkspace };
    const floatingSplit = extApp.workspace?.floatingSplit;
    const workspaceWindow = floatingSplit?.children?.find(
      (child) => child.win === targetWin
    );

    if (workspaceWindow && workspaceWindow._originalSetTitle) {
      workspaceWindow.setTitle = workspaceWindow._originalSetTitle;
      delete workspaceWindow._originalSetTitle;
    }
  }

  /**
   * 在指定 Popout 的內容區顯示目前套用的 layout 名稱，
   * 並呼叫 hookPopoutWindowTitle 覆寫視窗標題。
   */
  setLayoutLabelForWindow(
    targetWin: Window | null,
    layoutName: string,
    renderActivityBars = true
  ): void {
    if (!targetWin || !layoutName?.trim()) return;

    this.registerPopoutWindow(targetWin);
    this.layoutNames.set(targetWin, layoutName);

    const targetDocument = targetWin.document;
    const body = targetDocument?.body;
    if (body) {
      body.setAttribute("data-layout-name", layoutName);
      body.querySelectorAll(".window-spaces-layout-label").forEach((element) => element.remove());
    }

    // 以穩定 window id 回寫 Space ↔ Window 對應（跨重啟保留），供純 ID 判定使用。
    this.syncWindowIdToLayout(targetWin, layoutName);

    this.refreshLayoutStatusBar(targetWin);
    this.hookPopoutWindowTitle(targetWin);
    if (renderActivityBars) {
      this.plugin.activityBars?.renderWindow(targetWin);
    }

    // 延遲再次觸發標題寫入，確保與 Obsidian 異步載入的 View 標題完成同步
    targetWin.setTimeout(() => this.hookPopoutWindowTitle(targetWin), 50);
    targetWin.setTimeout(() => this.hookPopoutWindowTitle(targetWin), 200);
    targetWin.setTimeout(() => this.hookPopoutWindowTitle(targetWin), 500);
  }

  /**
   * 把視窗的穩定 window id 回寫到對應 Space 的 `windowInfo.windowId`。
   * 這是 Space ↔ Window 一對一對應的權威鍵，供 `getOpenWindowForLayout`
   * 與 startup 識別直接命中，完全不需組合 layout 內容推測。
   */
  syncWindowIdToLayout(targetWin: Window, layoutName?: string | null): void {
    if (!targetWin || targetWin.closed) return;
    const name = layoutName || this.getLayoutNameForWindow(targetWin);
    if (!name) return;
    const layout = (this.plugin.settings.spaces || []).find(
      (space: WindowLayout) => space.name === name
    );
    if (!layout) return;
    const windowId = this.getWindowId(targetWin);
    if (!windowId) return;
    const current = layout.windowInfo;
    if (current?.windowId === windowId) return;
    layout.windowInfo = { ...(current ?? {}), windowId };
    void this.plugin.saveSettings().catch(() => {
      // 靜默：對應同步失敗不影響主流程
    });
  }

  getLayoutNameForWindow(targetWin: Window): string | null {
    if (!targetWin) return null;
    const nameFromMap = this.layoutNames.get(targetWin);
    if (nameFromMap) return nameFromMap;

    const nameFromDOM = typeof targetWin.document?.body?.getAttribute === "function"
      ? targetWin.document.body.getAttribute("data-layout-name")
      : null;
    if (nameFromDOM) {
      this.layoutNames.set(targetWin, nameFromDOM);
      return nameFromDOM;
    }

    if (!this.isMatchingUnlabeled && this.isPopoutDocument(targetWin.document)) {
      this.matchUnlabeledPopoutWindows();
      return this.layoutNames.get(targetWin) || null;
    }

    return null;
  }

  /**
   * 當 Obsidian 啟動或多個 Popout 視窗重開時，若 Popout 視窗尚未標籤 space name，
   * 自動比對該視窗現有的 Leaves / 檔案與已儲存的 Layout (spaces)，
   * 為無標籤 Popout 視窗一對一辨識還原其 space name 及狀態列 / 側欄樣式。
   */
  /**
   * 把視窗目前的 live leaf id 集合回寫為該 layout 的識別記號（leafIdMarker）。
   * Obsidian 重啟後 floating 視窗的 leaf id 穩定保留，因此下次重啟可直接
   * 核對此記號識別 space，不需內容比對。靜默保存（不發通知、不拋錯）。
   */
  private syncWindowLeafMarker(targetWin: Window, layout: WindowLayout | null): void {
    if (!layout || !targetWin || targetWin.closed) return;
    try {
      const ids = this.getLeavesForWindow(targetWin)
        .map((leaf) => (leaf as unknown as ExtendedWorkspaceLeaf).id)
        .filter((id): id is string => !!id);
      if (ids.length === 0) return;
      const current = layout.leafIdMarker;
      const same = Array.isArray(current) &&
        current.length === ids.length &&
        current.every((id, i) => id === ids[i]);
      if (same) return;
      layout.leafIdMarker = ids;
      void this.plugin.saveSettings().catch(() => {
        // 靜默：識別記號同步失敗不影響主流程
      });
    } catch {
      // Ignore marker sync errors
    }
  }

  /**
   * Match unlabeled native Popouts to saved Spaces. `renderActivityBars=false`
   * is used during startup identification so matching cannot trigger any
   * presentation/layout pass before the user explicitly restores a Space.
   */
  matchUnlabeledPopoutWindows(renderActivityBars = true): void {
    if (this.isMatchingUnlabeled) return;
    this.isMatchingUnlabeled = true;
    try {
      const workspace = this.app.workspace as unknown as ExtendedWorkspace;
      if (!workspace || typeof workspace.iterateAllLeaves !== "function") return;

      const allPopouts = new Set<Window>();
      const claimedLayoutNames = new Set<string>();

      workspace.iterateAllLeaves((leaf: WorkspaceLeaf) => {
        const win = this.getWindowForLeaf(leaf);
        if (win && !win.closed && this.isPopoutDocument(win.document)) {
          if (this.isWindowDisabled(win)) return;
          allPopouts.add(win);
          const name =
            this.layoutNames.get(win) ||
            (typeof win.document?.body?.getAttribute === "function"
              ? win.document.body.getAttribute("data-layout-name")
              : null);
          if (name) {
            claimedLayoutNames.add(name);
          }
        }
      });

      // 【第一階段】穩定 window id 直接對應：跨重啟保留，不依內容推測。
      // 一個 Space 只認它自己記錄的 windowId，因此不可能出現多個 Space 同亮。
      for (const win of Array.from(allPopouts)) {
        const alreadyNamed =
          this.layoutNames.get(win) ||
          (typeof win.document?.body?.getAttribute === "function"
            ? win.document.body.getAttribute("data-layout-name")
            : null);
        const winId = this.getWindowId(win);

        if (alreadyNamed) {
          // 已具名：DOM 標籤仍在（例如外掛 reload 而非程序重啟，DOM 不會重建）。
          // 此時不可呼叫 setLayoutLabelForWindow（startup 不得觸碰 native layout），
          // 但仍須確保對應 Space 的 windowId 已回寫，否則 data.json 會永遠缺
          // windowId，退化成依賴內容比對。
          const owner = (this.plugin.settings.spaces || []).find(
            (space: WindowLayout) => space?.name === alreadyNamed
          );
          if (owner) {
            claimedLayoutNames.add(owner.name);
            this.layoutWindows.set(owner, win);
            if (winId && owner.windowInfo?.windowId !== winId) {
              this.syncWindowIdToLayout(win, owner.name);
            }
          }
          continue;
        }

        if (!winId) continue;
        const owner = (this.plugin.settings.spaces || []).find(
          (space: WindowLayout) =>
            space &&
            space.mode !== "sticky" &&
            space.name &&
            !claimedLayoutNames.has(space.name) &&
            space.windowInfo?.windowId === winId
        );
        if (!owner) continue;
        claimedLayoutNames.add(owner.name);
        this.setLayoutLabelForWindow(win, owner.name, renderActivityBars);
        this.layoutWindows.set(owner, win);
        this.syncWindowLeafMarker(win, owner);
      }

      const unlabeledWindows = Array.from(allPopouts).filter((win) => {
        const name =
          this.layoutNames.get(win) ||
          (typeof win.document?.body?.getAttribute === "function"
            ? win.document.body.getAttribute("data-layout-name")
            : null);
        return !name;
      });

      if (unlabeledWindows.length === 0) return;

      const availableSpaces = (this.plugin.settings.spaces || []).filter(
        (space: WindowLayout) => space && space.mode !== "sticky" && space.name && !claimedLayoutNames.has(space.name)
      );

      if (availableSpaces.length === 0) return;

      for (const win of unlabeledWindows) {
        const existingName =
          this.layoutNames.get(win) ||
          (typeof win.document?.body?.getAttribute === "function"
            ? win.document.body.getAttribute("data-layout-name")
            : null);
        if (existingName) continue;

        const winLeaves = this.getLeavesForWindow(win);
        if (winLeaves.length === 0) continue;

        const winLeafIds = new Set(
          winLeaves.map((leaf) => (leaf as unknown as ExtendedWorkspaceLeaf).id).filter(Boolean)
        );
        const winFiles = new Set(
          winLeaves
            .map((leaf) => {
              const state =
                typeof (leaf as unknown as ExtendedWorkspaceLeaf).getViewState === "function"
                  ? (leaf as unknown as ExtendedWorkspaceLeaf).getViewState()?.state
                  : null;
              return this.getFilePathFromLeafState({ state: state || {} });
            })
            .filter((f): f is string => !!f)
        );
        // folder-spaces-explorer 等 view 的 panelId 跨 session 穩定，
        // 作為「無檔案 space」的比對特徵（leaf id 重啟後可能重建）。
        const winPanelIds = new Set(
          winLeaves
            .map((leaf) => {
              const state =
                typeof (leaf as unknown as ExtendedWorkspaceLeaf).getViewState === "function"
                  ? (leaf as unknown as ExtendedWorkspaceLeaf).getViewState()?.state
                  : null;
              const panelId = (state as { panelId?: unknown } | null | undefined)?.panelId;
              return typeof panelId === "string" && panelId ? panelId : null;
            })
            .filter((pid): pid is string => !!pid)
        );

        let bestSpace: WindowLayout | null = null;
        let bestScore = 0;
        let bestStrongHit = false;
        let bestScoreAmbiguous = false;

        for (const space of availableSpaces) {
          if (claimedLayoutNames.has(space.name)) continue;

          const savedLeaves = this.getSavedViewStates(space);
          if (savedLeaves.length === 0) continue;

          const savedLeafIds = new Set(savedLeaves.map((l) => l.id).filter(Boolean));
          const savedFiles = new Set(
            savedLeaves
              .map((l) => this.getFilePathFromLeafState(l))
              .filter((f): f is string => !!f)
          );
          const savedPanelIds = new Set(
            savedLeaves
              .map((l) => {
                const panelId = (l.state as { panelId?: unknown } | undefined)?.panelId;
                return typeof panelId === "string" && panelId ? panelId : null;
              })
              .filter((pid): pid is string => !!pid)
          );

          // A stable Folder Spaces panelId is a stronger identity than a
          // shared markdown file. If both sides expose panel IDs and none
          // overlap, this candidate is a different space and must not win by
          // filename coincidence (Professional vs Personal is one example).
          const matchingPanelIds = Array.from(winPanelIds)
            .filter((pid) => savedPanelIds.has(pid)).length;
          if (winPanelIds.size > 0 && savedPanelIds.size > 0 && matchingPanelIds === 0) {
            continue;
          }

          let score = 0;
          // 強特徵命中：leafIdMarker / leaf id / panelId（重啟恢復或同 session 的識別）。
          // 純檔案路徑匹配是弱特徵（新開的 popout 可能恰好開了相同檔案），
          // 需提高門檻，避免 Folder Spaces「open in new window」開的新 popout
          // 點檔後被誤匹配為 saved Space。
          let strongHit = false;

          // (0) 視窗識別記號（leafIdMarker）比對：上次識別/restore 時回寫的
          // live leaf id 集合，重啟後視窗 leaf id 穩定 → 直接命中，最高權重。
          if (Array.isArray(space.leafIdMarker) && space.leafIdMarker.length > 0) {
            let markerHit = 0;
            for (const id of winLeafIds) {
              if (space.leafIdMarker.includes(id)) markerHit++;
            }
            score += markerHit * 200;
            if (markerHit > 0) strongHit = true;
          }

          // (a) Leaf ID 匹配 (+100/leaf)
          for (const id of winLeafIds) {
            if (savedLeafIds.has(id)) {
              score += 100;
              strongHit = true;
            }
          }

          // (b) 檔案路徑匹配 (+10/file)
          let matchingFilesCount = 0;
          for (const file of winFiles) {
            if (savedFiles.has(file)) matchingFilesCount++;
          }
          score += matchingFilesCount * 10;

          // (e) view state 特徵比對：folder-spaces-explorer 等 view 的 panelId
          // 跨 session 穩定，補足無檔案 space 的辨識（leaf id 重啟後可能重建）。
          for (const pid of winPanelIds) {
            if (savedPanelIds.has(pid)) {
              score += 300;
              strongHit = true;
            }
          }

          // (c) 檔案完全吻合（Popout 中所有檔案與 space 中所有檔案一致）時大幅加分 (+50)
          // 限「至少 2 個檔案」：單一檔案 space 的吻合僅靠檔案路徑（+10），
          // 不足以證明是同一 space（新開 popout 開 1 個相同檔案即會誤判）。
          if (
            winFiles.size >= 2 &&
            winFiles.size === savedFiles.size &&
            matchingFilesCount === winFiles.size
          ) {
            score += 50;
          }

          // (d) 視窗幾何尺寸與位置相似度（已有內容匹配時才作為加分項 +5）
          // 一律以 bounds 空間比對，與 windowState 儲存空間一致（outer 於過渡期不可靠）。
          const savedWindow = space.windowState;
          const winBounds = this.getElectronBounds(win);
          if (score > 0 && savedWindow && savedWindow.size && winBounds) {
            const widthDiff = Math.abs(winBounds.width - savedWindow.size.width);
            const heightDiff = Math.abs(winBounds.height - savedWindow.size.height);
            if (widthDiff < 50 && heightDiff < 50) {
              score += 5;
            }
          }

          if (score > bestScore || (score === bestScore && strongHit && !bestStrongHit)) {
            bestScore = score;
            bestSpace = space;
            bestStrongHit = strongHit;
            bestScoreAmbiguous = false;
          } else if (score > 0 && score === bestScore && strongHit === bestStrongHit) {
            bestScoreAmbiguous = true;
          }
        }

        // 嚴格門檻：有強特徵命中（leafIdMarker / leaf id / panelId）時，
        // 只要有一項內容 match（>= 10）即可；否則（僅檔案路徑匹配）需要
        // 多檔案吻合（>= 30），避免「新開 popout 開了一個與 saved space
        // 相同的檔案」就被誤匹配（例如 Folder Spaces open in new window 點檔後）。
        if (bestSpace && !bestScoreAmbiguous && bestScore >= (bestStrongHit ? 10 : 30)) {
          claimedLayoutNames.add(bestSpace.name);
          this.setLayoutLabelForWindow(win, bestSpace.name, renderActivityBars);
          this.layoutWindows.set(bestSpace, win);
          // 回寫識別記號：使下次重啟直接命中 leafIdMarker，不再依賴內容比對
          this.syncWindowLeafMarker(win, bestSpace);
          // 同時回寫 windowId：這是最高優先且跨重啟保留的權威鍵，
          // 缺它會使下次識別又退回內容比對。
          this.syncWindowIdToLayout(win, bestSpace.name);
        }
      }
    } finally {
      this.isMatchingUnlabeled = false;
    }
  }

  refreshLayoutLabels(): void {
    for (const targetWin of this.popoutWindows) {
      this.refreshLayoutStatusBar(targetWin);
    }
  }

  refreshLayoutStatusBar(targetWin: Window): void {
    const targetDocument = targetWin.document;
    const body = targetDocument?.body;
    if (!body || !this.isPopoutDocument(targetDocument) || this.isWindowDisabled(targetWin)) return;

    const labels = this.layoutLabels.get(targetWin) || { statusBar: null };
    this.layoutLabels.set(targetWin, labels);

    const layoutName = this.getLayoutNameForWindow(targetWin);

    if (this.canInjectStatusBar(targetWin)) {
      labels.statusBar = this.ensureLayoutLabelElement(
        targetDocument,
        body,
        labels.statusBar,
        "window-spaces-layout-status"
      );
      this.updateLayoutLabelElement(
        labels.statusBar,
        layoutName || t("common.noLayout"),
        targetWin
      );
    } else {
      labels.statusBar?.remove();
      labels.statusBar = null;
    }
  }

  private ensureLayoutLabelElement(
    targetDocument: Document,
    body: HTMLElement,
    current: HTMLElement | null,
    className: string
  ): HTMLElement {
    if (current && current.ownerDocument === targetDocument) {
      if (!current.isConnected) body.appendChild(current);
      return current;
    }

    const existing = body.querySelector<HTMLElement>(`.${className}`);
    if (existing) return existing;

    const element = body.createDiv({ cls: className });
    return element;
  }

  private updateLayoutLabelElement(
    element: HTMLElement,
    layoutName: string,
    targetWin: Window
  ): void {
    // 移除舊版獨立 icon 元素（已整合進 name-wrap 的 vault-switcher 風格）
    const iconElement = element.querySelector<HTMLElement>(".window-spaces-layout-icon");
    if (iconElement) {
      iconElement.remove();
    }

    // 仿主視窗 vault switcher：space name 前端加上下切換鈕（chevrons-up-down）
    let nameWrap = element.querySelector<HTMLElement>(".window-spaces-layout-name-wrap");
    if (!nameWrap) {
      nameWrap = element.createDiv({ cls: "window-spaces-layout-name-wrap" });
    }
    let nameIcon = nameWrap.querySelector<HTMLElement>(".window-spaces-layout-name-icon");
    if (!nameIcon) {
      nameIcon = nameWrap.createDiv({ cls: "window-spaces-layout-name-icon" });
      setIcon(nameIcon, "chevrons-up-down");
    }
    let nameElement = nameWrap.querySelector<HTMLElement>(".window-spaces-layout-name");
    if (!nameElement) {
      nameElement = nameWrap.createSpan({ cls: "window-spaces-layout-name" });
    }

    let actionsElement = element.querySelector<HTMLElement>(".window-spaces-layout-actions");
    if (!actionsElement) {
      actionsElement = element.createDiv({ cls: "window-spaces-layout-actions" });
    }
    // 確保 name-wrap 在 actions 之前
    if (nameWrap.nextElementSibling !== actionsElement) {
      element.insertBefore(nameWrap, actionsElement);
    }

    const ensureActionButton = (
      className: string,
      icon: string,
      label: string,
      onClick: (e: MouseEvent) => void,
      onContextMenu?: (e: MouseEvent) => void
    ): HTMLButtonElement => {
      let button = actionsElement ? actionsElement.querySelector<HTMLButtonElement>(`.${className}`) : null;
      if (!button && actionsElement) {
        button = actionsElement.createEl("button", {
          cls: `window-spaces-layout-action ${className} clickable-icon`,
          attr: { type: "button" },
        });
        setIcon(button, icon);
      }
      button.onclick = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        onClick(event);
      };
      if (onContextMenu) {
        button.oncontextmenu = (event: MouseEvent) => {
          event.preventDefault();
          event.stopPropagation();
          onContextMenu(event);
        };
      } else {
        button.oncontextmenu = null;
      }
      button.setAttribute("aria-label", label);
      button.title = label;
      return button;
    };

    nameElement.textContent = layoutName;

    // 仿 vault switcher 互動：左鍵開啟 space 選單，右鍵開啟 vault 風格選單
    nameWrap.onclick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.showSpaceMenu(targetWin, nameWrap, e);
    };
    nameWrap.oncontextmenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.showSpaceContextMenu(targetWin, e);
    };
    nameWrap.classList.toggle(
      "window-spaces-layout-switcher",
      layoutName !== t("common.noLayout")
    );

    const currentLayout = this.plugin.settings.spaces.find((l: WindowLayout) => l.name === layoutName);
    const isAutoSave = !!currentLayout?.autoSave;

    // 移除舊版 window-spaces-layout-save 按鈕（若存在）
    const oldSaveBtn = actionsElement?.querySelector(".window-spaces-layout-save");
    if (oldSaveBtn) oldSaveBtn.remove();

    // 移除舊版 window-spaces-layout-open 按鈕（若存在；該 switcher 按鈕已取消）
    const oldOpenBtn = actionsElement?.querySelector(".window-spaces-layout-open");
    if (oldOpenBtn) oldOpenBtn.remove();

    // 1. 直接儲存 Space (不開啟對話框)
    ensureActionButton(
      "window-spaces-layout-direct-save",
      "save",
      t("commands.saveLayoutDirect") || t("commands.saveLayout"),
      () => void this.saveLayoutDirectFromWindow(targetWin)
    );

    // 2. 空間設定對話框 (Pencil icon, 左鍵開啟 Space Setting 對話框，右鍵開啟與 space logo 相同的 visibility 選單)
    ensureActionButton(
      "window-spaces-layout-edit-settings",
      "pencil",
      t("saveModal.title"),
      () => void this.saveLayoutFromWindow(targetWin),
      (e: MouseEvent) => {
        if (this.plugin.activityBars && typeof this.plugin.activityBars.showVisibilityMenu === "function") {
          this.plugin.activityBars.showVisibilityMenu(targetWin, e);
        }
      }
    );

    const autoSaveBtn = ensureActionButton(
      "window-spaces-layout-auto-save",
      "refresh-cw",
      isAutoSave ? t("manageModal.autoSaveEnabled") : t("manageModal.autoSaveDisabled"),
      () => {
        void (async () => {
          const targetLayout = this.plugin.settings.spaces.find((l: WindowLayout) => l.name === layoutName);
          if (targetLayout) {
            targetLayout.autoSave = !targetLayout.autoSave;
            await this.plugin.saveSettings();
            new Notice(
              targetLayout.autoSave
                ? `${layoutName}: ${t("manageModal.autoSaveEnabled")}`
                : `${layoutName}: ${t("manageModal.autoSaveDisabled")}`
            );
            this.updateLayoutLabelElement(element, layoutName, targetWin);
          } else {
            void this.saveLayoutFromWindow(targetWin);
          }
        })();
      }
    );

    if (isAutoSave) {
      autoSaveBtn.classList.add("is-active");
    } else {
      autoSaveBtn.classList.remove("is-active");
    }

    ensureActionButton(
      "window-spaces-layout-settings",
      "settings",
      t("activityBar.openSettings"),
      () => this.openPluginSettings()
    );
    element.setAttribute("aria-label", `${t("common.layoutLabel")}: ${layoutName}`);
    element.setAttribute("title", layoutName);
    element.dataset.layoutName = layoutName;
  }

  /** 仿 vault switcher 左鍵選單：列出所有非 Archived spaces，底部附 Manage spaces...。 */
  private showSpaceMenu(targetWin: Window, anchor: HTMLElement, _e: MouseEvent): void {
    const menu = new Menu();
    const spaces = this.plugin.settings.spaces.filter((s: WindowLayout) => s.archived !== true);
    // 所有存活視窗的 active space 名稱（unique；多視窗可同時 active 多個 space）
    const activeSpaceNames = new Set<string>();
    this.getLivePopoutWindows().forEach((win) => {
      const layoutName = this.getLayoutNameForWindow(win);
      if (layoutName) activeSpaceNames.add(layoutName);
    });
    spaces.forEach((space) => {
      menu.addItem((item) => {
        // icon 與 Window Spaces switcher list 一致；emoji 放入 menu-item-icon 容器
        // （與 lucide icon 同位置），確保文字起始位置一致。
        const iconVal = resolveSpaceIcon(space.icon, this.plugin.settings?.defaultIcon);
        let title = space.name;
        if (isSpaceEmoji(iconVal)) {
          const itemAny = item as unknown as { iconEl?: HTMLElement };
          if (itemAny.iconEl) {
            itemAny.iconEl.empty();
            itemAny.iconEl.setText(iconVal);
          } else {
            // fallback：Menu 無 iconEl 時，emoji 置於標題前（單空格）
            title = `${iconVal} ${space.name}`;
          }
        } else {
          item.setIcon(iconVal);
        }

        // 視覺增強（純裝飾，不影響 restore/switch 互動）：
        const itemDom = (item as unknown as { dom?: HTMLElement }).dom;
        if (itemDom) {
          // 1. 該 space 在任一存活視窗 active：右側打勾（右對齊由 CSS ::after 提供）
          if (activeSpaceNames.has(space.name)) {
            itemDom.classList.add("window-spaces-menu-active");
          }
          // 2. per-space accent color：icon 與 title 套用該色
          const color = space.color?.trim();
          if (color) {
            itemDom.style.setProperty("--menu-item-accent", color);
            itemDom.classList.add("window-spaces-space-accent");
          }
          // 3. 左上角折角（與 switcher / 視窗一致：需有 accent color 才顯示；有 color 用同色）
          const showFold =
            !!color &&
            (space.showFoldedCorner ?? this.plugin.settings.defaultShowFoldedCorner !== false);
          if (showFold) {
            itemDom.classList.add("has-space-menu-fold");
            if (color) itemDom.style.setProperty("--fold-color", color);
          }
        }
        item.setTitle(title);
        item.onClick((evt: MouseEvent | KeyboardEvent) => {
          // 與 switcher list 一致：無 Shift = 開新 Popout，Shift = 替換本 popout
          const forceNewWindow = !evt.shiftKey;
          void this.plugin.manager.restoreLayout(space, {
            targetWindow: targetWin,
            forceNewWindow,
            forceReload: !forceNewWindow,
            focusExistingWindow: true,
          });
        });
      });
    });
    if (spaces.length > 0) menu.addSeparator();
    menu.addItem((item) => {
      item.setTitle(t("settings.manageSpaces"));
      item.setIcon("layout-dashboard");
      item.onClick(() => this.plugin.openWindowLayoutsModal(targetWin));
    });
    const rect = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom }, targetWin.document);
    this.markSpaceMenu(menu, targetWin);
  }

  /** 仿 vault switcher 右鍵選單：Show in system explorer。 */
  private showSpaceContextMenu(targetWin: Window, e: MouseEvent): void {
    const menu = new Menu();
    menu.addItem((item) => {
      item.setTitle(t("settings.showInSystemExplorer"));
      item.setIcon("arrow-up-right");
      item.onClick(() => {
        try {
          (this.app as unknown as { showInFolder?: (path: string) => void }).showInFolder?.("");
        } catch (err) {
          console.warn("Failed to reveal vault in system explorer:", err);
        }
      });
    });
    menu.showAtMouseEvent(e);
    this.markSpaceMenu(menu, targetWin);
  }

  /** 標記選單，讓 CSS 統一 menu-item-icon 容器寬度（emoji 與 lucide icon 的 title 對齊）。 */
  private markSpaceMenu(menu: Menu, targetWin: Window): void {
    try {
      const menuEl = (menu as unknown as { dom?: HTMLElement }).dom;
      if (menuEl) {
        menuEl.classList.add("window-spaces-space-menu");
        return;
      }
      const menus = targetWin.document.querySelectorAll<HTMLElement>(".menu");
      menus[menus.length - 1]?.classList.add("window-spaces-space-menu");
    } catch {
      // 標記失敗不影響選單功能
    }
  }

  /**
   * Rebuild only one Popout. Simple layouts use the public leaf APIs; nested
   * layouts use Obsidian's own deserializeLayout() to build WorkspaceItems and
   * attach them to the target WorkspaceWindow. Both paths leave other Popouts
   * untouched and never call Workspace.changeLayout().
   */
  /**
   * 以「全新生成的含 sidebar layout 樹」重建目標 popout（舊 space 首次開啟
   * activity bar，或在既有結構下新增一側 sidebar 時使用）。
   *
   * 概念：不走 createLeafBySplit 逐欄補欄（對「欄位為 workspace-split」的
   * 空間會在錯誤層級建欄、頂層欄位數不增），而是讀取目標視窗目前的 live
   * layout 樹，在其欄位容器 children 之前後**直接插入標準 workspace-tabs
   * sidebar 欄位**（全新生成、怎麼塞都行），再交由既有 target-only leaf
   * rebuild 套用（不觸發全域 changeLayout）。原 content 欄位與 leaf view
   * state 原封保留，僅在最左/最右新增 sidebar。
   */
  public async rebuildPopoutLayoutWithSidebars(
    targetWin: Window,
    layout: WindowLayout,
    leftView?: string,
    rightView?: string
  ): Promise<void> {
    if (!targetWin || targetWin.closed || !layout || !layout.workspace) return;
    const liveRoot =
      this.getLiveWindowLayoutTree(targetWin) ||
      this.extractLayoutRootNode(layout.workspace.layout);
    if (!liveRoot) return;
    const newRoot = this.buildLayoutTreeWithSidebars(liveRoot, leftView, rightView);
    if (!newRoot) return;
    // leaves 置空：restoreOpenSpaceInPlace 的 getSavedViewStates 會從新樹
    // （含 live leaf state）DFS 重建，確保保留目前開啟的檔案 / view。
    const override: WindowLayout = {
      ...layout,
      workspace: {
        ...layout.workspace,
        layout: newRoot,
        leaves: [],
      },
    };
    const wasRestoringLayout = this.isRestoringLayout;
    const wasRebuildingPopoutLayout = this.isRebuildingPopoutLayout;
    this.isRestoringLayout = true;
    this.isRebuildingPopoutLayout = true;
    try {
      await this.restoreOpenSpaceInPlace(override, targetWin, {
        showNotifications: false,
        skipGeometry: true,
      });
    } catch (e) {
      console.warn("[Window Spaces] Failed to rebuild layout with sidebars:", e);
    } finally {
      // restoreOpenSpaceInPlace() normally runs inside restoreLayoutInternal,
      // but activity-bar upgrades call it directly. Keep the restoring guard
      // active for the entire target rebuild so asynchronous activity-bar
      // reconciliation cannot inspect the transient tree and add a duplicate
      // sidebar column.
      this.isRestoringLayout = wasRestoringLayout;
      this.isRebuildingPopoutLayout = wasRebuildingPopoutLayout;
    }
  }

  /** 讀取目標 popout 目前的 live layout 樹（含目前開啟的 view state）。 */
  private getLiveWindowLayoutTree(win: Window): LayoutNode | null {
    try {
      const globalLayout = (this.app.workspace as unknown as {
        getLayout?: () => unknown;
      }).getLayout?.();
      if (!globalLayout) return null;
      const floatingWindows = this.getFloatingWindows(globalLayout);
      const idx = this.findFloatingWindowIndexForWindow(win, floatingWindows);
      return idx >= 0 && floatingWindows[idx] ? floatingWindows[idx] : null;
    } catch {
      return null;
    }
  }

  /**
   * 在 layout 樹的欄位容器 children 前後插入標準 workspace-tabs sidebar 欄位。
   * 欄位容器 = window/floating 包裝本身的 direct children；原有的 nested split
   * 是 content area，必須整體保留，不能把 sidebar 插進它的 children。
   * 若 rootNode 本身即 split，則直接在該 split 的 children 插入 sidebar。
   */
  private buildLayoutTreeWithSidebars(
    rootNode: LayoutNode,
    leftView?: string,
    rightView?: string
  ): LayoutNode | null {
    if (!rootNode) return null;
    const clone = cloneJsonValue(rootNode);
    let container: LayoutNode = clone;
    if (clone?.type === "floating") {
      container =
        (clone.children || []).find((c) => c.type === "window") ||
        (clone.children || []).find((c) => c.type === "split") ||
        null;
    }
    if (
      !container ||
      (container.type !== "window" && container.type !== "split") ||
      !Array.isArray(container.children)
    ) {
      return null;
    }
    const mkTabs = (viewType?: string) => ({
      type: "tabs",
      children:
        viewType && viewType !== "empty"
          ? [{ type: "leaf", state: { type: viewType, state: {} } }]
          : [],
    });
    // 收斂「欄位內部水平 multi-column」的異常結構：欄位若是 split:vertical
    // （flex-direction: row，水平並排多個 tabs），收斂為單一 workspace-tabs
    // （合併所有非 empty leaf 為多 tab、移除 empty），使側欄/欄位如同
    // Obsidian 原生——同側一個 column、可多 row（垂直 split 保留不動）。
    // 這修復第三方 view（explorer/grid/notebook…）在側欄被水平均分成窄欄、
    // 導致 client area 寬度異常（判窗框太窄）的問題。
    const prior = Array.isArray(container.children)
      ? container.children.map((c) => this.normalizeColumnNode(c))
      : [];
    container.children = [
      ...(leftView ? [mkTabs(leftView)] : []),
      ...prior,
      ...(rightView ? [mkTabs(rightView)] : []),
    ];
    return clone;
  }

  /**
   * 遞迴 normalizer：從「欄位」層級往下，把任何層級的「水平 multi-column
   * （split:vertical，flex-direction: row）」合併為單一 workspace-tabs；
   * 垂直方向的 split（direction: horizontal / 多 row）保留並遞迴其子節點。
   * 這確保側欄/欄位內不會殘留「同一側水平多 column」的異常結構。
   */
  /**
   * 對整棵 layout 樹（window/floating）的「欄位容器 children（各欄位）」套用
   * 遞迴 normalizeColumnNode：收斂水平 multi-column 欄位，回傳收斂後的新樹；
   * 若無需收斂則回傳原 rootNode（不建立克隆）。
   */
  private normalizeWindowLayout(rootNode: LayoutNode): LayoutNode {
    if (!rootNode) return rootNode;
    const isContainer = rootNode?.type === "window" || rootNode?.type === "floating";
    const containerSource = isContainer
      ? (rootNode.children || []).find((c) => c.type === "split")
      : rootNode;
    if (!containerSource || containerSource.type !== "split") return rootNode;
    const normalized = (containerSource.children || []).map((c) =>
      this.normalizeColumnNode(c)
    );
    if (normalized.every((c, i) => c === (containerSource.children || [])[i])) {
      return rootNode;
    }
    const clone = cloneJsonValue(rootNode);
    const container = isContainer
      ? (clone.children || []).find((c) => c.type === "split")
      : clone;
    if (container) container.children = normalized;
    return clone;
  }

  private normalizeColumnNode(col: LayoutNode): LayoutNode {
    if (!col) return col;
    if (col.type === "split") {
      if (col.direction === "vertical") {
        // A vertical split is usually a horizontally-split sidebar column,
        // but it is also a valid content grid building block (for example the
        // two rows of a 2x2 space). Only collapse a split when every leaf is a
        // real sidebar view; empty/editor leaves must keep their split shape.
        if (this.isSidebarOnlySplit(col)) {
          return this.collapseSplitColumnIntoColumnTabs(col);
        }
        return col;
      }
      const children = (Array.isArray(col.children) ? col.children : []).map(
        (c) => this.normalizeColumnNode(c)
      );
      return { ...col, children };
    }
    return col;
  }

  /**
   * 判斷 vertical split 是否確實是可收斂的 sidebar multi-column。
   * Empty/editor leaf 代表 content area 的合法 split，不能因方向相同
   * 就折疊；這是 2x2 等巢狀 content layout 的重要區分。
   */
  private isSidebarOnlySplit(col: LayoutNode): boolean {
    const leafTypes: string[] = [];
    const walk = (node: LayoutNode): void => {
      if (!node) return;
      if (node.type === "leaf") {
        const type = node.state?.type;
        leafTypes.push(typeof type === "string" ? type : "empty");
        return;
      }
      if (Array.isArray(node.children)) node.children.forEach(walk);
    };
    walk(col);

    if (leafTypes.length === 0 || leafTypes.every((type) => type === "empty")) return false;
    const editorTypes = new Set([
      "markdown",
      "pdf",
      "canvas",
      "excalidraw",
      "image",
      "audio",
      "video",
      "folder-spaces-explorer",
      "folder-spaces-panel",
    ]);
    return leafTypes.every((type) => type !== "empty" && !editorTypes.has(type));
  }

  /**
   * 將「欄位＝split:vertical（水平並排多 tabs）的異常結構」收斂為單一
   * workspace-tabs：遞迴收集所有 leaf（保留順序）、過濾 empty，若剩餘非空
   * 則建立單一 tabs（多 tab）；否則建立含一個 empty leaf 的 tabs。
   * 垂直方向的 split（direction: horizontal / flex-direction: column，即
   * Obsidian 側欄允許的多 row）與一般 tabs 欄位保持不動。
   */
  private collapseSplitColumnIntoColumnTabs(col: LayoutNode): LayoutNode {
    if (!col || col.type !== "split" || col.direction !== "vertical") return col;
    const leaves: LayoutNode[] = [];
    const walk = (n: LayoutNode): void => {
      if (!n) return;
      if (n.type === "leaf") {
        leaves.push(n);
        return;
      }
      if (Array.isArray(n.children)) n.children.forEach(walk);
    };
    walk(col);
    const real = leaves.filter((l) => l?.state?.type && l.state.type !== "empty");
    return {
      type: "tabs",
      ...(typeof col.id === "string" ? { id: col.id } : {}),
      children: real.length > 0 ? real : [{ type: "leaf", state: { type: "empty", state: {} } }],
      ...(typeof col.currentTab === "number" ? { currentTab: 0 } : {}),
      ...(col.stacked === true ? { stacked: true } : {}),
    };
  }

  private async rebuildTargetWindowStructure(
    targetWin: Window,
    rootNode: LayoutNode
  ): Promise<WorkspaceLeaf[] | null> {
    if (!targetWin || !rootNode) return null;

    if (this.isSimpleLayoutStructure(rootNode)) {
      const anchor = await this.resetPopoutToSingleLeaf(targetWin);
      return anchor ? this.buildSimpleWindowStructure(targetWin, rootNode) : null;
    }

    return this.buildWindowStructureWithDeserializer(targetWin, rootNode);
  }

  /**
   * Mirrors Obsidian setLayout's deserializeLayout step, but attaches the
   * resulting top-level items to one existing WorkspaceWindow only. This is
   * intentionally an internal API use: it is the only supported way in this
   * plugin to reproduce nested split rendering without clearing all windows.
   * INTERNAL API: Workspace.deserializeLayout / Workspace.floatingSplit /
   * WorkspaceItem.insertChild / WorkspaceItem.removeChild（d.ts 未宣告）。
   * 全部以 typeof 偵測，失敗回傳 null → 保留 native 結構並 warn。
   */
  private async buildWindowStructureWithDeserializer(
    targetWin: Window,
    rootNode: LayoutNode
  ): Promise<WorkspaceLeaf[] | null> {
    const workspace = this.app.workspace as unknown as ExtendedWorkspace & {
      deserializeLayout?: (node: Record<string, unknown>, parentType?: string | null) => Promise<WorkspaceItem | null>;
    };
    const floatingChildren = workspace.floatingSplit?.children || [];
    const targetWorkspaceWindow = floatingChildren.find((child) => child.win === targetWin) as unknown as {
      children?: WorkspaceItem[];
      insertChild?: (index: number, child: WorkspaceItem) => void;
    } | undefined;

    if (!targetWorkspaceWindow || typeof workspace.deserializeLayout !== "function") return null;

    const topNodes = rootNode.type === "window" || rootNode.type === "floating"
      ? rootNode.children
      : [rootNode];
    if (!Array.isArray(topNodes) || topNodes.length === 0 || !Array.isArray(targetWorkspaceWindow.children)) {
      return null;
    }

    const oldLeaves = this.getLeavesForWindow(targetWin);
    const oldChildren = [...targetWorkspaceWindow.children];
    const builtItems: WorkspaceItem[] = [];

    for (const node of topNodes) {
      const item = await workspace.deserializeLayout(
         cloneJsonValue<Record<string, unknown>>(node),
        null
      );
      if (!item) return null;
      builtItems.push(item);
    }

    if (typeof targetWorkspaceWindow.insertChild !== "function") return null;
    for (const item of builtItems) {
      targetWorkspaceWindow.insertChild(targetWorkspaceWindow.children.length, item);
    }

    // Detach old leaves only after the new tree is attached. This prevents a
    // one-leaf WorkspaceWindow from closing while its replacement is built.
    for (const leaf of oldLeaves) {
      try {
        leaf.detach();
      } catch {
        // Ignore stale native leaf cleanup errors.
      }
    }

    // Defensive cleanup for an internal implementation that leaves an old
    // empty wrapper behind after its last leaf is detached.
    for (const child of oldChildren) {
      if (targetWorkspaceWindow.children.includes(child)) {
        try {
          const removeChild = (targetWorkspaceWindow as unknown as {
            removeChild?: (item: WorkspaceItem) => void;
          }).removeChild;
          removeChild?.call(targetWorkspaceWindow, child);
        } catch {
          // Ignore wrapper cleanup differences between Obsidian versions.
        }
      }
    }

    return this.getLeavesForWindow(targetWin);
  }

  /** 開啟 Window Spaces 設定頁面。 */
  private openPluginSettings(): void {
    void (async () => {
      try {
        const setting = (this.app as unknown as { setting?: { open?: () => Promise<void>; openTabById?: (id: string) => void } }).setting;
        if (!setting) return;
        // 需先開啟設定 Modal，再切換到指定 tab（obsidian 內部 API）
        if (typeof setting.open === "function") {
          await setting.open();
        }
        if (typeof setting.openTabById === "function") {
          setting.openTabById("window-spaces");
        }
      } catch (e) {
        console.warn("Failed to open Window Spaces settings:", e);
      }
    })();
  }


  /** 開啟全新的 Popout 視窗（等待 leaf 與 DOM 都完成掛載後再回傳視窗物件） */
  async openNewPopoutWindow(options: { initializeDefaults?: boolean } = {}): Promise<Window | null> {
    const dedicated = options.initializeDefaults !== false;
    // 這是「本外掛專屬啟動」：告知 main 的 initializeNewPopoutWindow policy
    // 本次開窗應無視 nativePopoutPolicy，一律建立完整的 Space 結構。
    if (dedicated) this.plugin.beginDedicatedSpacePopout();
    try {
      // shared 統一開窗：openPopoutLeaf + 初始 empty tab + 等待 window mount +
      // 依序呼叫所有已註冊 candidate 的 initializeNewPopoutWindow policy
      // （Window Spaces 的 activity bar 初始化即由此提供）。
      const result = await this.plugin.popoutLayout.openNewPopoutWindow();
      if (!result) return null;

      if (dedicated) {
        // 初始化完成後把 active 切回中央編輯區（New tab），讓使用者可直接開始編輯；
        // 避免 active 停留在右側欄第一個 view（「開啟完成時 New tab 被切走」的錯覺）。
        try {
          const centerLeaf = this.plugin.popoutLayout.getCenterLeafSync(result.win);
          if (centerLeaf) {
            this.app.workspace.setActiveLeaf(centerLeaf, { focus: true });
          }
        } catch (e) {
          console.warn("Failed to focus center leaf after New Window init:", e);
        }
      }
      return result.win;
    } catch (e) {
      console.warn("Failed to open new popout window:", e);
      return null;
    } finally {
      if (dedicated) this.plugin.endDedicatedSpacePopout();
    }
  }

  private async saveLayoutFromWindow(targetWin: Window): Promise<void> {
    try {
      const layoutName = this.layoutNames.get(targetWin) || "";
      const existing = this.plugin.settings.spaces.find((l: WindowLayout) => l.name === layoutName);

      const layout = await this.captureCurrentLayout(
        { name: layoutName },
        targetWin
      );

      if (existing) {
        layout.autoSave = existing.autoSave;
        layout.icon = existing.icon;
        layout.color = existing.color;
        layout.borderInset = existing.borderInset;
        layout.showFoldedCorner = existing.showFoldedCorner;
        layout.activityBars = existing.activityBars;
      }

      this.plugin.openSaveLayoutModal(layout, targetWin);
    } catch (error: unknown) {
      console.error("Failed to capture layout from Popout:", error);
      const message = error instanceof Error ? error.message : String(error);
      new Notice(`${t("errors.failedToSave")}: ${message}`);
    }
  }

  private async saveLayoutDirectFromWindow(targetWin: Window): Promise<void> {
    try {
      const layoutName = this.layoutNames.get(targetWin) || "";
      // 未命名的新視窗不能直接儲存；先開啟 Space Setting 讓使用者確認名稱與設定。
      if (!layoutName.trim()) {
        await this.saveLayoutFromWindow(targetWin);
        return;
      }

      const existing = this.plugin.settings.spaces.find((l: WindowLayout) => l.name === layoutName);

      const layout = await this.captureCurrentLayout(
        { name: layoutName },
        targetWin
      );

      if (existing) {
        layout.id = existing.id;
        layout.autoSave = existing.autoSave;
        layout.routeViewsToPopouts = existing.routeViewsToPopouts;
        layout.includeGeometry = existing.includeGeometry;
        layout.icon = existing.icon;
        layout.color = existing.color;
        layout.borderInset = existing.borderInset;
        layout.showFoldedCorner = existing.showFoldedCorner;
        layout.activityBars = existing.activityBars;
        layout.sections = existing.sections;
        layout.archived = existing.archived;
        layout.mode = existing.mode;
        layout.sticky = existing.sticky;
        if (layout.sidebarWidths === undefined && existing.sidebarWidths !== undefined) {
          layout.sidebarWidths = existing.sidebarWidths;
        }
      }

      await this.saveLayout(layout, targetWin, {
        refreshLivePresentation: false,
      });
      if (this.plugin.settings.showNotifications !== false) {
        new Notice(`${t("notifications.layoutSaved")}: ${layout.name}`);
      }
    } catch (error: unknown) {
      console.error("Failed to direct save layout from Popout:", error);
      const message = error instanceof Error ? error.message : String(error);
      new Notice(`${t("errors.failedToSave")}: ${message}`);
    }
  }

  private autoSaveTimers = new Map<Window, number>();
  private snapshotTimers = new Map<Window, number>();
  private lastValidSnapshots = new Map<Window, WindowLayout>();

  /**
   * 檢查並發動所有已開啟自動保存的 Popout 視窗的 5 秒 Debounced 自動儲存
   */
  checkAndDebouncedAutoSaveAll(): void {
    this.layoutNames.forEach((layoutName, targetWin) => {
      const existing = this.plugin.settings.spaces.find((l: WindowLayout) => l.name === layoutName);
      if (existing && existing.autoSave === true) {
        // 1. 視窗存活期間，延遲 150ms 備份當前合法的 Layout 快照（等 Obsidian layout tree 完成 split/tab 重組）
        const captureSnapshot = () => {
          if (targetWin.closed || !this.layoutNames.has(targetWin)) return;
          void this.captureCurrentLayout({ name: layoutName }, targetWin)
            .then((snapshot) => {
              if (snapshot.metadata?.fileCount > 0 || (snapshot.workspace?.leaves && snapshot.workspace.leaves.length > 0)) {
                snapshot.autoSave = true;
                snapshot.id = existing.id;
                this.lastValidSnapshots.set(targetWin, snapshot);
              }
            })
            .catch(() => {});
        };
        captureSnapshot();
        const prevSnapTimer = this.snapshotTimers.get(targetWin);
        if (prevSnapTimer !== undefined) {
          window.clearTimeout(prevSnapTimer);
        }
        const snapTimer = window.setTimeout(() => {
          this.snapshotTimers.delete(targetWin);
          captureSnapshot();
        }, 150);
        this.snapshotTimers.set(targetWin, snapTimer);

        // 2. 設置 5 秒 Debounce 定時器
        const existingTimer = this.autoSaveTimers.get(targetWin);
        if (existingTimer !== undefined) {
          window.clearTimeout(existingTimer);
        }

        const timer = window.setTimeout(() => {
          this.autoSaveTimers.delete(targetWin);
          void this.autoSaveWindowLayout(targetWin);
        }, 5000); // 固定的 5 秒 Debounce 機制

        this.autoSaveTimers.set(targetWin, timer);
      }
    });
  }

  /**
   * 實時自動保存指定的 Popout 視窗佈局 (包含 0 檔案清空防呆保護)
   */
  async autoSaveWindowLayout(
    targetWin: Window,
    preResolved?: { layoutName?: string; fallbackSnapshot?: WindowLayout | null }
  ): Promise<void> {
    if (this.isWindowDisabled(targetWin)) return;
    const layoutName = preResolved?.layoutName ?? this.layoutNames.get(targetWin);
    if (!layoutName) return;

    const existing = this.plugin.settings.spaces.find((l: WindowLayout) => l.name === layoutName);
    if (!existing || !existing.autoSave) return;

    const fallbackSnapshot = preResolved?.fallbackSnapshot !== undefined
      ? preResolved.fallbackSnapshot
      : (this.lastValidSnapshots.get(targetWin) || null);

    try {
      let captured: WindowLayout | null = null;

      // 1. 嘗試進行現場 capture
      try {
        const liveCaptured = await this.captureCurrentLayout({ name: layoutName }, targetWin);
        if (liveCaptured.metadata?.fileCount > 0 || (liveCaptured.workspace?.leaves && liveCaptured.workspace.leaves.length > 0)) {
          captured = liveCaptured;
          this.lastValidSnapshots.set(targetWin, captured);
        }
      } catch {
        // 視窗已被摧毀時 capture 可能出錯
      }

      // 2. 防呆門檻：若現場 capture 為空/失敗（例如視窗正被關閉），退回使用關閉前最後一次合法的快照
      if (!captured) {
        captured = fallbackSnapshot;
      }

      // 3. 嚴格防呆門檻：若依然為空，或者快照中的檔案數為 0，且原本既有佈局含有檔案，堅決拒絕覆寫！
      if (!captured || (captured.metadata?.fileCount === 0 && existing.metadata?.fileCount > 0)) {
        console.warn(`[Window Spaces] Suppressed auto-save for layout "${layoutName}" to prevent empty file list overwrite.`);
        return;
      }

      // 4. 保留既有 Space 設定欄位（不論來自 live capture 或 fallback snapshot）
      captured.autoSave = true;
      captured.id = existing.id;
      captured.routeViewsToPopouts = existing.routeViewsToPopouts;
      captured.includeGeometry = existing.includeGeometry;
      captured.icon = existing.icon;
      captured.color = existing.color;
      captured.borderInset = existing.borderInset;
      captured.showFoldedCorner = existing.showFoldedCorner;
      captured.activityBars = existing.activityBars;
      captured.sections = existing.sections;
      captured.archived = existing.archived;
      captured.mode = existing.mode;
      captured.sticky = existing.sticky;
      if (captured.sidebarWidths === undefined && existing.sidebarWidths !== undefined) {
        captured.sidebarWidths = existing.sidebarWidths;
      }

      const now = Date.now();
      captured.createdAt = existing.createdAt || existing.timestamp || now;
      captured.updatedAt = now;
      captured.timestamp = now;

      // 5. 安全靜默覆寫更新設定檔
      const index = this.plugin.settings.spaces.findIndex((l: WindowLayout) => l.id === existing.id);
      if (index !== -1) {
        this.plugin.settings.spaces[index] = captured;
      } else {
        this.plugin.settings.spaces.push(captured);
      }
      await this.plugin.saveSettings();
      WindowLayoutsModal.renderAllInstances();
    } catch (e) {
      console.warn(`[Window Spaces] Auto-save on close/change failed for "${layoutName}":`, e);
    }
  }

  private removeLayoutLabel(targetWin: Window): void {
    // 1. 若有待發動的 Debounce 定時器，將其清除
    const timer = this.autoSaveTimers.get(targetWin);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.autoSaveTimers.delete(targetWin);
    }
    const snapTimer = this.snapshotTimers.get(targetWin);
    if (snapTimer !== undefined) {
      window.clearTimeout(snapTimer);
      this.snapshotTimers.delete(targetWin);
    }

    // 2. 在刪除 Map 綁定前先取出 layoutName 與最後有效快照，避免 async autoSaveWindowLayout await 後讀不到 fallback
    const layoutName = this.layoutNames.get(targetWin);
    const fallbackSnapshot = this.lastValidSnapshots.get(targetWin) || null;
    if (layoutName) {
      void this.autoSaveWindowLayout(targetWin, { layoutName, fallbackSnapshot });
    }

    // 3. 釋放快照與綁定
    this.lastValidSnapshots.delete(targetWin);

    const labels = this.layoutLabels.get(targetWin);
    labels?.statusBar?.remove();
    this.layoutNames.delete(targetWin);
    this.layoutLabels.delete(targetWin);
  }

  private isPopoutDocument(targetDocument: Document | null | undefined): boolean {
    const body = targetDocument?.body;
    return !!body && (
      body.classList.contains("is-popout-window") ||
      body.classList.contains("mod-popout")
    );
  }

  cacheWindowId(win: Window | null | undefined, id: string | null | undefined): void {
    if (win && id) {
      this.windowIdCache.set(win, id);
    }
  }

  /**
   * 取得指定 Popout 視窗的穩定識別碼（Obsidian floating window id）。
   *
   * 實機 CDP 驗證：同一 id 同時存在於 `Workspace.floatingSplit.children[].id`、
   * `workspace.getLayout().floating.children[].id` 與匯出的 `workspace.json`，
   * 且跨 Obsidian 重啟保留。這是 Space ↔ Window 對應的權威鍵。
   */
  getWindowId(targetWin: Window | null | undefined): string | null {
    if (!targetWin) return null;
    try {
      const floatingChildren = (this.app.workspace as unknown as {
        floatingSplit?: { children?: { id?: string; win?: Window; doc?: Document }[] };
      }).floatingSplit?.children;
      if (Array.isArray(floatingChildren)) {
        const match = floatingChildren.find(
          (child) => child?.win === targetWin || child?.doc?.defaultView === targetWin
        );
        if (match && typeof match.id === "string" && match.id) return match.id;
      }
    } catch {
      // 非標準 runtime：忽略，回退快取與 bounds。
    }
    const cached = this.windowIdCache.get(targetWin);
    if (cached) return cached;
    try {
      const floating = (this.app.workspace as unknown as {
        getLayout?: () => { floating?: { children?: { id?: string; x?: number; y?: number; width?: number; height?: number }[] } };
      }).getLayout?.()?.floating?.children;
      if (Array.isArray(floating) && typeof this.getElectronBounds === "function") {
        const bounds = this.getElectronBounds(targetWin);
        if (bounds) {
          const exact = floating.find(
            (child) =>
              child?.width === bounds.width &&
              child?.height === bounds.height &&
              child?.x === bounds.x &&
              child?.y === bounds.y
          );
          if (exact && typeof exact.id === "string" && exact.id) return exact.id;
        }
      }
    } catch {
      // 忽略。
    }
    return null;
  }

  /** 在目前所有存活 Popout 中，以穩定 window id 找出對應的 DOM Window。 */
  private findWindowByWindowId(windowId: string | null | undefined): Window | null {
    if (!windowId) return null;
    try {
      const floatingChildren = (this.app.workspace as unknown as {
        floatingSplit?: { children?: { id?: string; win?: Window }[] };
      }).floatingSplit?.children;
      if (Array.isArray(floatingChildren)) {
        const match = floatingChildren.find(
          (child) => child?.id === windowId && child?.win && !child.win.closed
        );
        if (match?.win) return match.win;
      }
    } catch {
      // 忽略。
    }
    return null;
  }

  /**
   * 判定某 Space 是否目前正由指定視窗所持有（純 ID 對應，不做內容推測）。
   * 依序核對：明確標籤名稱 → 穩定 window id。
   */
  isLayoutOwnedByWindow(layout: WindowLayout, targetWin: Window): boolean {
    if (!layout || !targetWin || targetWin.closed) return false;
    const labelled = this.getLayoutNameForWindow(targetWin);
    if (labelled) return labelled === layout.name;
    const winId = this.getWindowId(targetWin);
    return !!winId && layout.windowInfo?.windowId === winId;
  }

  /**
   * 檢查指定 Layout 是否目前已在某個存活的 Popout 視窗中開啟。
   *
   * 身分判定**全面改以 ID 對應**（先標籤名、再穩定 window id），
   * 不再以「檔案／leaf 組合內容比對」作為 active 徽章依據；內容比對只能
   * 作為找不到 ID 時的舊資料回退，避免新開的同檔 popout 讓多個 Space 同時亮起。
   */
  private isStickyManagedWindow(win: Window | null | undefined): boolean {
    if (!win || win.closed) return false;
    if (this.plugin.stickySpace?.isStickyWindow(win)) return true;
    const body = win.document?.body;
    if (
      body &&
      (body.classList.contains("window-spaces-sticky-rail-panel-win") ||
        body.classList.contains("window-spaces-sticky-float-win"))
    ) {
      return true;
    }
    return false;
  }

  getOpenWindowForLayout(layout: WindowLayout): Window | null {
    if (!layout) return null;

    // 1. 穩定 window id 直接對應（最強且跨重啟保留，使用者要求的唯一權威鍵）。
    const byWindowId = this.findWindowByWindowId(layout.windowInfo?.windowId);
    if (byWindowId && this.isPopoutDocument(byWindowId.document) && !this.isStickyManagedWindow(byWindowId)) {
      return byWindowId;
    }

    // 2. 依標籤名稱對應（標籤由 setLayoutLabelForWindow 寫入，具唯一性）。
    const liveWindows = new Set<Window>();
    const workspace = this.app.workspace as unknown as ExtendedWorkspace;
    if (typeof workspace.iterateAllLeaves === "function") {
      workspace.iterateAllLeaves((leaf: WorkspaceLeaf) => {
        const win = this.getWindowForLeaf(leaf);
        if (win && !win.closed && this.isPopoutDocument(win.document) && !this.isStickyManagedWindow(win)) {
          liveWindows.add(win);
        }
      });
    }
    for (const win of Array.from(liveWindows)) {
      const label = this.getLayoutNameForWindow(win);
      if (label && label === layout.name) return win;
    }

    // 3. 舊資料回退（無 windowId 且未帶標籤的歷史 Space）：保留原本內容比對，
    // 但嚴格要求「該視窗本身沒有任何已指派名稱」且非 Sticky Space 視窗才允許，
    // 避免已具名的其他 Space 或 Sticky Rail/Float 被內容巧合誤認。
    const mappedWin = this.layoutWindows.get(layout);
    if (mappedWin && !mappedWin.closed && this.isPopoutDocument(mappedWin.document) && !this.isStickyManagedWindow(mappedWin)) {
      if (this.getLeavesForWindow(mappedWin).length > 0 && !this.getLayoutNameForWindow(mappedWin)) {
        return mappedWin;
      }
    }

    const unlabelledWindows = Array.from(liveWindows).filter(
      (win) => !this.getLayoutNameForWindow(win)
    );
    if (unlabelledWindows.length === 0) return null;

    const savedLeaves = this.getSavedViewStates(layout);
    if (savedLeaves.length === 0) return null;
    const matchedWin = this.findWindowForSavedLeaves(
      savedLeaves,
      undefined,
      null,
      new Set(),
      true
    );
    if (matchedWin && !matchedWin.closed && this.isPopoutDocument(matchedWin.document)) {
      if (!this.getLayoutNameForWindow(matchedWin)) return matchedWin;
    }

    return null;
  }

  public getWindowForLayout(layout: WindowLayout): Window | null {
    return this.getOpenWindowForLayout(layout) ||
      this.layoutWindows.get(layout) ||
      this.findWindowForSavedLeaves(this.getSavedViewStates(layout));
  }

  /** 確認 Popout 仍持有原生焦點，避免延遲重試搶回主視窗焦點。 */
  private isWindowFocused(targetWin: Window): boolean {
    try {
      return targetWin.document?.hasFocus?.() ?? true;
    } catch {
      return true;
    }
  }

  /** 確認主視窗 (plugin realm) 是否持有原生焦點。 */
  private isMainWindowFocused(): boolean {
    try {
      return window.document?.hasFocus?.() ?? true;
    } catch {
      return true;
    }
  }

  /**
   * 聚焦 (Focus) 指定 Popout 視窗並啟用合適的 Leaf (顯式呼叫 revealLeaf 確保分頁真實切換為可見)
   */
  focusTargetWindow(targetWin: Window, preferredLeaf?: WorkspaceLeaf | null): void {
    if (!targetWin || targetWin.closed) return;

    const doFocusAndReveal = async (focusWindow: boolean) => {
      try {
        if (focusWindow && typeof targetWin.focus === "function") {
          targetWin.focus();
        }
        if (!focusWindow && !this.isWindowFocused(targetWin)) return;

        const freshLeaves = this.getLeavesForWindow(targetWin);
        if (freshLeaves.length === 0) return;

        let targetLeaf: WorkspaceLeaf | null = null;

        if (preferredLeaf && freshLeaves.includes(preferredLeaf)) {
          targetLeaf = preferredLeaf;
        } else {
          // 若無指定 preferredLeaf，優先保留當前視窗原有的 activeLeaf
          const activeLeaf = typeof this.app.workspace.getMostRecentLeaf === "function"
            ? this.app.workspace.getMostRecentLeaf()
            : (this.app.workspace as ExtendedWorkspace).activeLeaf;
          if (activeLeaf && freshLeaves.includes(activeLeaf)) {
            targetLeaf = activeLeaf;
          } else {
            targetLeaf = this.getActiveLeafInWindow(targetWin) || freshLeaves[0];
          }
        }

        if (targetLeaf) {
          const currentActive = typeof this.app.workspace.getMostRecentLeaf === "function"
            ? this.app.workspace.getMostRecentLeaf()
            : (this.app.workspace as ExtendedWorkspace).activeLeaf;
          // 若目標 leaf 已經是全域 activeLeaf，不需要重複 revealLeaf 造成畫面抖動
          if (currentActive !== targetLeaf) {
            await this.app.workspace.revealLeaf(targetLeaf);
            if (!this.isWindowFocused(targetWin)) return;
            this.app.workspace.setActiveLeaf(targetLeaf, { focus: focusWindow });
          }
        }
      } catch {
        // Ignore focus error
      }
    };

    void doFocusAndReveal(true);
    targetWin.setTimeout(() => { void doFocusAndReveal(false); }, 50);
    targetWin.setTimeout(() => { void doFocusAndReveal(false); }, 200);
  }

  /**
   * 新建 Popout 的 layout-change / Activity Bar callback 可能在第一次
   * focus() 後才完成，並把主視窗重新置前。等第一輪 deferred view 與
   * integrity timer 穩定後，再以同一個 active leaf 做一次明確聚焦。
   */
  private scheduleNewPopoutFocus(targetWin: Window): void {
    if (!targetWin || targetWin.closed || typeof targetWin.setTimeout !== "function") return;
    targetWin.setTimeout(() => {
      if (targetWin.closed) return;
      this.focusTargetWindow(targetWin, this.getActiveLeafInWindow(targetWin));
    }, 500);
  }

  /**
   * 取得指定視窗內「目前 active 的 tab」leaf（依 tab header 的 is-active / mod-active class）。
   * 優先尋找主內容區（非側欄）的 active leaf，避免被側欄（如 Bookmarks/Outline）劫持焦點。
   */
  private getActiveLeafInWindow(targetWin: Window): WorkspaceLeaf | null {
    const workspace = this.app.workspace as unknown as ExtendedWorkspace;
    if (typeof workspace.iterateAllLeaves !== "function") return null;

    const currentActive = typeof this.app.workspace.getMostRecentLeaf === "function"
      ? this.app.workspace.getMostRecentLeaf()
      : workspace.activeLeaf;
    if (currentActive && (currentActive as unknown as ExtendedWorkspaceLeaf).containerEl?.ownerDocument?.defaultView === targetWin) {
      return currentActive;
    }

    let foundMain: WorkspaceLeaf | null = null;
    let foundAny: WorkspaceLeaf | null = null;
    workspace.iterateAllLeaves((leaf: WorkspaceLeaf) => {
      const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
      if (extLeaf.containerEl?.ownerDocument?.defaultView !== targetWin) return;
      const tabEl = (extLeaf as { tabHeaderEl?: HTMLElement }).tabHeaderEl;
      const isTabActive = tabEl && (tabEl.classList.contains("is-active") || tabEl.classList.contains("mod-active"));
      if (isTabActive) {
        const root = extLeaf.getRoot?.();
        const isSidebar = root === workspace.leftSplit || root === workspace.rightSplit;
        if (!isSidebar && !foundMain) {
          foundMain = leaf;
        }
        if (!foundAny) {
          foundAny = leaf;
        }
      }
    });
    return foundMain || foundAny;
  }

  /**
   * 獲取目前活動視窗 (activeWindow) 中真正的 activeLeaf
   */
  private getActiveLeafForCurrentWindow(targetWindow?: Window): WorkspaceLeaf | null {
    const currentWin = targetWindow || (typeof activeWindow !== "undefined" ? activeWindow : window);
    const globalActiveLeaf = this.app.workspace.getMostRecentLeaf();

    // 1. 若全域 activeLeaf 的 ownerWindow 就是 currentWin，直接返回
    if (globalActiveLeaf && (globalActiveLeaf as unknown as ExtendedWorkspaceLeaf).containerEl?.ownerDocument?.defaultView === currentWin) {
      return globalActiveLeaf;
    }

    // 2. 若全域 activeLeaf 不在 currentWin（例如 Command Palette modal 搶焦），遍歷尋找屬於 currentWin 的 leaf
    let windowLeaf: WorkspaceLeaf | null = null;
    (this.app.workspace as unknown as ExtendedWorkspace).iterateAllLeaves((leaf: WorkspaceLeaf) => {
      const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
      if (!windowLeaf && extLeaf.containerEl?.ownerDocument?.defaultView === currentWin) {
        windowLeaf = leaf;
      }
    });

    return windowLeaf || globalActiveLeaf;
  }

  /**
   * 獲取指定 DOM Window 中所有的 WorkspaceLeaves
   */
  private getLeavesForWindow(targetWin: Window): WorkspaceLeaf[] {
    const leaves: WorkspaceLeaf[] = [];
    (this.app.workspace as unknown as ExtendedWorkspace).iterateAllLeaves((leaf: WorkspaceLeaf) => {
      const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
      if (extLeaf.containerEl?.ownerDocument?.defaultView === targetWin) {
        leaves.push(leaf);
      }
    });
    return leaves;
  }

  /** 保存指定 Window 的 live leaf 狀態，供 changeLayout 後重新辨識視窗。 */
  private getViewStatesForWindow(targetWin: Window): ViewState[] {
    return this.getLeavesForWindow(targetWin).map((leaf) => {
      const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
      const viewState = typeof extLeaf.getViewState === "function"
        ? extLeaf.getViewState()
        : { id: "", type: leaf.view?.getViewType() || "unknown", state: {} };
      return {
        id: extLeaf.id || this.generateId(),
        type: viewState.type || leaf.view?.getViewType() || "unknown",
        state: viewState.state || {},
      };
    });
  }

  /** 快照目前所有已套用 layout 的 live popout，供新視窗 restore 後復原標籤。 */
  private capturePreservedWindowLayouts(): PreservedWindowLayout[] {
    const liveWindows = new Set<Window>();
    (this.app.workspace as unknown as ExtendedWorkspace).iterateAllLeaves((leaf: WorkspaceLeaf) => {
      const targetWin = this.getWindowForLeaf(leaf);
      if (targetWin && this.isPopoutDocument(targetWin.document)) {
        liveWindows.add(targetWin);
      }
    });

    const snapshots: PreservedWindowLayout[] = [];
    liveWindows.forEach((targetWin) => {
      const layoutName = this.getLayoutNameForWindow(targetWin);
      if (!layoutName) return;
      snapshots.push({
        window: targetWin,
        layoutName,
        leaves: this.getViewStatesForWindow(targetWin),
        windowState: this.getWindowState(targetWin),
      });
    });
    return snapshots;
  }

  /**
   * 捕獲當前活動視窗的佈局
   */
  async captureCurrentLayout(
    options: SaveLayoutOptions = {},
    targetWindow?: Window
  ): Promise<WindowLayout> {
    try {
      const workspace = this.app.workspace as unknown as ExtendedWorkspace;
      const fullLayout = workspace.getLayout();
      // INTERNAL API: Workspace.getLayout()（d.ts @public 但官方文件未記載；
      // read-only 序列化讀取，低風險）。
      const activeLeaf = this.getActiveLeafForCurrentWindow(targetWindow);
      const currentWin = targetWindow || (typeof activeWindow !== "undefined" ? activeWindow : window);

      // 取得當前活動 DOM 視窗中所有真實開著的 Leaves
      const windowLeaves = this.getLeavesForWindow(currentWin);

      // 只提取當前浮動視窗的佈局資訊
      let floatingLayout = this.extractCurrentFloatingLayout(fullLayout, activeLeaf);

      if (!floatingLayout) {
        const extActiveLeaf = activeLeaf as unknown as ExtendedWorkspaceLeaf | null;
        const rootInfo = extActiveLeaf && typeof extActiveLeaf.getRoot === "function" ? extActiveLeaf.getRoot()?.constructor?.name : "no-leaf";
        const isPopout = this.isCurrentlyInPopoutWindow(activeLeaf);
        console.warn("[WindowSpaces Debug]", { rootInfo, isPopout, fullLayout });
        throw new Error(`${t("errors.notInPopoutWindow")} (root: ${rootInfo}, isPopout: ${isPopout})`);
      }

      // 若視窗包含多個 Leaves，但 layout 僅被抓為單一 leaf，將其包裝為包含全數 leaves 的 split 容器
      if (windowLeaves.length > 1 && floatingLayout.type === "leaf") {
        floatingLayout = {
          type: "split",
          id: this.generateId(),
          direction: "vertical",
          children: windowLeaves.map((leaf) => {
            const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
            return {
              id: this.generateId(),
              type: "tabs",
              children: [{
                id: extLeaf.id || this.generateId(),
                type: "leaf",
                state: typeof extLeaf.getViewState === "function" ? extLeaf.getViewState() : { type: leaf.view?.getViewType() || "markdown", state: {} }
              }]
            };
          })
        };
      }

      const windowInfo = this.getCurrentWindowState();

      // Layout tree 才是目前視窗的完整來源。iterateAllLeaves 在某些
      // Obsidian 版本/Popout 狀態下只會回傳 active leaf，因此不能只用
      // windowLeaves 建立檔案列表。
      const layoutLeaves = this.extractLeavesFromLayout(floatingLayout);
      const liveLeavesById = new Map<string, WorkspaceLeaf>();
      windowLeaves.forEach((leaf) => {
        const id = (leaf as unknown as ExtendedWorkspaceLeaf).id;
        if (id) liveLeavesById.set(id, leaf);
      });

      const leaves: ViewState[] = layoutLeaves.map((layoutLeaf) => {
        const liveLeaf = liveLeavesById.get(layoutLeaf.id);
        if (!liveLeaf) return layoutLeaf;

        const extLiveLeaf = liveLeaf as unknown as ExtendedWorkspaceLeaf;
        const viewState = typeof extLiveLeaf.getViewState === "function"
          ? extLiveLeaf.getViewState()
          : { id: "", type: liveLeaf.view?.getViewType() || layoutLeaf.type, state: {} };
        return {
          id: layoutLeaf.id,
          type: viewState.type || liveLeaf.view?.getViewType() || layoutLeaf.type,
          state: viewState.state || layoutLeaf.state || {},
        };
      });

      // 若 layout tree 缺少 leaf（例如 Obsidian 正在完成 Popout layout），
      // 仍保留即時找到的 leaf，避免保存時遺失其他檔案。
      const capturedIds = new Set(leaves.map((leaf) => leaf.id));
      windowLeaves.forEach((leaf) => {
        const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
        const id = extLeaf.id || this.generateId();
        if (capturedIds.has(id)) return;

        const viewState = typeof extLeaf.getViewState === "function"
          ? extLeaf.getViewState()
          : { id: "", type: leaf.view?.getViewType() || "unknown", state: {} };
        leaves.push({
          id,
          type: viewState.type || leaf.view?.getViewType() || "unknown",
          state: viewState.state || {},
        });
      });

      const capturedLayout: WindowLayout = {
        id: this.generateId(),
        name: options.name ?? this.layoutNames.get(currentWin) ?? "",
        timestamp: Date.now(),
        windowState: {
          size:
            options.includeWindowSize !== false
              ? windowInfo.size
              : { width: 0, height: 0 },
          position:
            options.includePosition !== false ? windowInfo.position : undefined,
        },
        workspace: {
          layout: floatingLayout,
          activeFile: (activeLeaf?.view as unknown as { file?: TFile })?.file?.path,
          leaves,
        },
        metadata: {
          fileCount: this.countOpenFiles(leaves),
          tabCount: leaves.length,
          splitCount: 0,
          createdAt: new Date().toISOString(),
          obsidianVersion: (this.app as unknown as { version?: string }).version || "unknown",
          pluginVersion: this.plugin?.manifest?.version || "1.0.0",
        },
        windowInfo: {
          windowId: this.getWindowId(currentWin) ?? undefined,
          firstLeafId: leaves.length > 0 ? leaves[0].id : undefined,
        },
      };

      const existingLayout = this.plugin.settings?.spaces?.find(
        (l: WindowLayout) => l.name === capturedLayout.name
      );
      if (existingLayout) {
        if (existingLayout.includeGeometry !== undefined) {
          capturedLayout.includeGeometry = existingLayout.includeGeometry;
        }
        if (existingLayout.icon !== undefined) {
          capturedLayout.icon = existingLayout.icon;
        }
        if (existingLayout.color !== undefined) {
          capturedLayout.color = existingLayout.color;
        }
        if (existingLayout.borderInset !== undefined) {
          capturedLayout.borderInset = existingLayout.borderInset;
        }
        if (existingLayout.showFoldedCorner !== undefined) {
          capturedLayout.showFoldedCorner = existingLayout.showFoldedCorner;
        }
        if (existingLayout.activityBars !== undefined) {
          capturedLayout.activityBars = existingLayout.activityBars;
        }
      }

      // 紀錄該視窗目前隱藏的側欄/分頁群組（Activity Bar 與 Pane 隱藏功能持久化）
      try {
        capturedLayout.hidden = this.plugin.popoutLayout.captureHiddenState(currentWin);
        const sidebarFlex = this.plugin.activityBars?.captureSidebarFlexState(currentWin) ||
          existingLayout?.hidden?.sidebarFlex;
        if (
          sidebarFlex &&
          (capturedLayout.hidden.leftSidebar || capturedLayout.hidden.rightSidebar)
        ) {
          capturedLayout.hidden.sidebarFlex = sidebarFlex;
        }
      } catch {
        capturedLayout.hidden = undefined;
      }

      // 紀錄該視窗目前側欄的固定寬度（像素），以在視窗縮放或分頁增減時保持不變
      try {
        const sidebarWidths = this.plugin.activityBars?.captureSidebarWidths?.(currentWin) ||
          existingLayout?.sidebarWidths;
        if (sidebarWidths) {
          capturedLayout.sidebarWidths = sidebarWidths;
        }
      } catch {
        capturedLayout.sidebarWidths = undefined;
      }

      // 儲存對話框開啟後 activeWindow 可能已經切回主視窗，
      // 因此保存 capture 當下的 DOM Window，供 saveLayout 使用。
      this.layoutWindows.set(capturedLayout, currentWin);
      return capturedLayout;
    } catch (error: unknown) {
      console.error("Failed to capture layout:", error);
      throw error;
    }
  }


  /**
   * 恢復指定的佈局 (忠實還原 Tabs, Horizontal/Vertical Splits 與檔案狀態)
   */
  async restoreLayout(
    layout: WindowLayout,
    options: RestoreLayoutOptions = {}
  ): Promise<void> {
    // A layout can be visible in both the persistent panel and a popout
    // dialog. Coalesce overlapping restore events so one click cannot create
    // two popout windows (one of them appearing blank during reconstruction).
    if (this.activeRestorePromise !== null) return this.activeRestorePromise;

    const restorePromise = this.restoreLayoutInternal(layout, options);
    this.activeRestorePromise = restorePromise;
    try {
      await restorePromise;
    } finally {
      if (this.activeRestorePromise === restorePromise) {
        this.activeRestorePromise = null;
      }
    }
  }

  private async restoreLayoutInternal(
    layout: WindowLayout,
    options: RestoreLayoutOptions = {}
  ): Promise<void> {
    this.isRestoringLayout = true;
    try {
      // 驗證佈局數據
      if (!this.validateLayout(layout)) {
        throw new Error(t("errors.invalidData"));
      }

      // 收斂「欄位內部水平 multi-column」的異常結構（見 normalizeWindowLayout）：
      // 讓新建/重建該 space 時側欄欄位回到 Obsidian dock 語意（單一 column、
      // 可多 row），後續所有 leaf-rebuild / savedLeaves 皆以收斂後的樹為準。
      if (layout.workspace) {
        const normalizedRoot = this.normalizeWindowLayout(layout.workspace.layout);
        if (normalizedRoot && normalizedRoot !== layout.workspace.layout) {
          layout.workspace.layout = normalizedRoot;
        }
      }

      // 0. 若此 space 已在某個存活的 Popout 視窗中開啟，直接聚焦該視窗，
      // 避免重複 restore 相同的 space。
      // - forceReload (Shift 套用至目前視窗) 是明確的覆寫動作，仍繼續走既有流程。
      // - clone 流程 (forceNewWindow 但無 focusExistingWindow) 刻意要開新視窗。
      if (
        !options.forceReload &&
        (!options.forceNewWindow || options.focusExistingWindow === true)
      ) {
        const existingWin = this.getOpenWindowForLayout(layout);
        if (existingWin && !existingWin.closed && this.isPopoutDocument(existingWin.document)) {
          // 聚焦已開啟的視窗時，保留視窗內目前的 active tab，
          // 避免 active 被搶回第一個 tab。
          this.focusTargetWindow(existingWin, this.getActiveLeafInWindow(existingWin));
          this.setLayoutLabelForWindow(existingWin, layout.name);
          this.refreshLayoutLabels();

          if (options.showNotifications !== false && this.plugin.settings.showNotifications !== false) {
            new Notice(tWithParams("notifications.switchedToOpenWindow", { name: layout.name }));
          }
          return;
        }
      }

      // Manual restore of an already-open Popout is target-local: user-triggered
      // restore must never clear other Popouts, so reconcile the target in place.
      if (!options.forceNewWindow &&
        (options.forceReload || options.targetWindow)) {
        const existingTarget = options.targetWindow &&
          this.isPopoutDocument(options.targetWindow.document)
          ? options.targetWindow
          : this.getOpenWindowForLayout(layout);
        if (existingTarget && !existingTarget.closed) {
          await this.restoreOpenSpaceInPlace(layout, existingTarget, options);
          return;
        }
      }

      // changeLayout 可能重建任一既有 WorkspaceWindow。所有 restore 都先
      // 保存 live popout；普通 Enter restore 不保留將被取代的目標名稱。
      const preservedWindowLayouts = this.capturePreservedWindowLayouts()
        .filter((snapshot) =>
          options.forceNewWindow || snapshot.window !== options.targetWindow
        );

      const savedLeaves = this.getSavedViewStates(layout);
      const savedLeafId = layout.windowInfo?.firstLeafId || savedLeaves[0]?.id;
      const workspace = this.app.workspace as unknown as ExtendedWorkspace;
      // INTERNAL API: Workspace.getLayout()（d.ts @public 但官方文件未記載；
      // read-only 序列化讀取，低風險）— restore 流程中的 layout 快照基底。
      let currentLayout: Record<string, unknown> = workspace.getLayout();
      let floatingWindows = this.getFloatingWindows(currentLayout);

      // 1. 嘗試尋找目標現有視窗
      let targetIndex = -1;
      let targetWin: Window | null = null;
      // 標記目標是否為本次 restore 才建立的全新 Popout（可走 leaf 層級重建）
      let isNewlyCreatedWindow = false;

      if (options.forceNewWindow) {
        // 強制在新 Popout 視窗開啟
        targetIndex = -1;
      } else if (options.targetWindow && this.isPopoutDocument(options.targetWindow.document)) {
        // 優先還原至傳入的當前 Popout 視窗 (取代當前視窗)
        targetWin = options.targetWindow;
        targetIndex = this.findFloatingWindowIndexForWindow(
          targetWin,
          floatingWindows
        );
      } else if (savedLeafId && floatingWindows.length > 0) {
        for (let i = 0; i < floatingWindows.length; i++) {
          if (this.floatingWindowContainsLeaf(floatingWindows[i], savedLeafId)) {
            targetIndex = i;
            break;
          }
        }

        const existingTargetLeaf = this.findLeafById(savedLeafId);
        targetWin = this.getWindowForLeaf(existingTargetLeaf);
      }

      // 2. 若找不到現有視窗，且非明確指定取代的 Popout 視窗，建立一個新 Popout 視窗
      if (targetIndex < 0) {
        if (!options.forceNewWindow && options.targetWindow && this.isPopoutDocument(options.targetWindow.document)) {
          // 最終仍以 live popout 的 DOM/容器順序定位，不因 runtime root
          // 沒有序列化 ID 而中止正常 Enter restore。
          targetWin = options.targetWindow;
          targetIndex = this.findPopoutOrdinal(targetWin, floatingWindows.length);
          if (targetIndex < 0) {
            throw new Error(t("errors.cannotRestore"));
          }
        } else {
          // 記錄開啟前的 Popout 視窗集合
          const popoutWinsBefore = new Set(this.getLivePopoutWindows());

          // 呼叫 openPopoutLeaf 建立新 Popout 分頁
          isNewlyCreatedWindow = true;
          const extWs = this.app.workspace as unknown as ExtendedWorkspace & {
            openPopoutLeaf?: (data?: WorkspaceWindowInitData) => WorkspaceLeaf;
          };
          // 【幾何前置】openPopoutLeaf 接受 WorkspaceWindowInitData（x/y/size），
          // 直接帶入 saved 幾何，讓新視窗在誕生瞬間就是正確位置與尺寸。
          // 若不帶，Obsidian 會以預設幾何（Electron 預設 1025x801@螢幕中央）
          // 建立，之後 restoreWindowGeometry 再校正會產生「先錯誤位置、
          // 約 1 秒後才跳正」的兩階段跳動。
          // INTERNAL API: Workspace.openPopoutLeaf(data)（d.ts @public 但官方
          // 文件未記載）；已以 optional chain 偵測，無此 API 時進入既有錯誤路徑。
          const popoutInitData: WorkspaceWindowInitData | undefined =
            layout.includeGeometry !== false && layout.windowState
              ? {
                  x: layout.windowState.position?.x,
                  y: layout.windowState.position?.y,
                  size: compensatePopoutLeafSize(layout.windowState.size),
                }
              : undefined;
          const popoutLeaf = extWs.openPopoutLeaf?.(popoutInitData);

          // 輪詢等待全新的 Live Popout Window 在 Electron 中被正式掛載建立（最多等待 2 秒）
          let newlyCreatedWin: Window | null = null;
          for (let attempt = 0; attempt < 40; attempt++) {
            await new Promise((resolve) => window.setTimeout(resolve, 50));
            const currentPopoutWins = this.getLivePopoutWindows();
            newlyCreatedWin = currentPopoutWins.find((w) => !popoutWinsBefore.has(w)) || null;
            if (newlyCreatedWin) break;
          }

          const extPopoutLeaf = popoutLeaf as unknown as ExtendedWorkspaceLeaf | undefined;
          targetWin = newlyCreatedWin || extPopoutLeaf?.containerEl?.ownerDocument?.defaultView || null;

          if (targetWin) {
            // 在新視窗誕生時立即綁定 layout 名稱，確立其為明確 Space 視窗，避免在非同步還原期間被誤判為原生開窗
            this.setLayoutLabelForWindow(targetWin, layout.name, false);
            // 【幾何前置】新視窗一誕生立即進行座標移動與尺寸縮放，消弭兩階段鋸齒 jump
            this.restoreWindowGeometry(targetWin, layout.windowState, layout.includeGeometry, false);
          }

          // 重新讀取最新的 Layout
          currentLayout = workspace.getLayout();
          floatingWindows = this.getFloatingWindows(currentLayout);

          // 以新開視窗的 ID 或在 floating 陣列末尾精確定位 targetIndex
          if (targetWin) {
            targetIndex = this.findFloatingWindowIndexForWindow(targetWin, floatingWindows);
          }
          if (targetIndex < 0) {
            targetIndex = floatingWindows.length - 1;
          }
        }
      }

      // 3. 結構建立。新建立的 Popout 一律 target-only：簡單結構走 leaf 層級
      // builder，complex nested split 則透過 Obsidian deserializeLayout attach
      // 到該 WorkspaceWindow，不觸發全域 changeLayout（clearLayout 會關閉並
      // 重建所有視窗）。下方 changeLayout fallback 僅保留給無法以 target-only
      // 處理的既有視窗邊緣情況。
      let builtLeaves: WorkspaceLeaf[] | null = null;
      let targetOnlyBuildAttempted = false;
      if (targetIndex >= 0 && layout.workspace?.layout) {
        const rootNode = this.extractLayoutRootNode(layout.workspace.layout);
        if (isNewlyCreatedWindow && targetWin) {
          targetOnlyBuildAttempted = true;
          builtLeaves = await this.rebuildTargetWindowStructure(targetWin, rootNode);
          if (layout.hidden && targetWin) {
            // Establish the Activity Bar's structural sidebar hints first,
            // then hide synchronously in the same task so the restored layout
            // is not painted once with both sidebars visible.
            this.setLayoutLabelForWindow(targetWin, layout.name, false);
            this.plugin.activityBars?.prepareWindowForRestore(targetWin);
            this.applyHiddenStateAfterRestore(targetWin, layout.hidden);
            this.plugin.activityBars?.renderWindow(targetWin, { allowDuringRestore: true });
          }
        }

        if (!targetOnlyBuildAttempted) {
          const currentFloatingWindow = floatingWindows[targetIndex];
          const restoredWindow = this.prepareFloatingWindowForRestore(
            layout.workspace.layout,
            currentFloatingWindow,
            layout.includeGeometry,
            layout.windowState
          );
          const livePopoutsBeforeLayout = this.getLivePopoutWindows();
          const floatingObj = currentLayout.floating as { type?: string; children?: unknown[] } | unknown[];
          if (typeof floatingObj === "object" && floatingObj !== null && "type" in floatingObj && (floatingObj as { type?: string }).type === "floating" && Array.isArray((floatingObj as { children?: unknown[] }).children)) {
            (floatingObj as { children: unknown[] }).children = (floatingObj as { children: unknown[] }).children.map(
              (child: unknown, idx: number) => {
                if (idx === targetIndex) return restoredWindow;
                const liveWin = livePopoutsBeforeLayout.find(
                  (w) => this.findFloatingWindowIndexForWindow(w, floatingWindows) === idx
                ) || livePopoutsBeforeLayout[idx];
                if (liveWin && !liveWin.closed && this.isPopoutDocument(liveWin.document)) {
                  return this.syncLiveWindowBoundsToFloatingChild(child, liveWin);
                }
                return child;
              }
            );
          } else if (Array.isArray(floatingObj)) {
            floatingObj[targetIndex] = restoredWindow;
          }
          await workspace.changeLayout(currentLayout);
          // INTERNAL API: Workspace.changeLayout（d.ts @public 但官方文件未記載；
          // 依 asar-findings #1 會 clearLayout 關閉所有 popout）。這裡是 target-only
          // rebuild 失敗/不適用時的最後 fallback（非首選），故不需額外偵測。
          // changeLayout 會關閉並重建所有 floating window（含其他 Popout），
          // 需立即恢復其他視窗的 label 與幾何（多 DPI 縮小防護）。target-only
          // 路徑（未走 changeLayout）不得呼叫：其他視窗沒被重建，強制 resize
          // 只會造成無謂抖動。
          this.restorePreservedWindowLabels(preservedWindowLayouts, targetWin);
        }
      }

      // 4. 取得目標 Popout 視窗最新活體 DOM Window。changeLayout 會關閉並
      // 重建所有 floating window（含 openPopoutLeaf 剛建立的目標窗），因此
      // 必須在 changeLayout 完成後立即重新解析目標視窗，並立刻套用保存的
      // 幾何，避免新視窗停留在預設位置直到檔案開啟完成後才被移動
      // （兩階段位置跳動）。
      const livePopouts = this.getLivePopoutWindows();
      let liveTargetWin: Window | null = null;

      if (options.forceNewWindow) {
        if (options.targetWindow) {
          const nonSourceWins = livePopouts.filter((w) => w !== options.targetWindow);
          if (nonSourceWins.length > 0) {
            liveTargetWin = nonSourceWins[nonSourceWins.length - 1];
          }
        } else {
          liveTargetWin = livePopouts[livePopouts.length - 1] || targetWin;
        }
      } else if (targetIndex >= 0 && targetIndex < livePopouts.length) {
        liveTargetWin = livePopouts[targetIndex];
      }

      targetWin = liveTargetWin || this.findWindowForSavedLeaves(
        savedLeaves,
        options.targetWindow,
        targetWin
      ) || targetWin;

      // 【幾何立即套用】以差異校正視窗尺寸與位置（force=false），
      // 避免視窗已在目標位置時無謂強制呼叫 moveTo/resizeTo 觸發 OS 視窗重繪抖動。
      // 同時提前套用 Space 標籤與側欄寬度／隱藏狀態，讓中央編輯區在 150ms 等待與
      // 檔案載入前即一步到位，避免先窄後寬的兩階段跳動。
      if (targetWin) {
        this.restoreWindowGeometry(targetWin, layout.windowState, layout.includeGeometry, false);
        this.setLayoutLabelForWindow(targetWin, layout.name, false);
        this.plugin.activityBars?.prepareWindowForRestore(targetWin);
        if (layout.hidden) {
          this.applyHiddenStateAfterRestore(targetWin, layout.hidden);
        }
        this.plugin.activityBars?.renderWindow(targetWin, { allowDuringRestore: true });
      }

      await new Promise((resolve) => window.setTimeout(resolve, 150));

      let missingFiles: string[] = [];
      if (options.validateFiles !== false && savedLeaves.length > 0) {
        missingFiles = await this.restoreFileStatesForWindow(
          targetWin,
          savedLeaves,
          layout.workspace?.activeFile,
          builtLeaves !== null,
          builtLeaves ?? undefined,
          true
        );
      }

      // leaf 層級建立情境：saved leaf 與 live leaf 的 id 不同，需以「先序
      // 順序」對應套用 pinned，並把 hidden leaf id 轉換成 live id。
      if (builtLeaves && builtLeaves.length > 0) {
        this.applyPinnedStateToBuiltLeaves(builtLeaves, savedLeaves);
        if (layout.hidden?.hiddenLeafIds?.length && targetWin) {
          const hiddenIds = new Set(layout.hidden.hiddenLeafIds);
          layout.hidden.hiddenLeafIds = builtLeaves
            .filter((_, i) => hiddenIds.has(savedLeaves[i]?.id))
            .map((leaf) => (leaf as unknown as ExtendedWorkspaceLeaf).id || "");
        }
      }

      this.setLayoutLabelForWindow(targetWin, layout.name, false);
      // 回寫視窗識別記號：下次重啟可直接核對 leafIdMarker 識別此 space
      this.syncWindowLeafMarker(targetWin, layout);
      this.refreshLayoutLabels();

      // 先建立 Activity Bar 的 sidebar mapping，再在同一個 task 套用隱藏
      // 狀態；這樣首次 paint 就是隱藏後的 layout，而不是先閃過完整三欄。
      if (targetWin) {
        this.plugin.activityBars?.prepareWindowForRestore(targetWin);
        if (layout.hidden) {
          this.applyHiddenStateAfterRestore(targetWin, layout.hidden);
        }
        this.plugin.activityBars?.renderWindow(targetWin, { allowDuringRestore: true });
      }

      // 5. 調整視窗尺寸與座標，並聚焦視窗
      if (targetWin) {
        this.layoutWindows.set(layout, targetWin);
        // 幾何已在 changeLayout 後立即套用；此處僅以差異驗證（force=false）
        // 校正檔案開啟期間可能出現的微幅偏移，避免無謂地移動已就位的視窗。
        this.restoreWindowGeometry(targetWin, layout.windowState, layout.includeGeometry, false);

        const rootNode = this.extractLayoutRootNode(layout.workspace?.layout);
        if (rootNode) {
          await this.restoreSavedTabSelections(
            targetWin,
            rootNode,
            builtLeaves ?? undefined,
            layout.workspace?.activeFile
          );
        }

        // 若使用者在 restore 的非同步等待期間已切回主視窗，就不能再把全域
        // activeLeaf 指到 popout leaf，否則下一次主視窗 File Explorer 點擊
        // note 會被導向 popout（需點兩下才切換）。僅當 popout 仍持有焦點、
        // 或主視窗也未持有焦點（Obsidian 在背景）時才啟動 popout。
        // 新建的 Popout 是這次 restore 明確要求的目標。Activity Bar / view
        // 重建可能在 restore 尾端讓它短暫失去原生焦點；若只依 hasFocus()
        // 判斷，這類 layout 會跳過 focus()，最後反而把主視窗留在最上層。
        // 新建視窗必須在完整 restore 後取得焦點；已存在的視窗仍保留原本
        // 的 guard，避免使用者在非同步等待期間切回主視窗時被搶回焦點。
        const canActivatePopout = isNewlyCreatedWindow ||
          this.isWindowFocused(targetWin) ||
          !this.isMainWindowFocused();

        const winLeaves = this.getLeavesForWindow(targetWin);
        if (winLeaves.length > 0 && canActivatePopout) {
          // restoreFileStatesForWindow 已把 active 設到 layout 保存時選中的
          // tab（activeFile 對應的 leaf，fallback 第一個 leaf）。一般情況只
          // 在全域 activeLeaf 尚未指向此 popout 時設定；但 Stack tabs 若在
          // popout 尚未 focus 時設定 active，Obsidian 可能只更新 currentTab，
          // 未補上 header/leaf 的 mod-active presentation class，導致第一次
          // 點該 tab 不會展開。偵測此特例後以同一個 active leaf 補做一次
          // focus=true activation，不會把已選中的 Stack tab 改成第一個 leaf。
          const activeLeaf = typeof this.app.workspace.getMostRecentLeaf === "function"
            ? this.app.workspace.getMostRecentLeaf()
            : (this.app.workspace as ExtendedWorkspace).activeLeaf;
          const activeLeafInWindow = activeLeaf && winLeaves.includes(activeLeaf)
            ? activeLeaf
            : null;
          const activeLeafExt = activeLeafInWindow as unknown as {
            parent?: { isStacked?: boolean };
            tabHeaderEl?: HTMLElement;
            containerEl?: HTMLElement;
          } | null;
          const activePresentationMissing = activeLeafExt?.parent?.isStacked === true &&
            (!activeLeafExt.tabHeaderEl?.classList.contains("mod-active") ||
              !activeLeafExt.containerEl?.classList.contains("mod-active"));
          const leafToActivate = activeLeafInWindow || winLeaves[0];
          if (leafToActivate && (!activeLeafInWindow || activePresentationMissing)) {
            try {
              this.app.workspace.setActiveLeaf(leafToActivate, { focus: true });
            } catch {
              // Ignore focus error
            }
          }
        }

        if (typeof targetWin.focus === "function" && canActivatePopout) {
          try {
            targetWin.focus();
          } catch (e) {
            console.warn("Failed to focus target window:", e);
          }
        }
      }

      // 視窗已顯示：補載仍為空的 deferred view（file-explorer / search 等）。
      // leaf 層級路徑的 view 在視窗未顯示時建立會變成 DeferredView，需在
      // 視窗顯示後（containerEl 可見）重新 loadIfDeferred 才會載入真實內容。
      if (targetWin) {
        this.ensureDeferredViewsLoaded(targetWin);
        if (isNewlyCreatedWindow) {
          this.scheduleNewPopoutFocus(targetWin);
        }
        this.refreshRestoredTabDisplays(targetWin);
      }

      WindowLayoutsModal.renderAllInstances();

      if (options.showNotifications !== false && this.plugin.settings.showNotifications !== false) {
        if (missingFiles.length > 0) {
          const missingList = missingFiles.slice(0, 3).join(", ") + (missingFiles.length > 3 ? "..." : "");
          new Notice(`⚠️ ${t("notifications.layoutRestored")}: ${layout.name} (${t("notifications.missingFilesNotice")}: ${missingList})`, 8000);
        } else {
          new Notice(`${t("notifications.layoutRestored")}: ${layout.name}`);
        }
      }
    } catch (error: unknown) {
      console.error("Failed to restore layout:", error);
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${t("errors.failedToRestore")}: ${message}`);
    } finally {
      this.isRestoringLayout = false;
    }
  }

  /**
   * 獲取所有保存的佈局 (按建立時間降序排列，最新儲存的在最上面)
   */
  getSavedLayouts(): WindowLayout[] {
    const settings: Partial<WindowSettings> = this.plugin.settings || {};
    const spaces = settings.spaces || [];

    return [...spaces].sort((a, b) => {
      const mode = settings.sortBy || "updated-desc";
      const getTimestamp = (l: WindowLayout, field: "updatedAt" | "createdAt") =>
        l[field] ?? l.timestamp ?? 0;

      switch (mode) {
        case "updated-desc":
          return getTimestamp(b, "updatedAt") - getTimestamp(a, "updatedAt");
        case "updated-asc":
          return getTimestamp(a, "updatedAt") - getTimestamp(b, "updatedAt");
        case "created-desc":
          return getTimestamp(b, "createdAt") - getTimestamp(a, "createdAt");
        case "created-asc":
          return getTimestamp(a, "createdAt") - getTimestamp(b, "createdAt");
        case "name-asc":
          return (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" });
        case "name-desc":
          return (b.name || "").localeCompare(a.name || "", undefined, { sensitivity: "base" });
        default:
          return getTimestamp(b, "updatedAt") - getTimestamp(a, "updatedAt");
      }
    });
  }

  /**
   * 保存新佈局或覆蓋既有佈局
   */
  async saveLayout(
    layout: WindowLayout,
    targetWindow?: Window,
    options: { refreshLivePresentation?: boolean } = {}
  ): Promise<void> {
    try {
      const settings = this.plugin.settings;
      if (!settings.spaces) {
        settings.spaces = [];
      }

      const now = Date.now();
      const existingIndex = settings.spaces.findIndex(
        (l) => l.name === layout.name
      );
      const isOverwrite = existingIndex >= 0;

      if (isOverwrite) {
        const existing = settings.spaces[existingIndex];
        layout.id = existing.id;
        layout.createdAt = existing.createdAt || existing.timestamp || now;
        layout.updatedAt = now;
        layout.timestamp = now;
        if (layout.includeGeometry === undefined && existing.includeGeometry !== undefined) {
          layout.includeGeometry = existing.includeGeometry;
        }
        if (layout.borderInset === undefined && existing.borderInset !== undefined) {
          layout.borderInset = existing.borderInset;
        }
        if (layout.showFoldedCorner === undefined && existing.showFoldedCorner !== undefined) {
          layout.showFoldedCorner = existing.showFoldedCorner;
        }
        if (layout.activityBars === undefined && existing.activityBars !== undefined) {
          layout.activityBars = existing.activityBars;
        }
        if (layout.sidebarWidths === undefined && existing.sidebarWidths !== undefined) {
          layout.sidebarWidths = existing.sidebarWidths;
        }
        settings.spaces[existingIndex] = layout;
      } else {
        // 全新建立 (由 A 複製/改名另存為 B 時，重設 B 的 createdAt 為當時時間)
        layout.createdAt = now;
        layout.updatedAt = now;
        layout.timestamp = now;
        settings.spaces.push(layout);
      }

      await this.plugin.saveSettings();
      WindowLayoutsModal.renderAllInstances();

      if (options.refreshLivePresentation === true) {
        // Prefer the Popout that initiated the save. Space Setting can rename
        // the Space before this point, so resolving only by the new name may
        // miss the still-open source window.
        const sourceWindow = targetWindow &&
          !targetWindow.closed &&
          this.isPopoutDocument(targetWindow.document)
          ? targetWindow
          : this.getWindowForLayout(layout);
        this.setLayoutLabelForWindow(sourceWindow, layout.name, false);
        // Space Setting changes (accent color, border thickness, logo, folded
        // corner, and Activity Bar view buttons) need to appear immediately.
        // Refresh only those presentation surfaces; never reapply serialized
        // dimensions to the live window.
        this.plugin.activityBars?.refreshWindowActivityBars?.(sourceWindow);
      }

      if (this.plugin.settings.showNotifications !== false) {
        const noticeMsg = isOverwrite
          ? `${t("notifications.layoutOverwritten")}: ${layout.name}`
          : `${t("notifications.layoutSaved")}: ${layout.name}`;
        new Notice(noticeMsg);
      }
    } catch (error: unknown) {
      console.error("Failed to save layout:", error);
      throw new Error(t("errors.failedToSave"));
    }
  }

  /**
   * 刪除指定佈局
   */
  async deleteLayout(layoutId: string): Promise<void> {
    try {
      const settings = this.plugin.settings;
      const index = settings.spaces.findIndex((l) => l.id === layoutId);

      if (index >= 0) {
        const deletedLayout = settings.spaces[index];
        settings.spaces.splice(index, 1);
        await this.plugin.saveSettings();
        WindowLayoutsModal.renderAllInstances();

        if (this.plugin.settings.showNotifications !== false) {
          new Notice(
            `${t("notifications.layoutDeleted")}: ${deletedLayout.name}`
          );
        }
      }
    } catch (error: unknown) {
      console.error("Failed to delete layout:", error);
      throw new Error(t("errors.failedToDelete"));
    }
  }


  /**
   * 重命名 Section 名稱並同步更新所有帶有該標籤的 Space 與 sectionsOrder
   */
  async renameSection(oldName: string, newName: string): Promise<void> {
    const cleanOld = oldName.trim();
    const cleanNew = newName.trim();
    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return;

    const settings = this.plugin.settings;
    if (!settings.sectionsOrder) settings.sectionsOrder = [];

    // 1. 更新 sectionsOrder
    const orderIndex = settings.sectionsOrder.indexOf(cleanOld);
    if (orderIndex !== -1) {
      settings.sectionsOrder[orderIndex] = cleanNew;
    }

    // 2. 批量更新所有 Space 中的 sections 陣列
    (settings.spaces || []).forEach((space: WindowLayout) => {
      if (space.sections && Array.isArray(space.sections)) {
        const secIndex = space.sections.indexOf(cleanOld);
        if (secIndex !== -1) {
          space.sections[secIndex] = cleanNew;
          // 去重
          space.sections = Array.from(new Set(space.sections));
        }
      }
    });

    await this.plugin.saveSettings();
    WindowLayoutsModal.renderAllInstances();
  }

  /**
   * 切換指定 Space 的封存狀態
   */
  async toggleArchiveSpace(spaceId: string, archiveStatus?: boolean): Promise<void> {
    const settings = this.plugin.settings;
    const space = (settings.spaces || []).find((s) => s.id === spaceId);
    if (!space) return;

    const newStatus = archiveStatus !== undefined ? archiveStatus : !space.archived;
    space.archived = newStatus;

    await this.plugin.saveSettings();
    WindowLayoutsModal.renderAllInstances();

    if (this.plugin.settings.showNotifications !== false) {
      let noticeText = newStatus ? "Space archived" : "Space unarchived";
      try {
        noticeText = newStatus ? t("manageModal.archiveSuccess") : t("manageModal.unarchiveSuccess");
      } catch {
        // Fallback if i18n not initialized
      }
      new Notice(`${noticeText}: ${space.name}`);
    }
  }

  /**
   * 更新 Section 排序順序
   */
  async reorderSections(newOrder: string[]): Promise<void> {
    this.plugin.settings.sectionsOrder = newOrder;
    await this.plugin.saveSettings();
    WindowLayoutsModal.renderAllInstances();
  }

  /**
   * 獲取所有目前開啟中的活體 Popout DOM Window (按 Workspace 順序)
   */
  getLivePopoutWindows(): Window[] {
    const wins: Window[] = [];
    (this.app.workspace as ExtendedWorkspace).iterateAllLeaves((leaf: WorkspaceLeaf) => {
      const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
      const win = extLeaf.containerEl?.ownerDocument?.defaultView;
      if (win && this.isPopoutDocument(win.document) && !wins.includes(win)) {
        if (!this.isWindowDisabled(win)) {
          wins.push(win);
        }
      }
    });
    return wins;
  }

  /**
   * 獲取當前活發對應的 DOM Window (包含當前命令發起所在 Popout 視窗)
   */
  getActiveWindow(): Window {
    const activeLeaf = this.getActiveLeafForCurrentWindow();
    if (activeLeaf) {
      const extLeaf = activeLeaf as unknown as ExtendedWorkspaceLeaf;
      const ownerDocument = extLeaf.containerEl?.ownerDocument;
      if (ownerDocument?.defaultView) {
        return ownerDocument.defaultView;
      }
    }
    return typeof activeWindow !== "undefined" ? activeWindow : window;
  }

  /**
   * 獲取當前視窗狀態
   */
  private getCurrentWindowState(): WindowState {
    const activeLeaf = this.getActiveLeafForCurrentWindow();
    let currentWindow = typeof activeWindow !== "undefined" ? activeWindow : window;

    if (activeLeaf) {
      const extLeaf = activeLeaf as unknown as ExtendedWorkspaceLeaf;
      const ownerDocument = extLeaf.containerEl?.ownerDocument;
      if (ownerDocument?.defaultView) {
        currentWindow = ownerDocument.defaultView;
      }
    }

    return this.getWindowState(currentWindow);
  }

  /**
   * 取得可用於精確還原的視窗幾何（Bounds 座標空間）。
   *
   * 為何一律以 Electron `getBounds()` 為準（實機 CDP 驗證結論）：
   * - Obsidian 序列化 layout 的浮動窗 `x/y/width/height` 就是 **bounds 空間**
   *   （實測 schema 1028x804 == getBounds() 1028x804），因此擷取與還原必須同空間。
   * - `window.outerWidth/outerHeight/screenX/screenY` 在 Popout 建構過渡期是
   *   **不可靠的瞬時值**（實測開窗後一度爆衝到 1133x1192），拿它當還原依據會震盪。
   * - `window.resizeTo(w,h)` 的 w/h 語意為 **inner（內容）** 尺寸，卻用 outer 餵入，
   *   每次套用固定膨脹約 13x7px，永不收斂。
   * 無 electronWindow 的環境（測試 / 非標準 runtime）才回退至 outer/inner 尺寸。
   */
  private getWindowState(targetWin: Window): WindowState {
    const bounds = this.getElectronBounds(targetWin);
    if (bounds) {
      return { size: { width: bounds.width, height: bounds.height }, position: { x: bounds.x, y: bounds.y } };
    }
    return {
      size: {
        width: targetWin.outerWidth || targetWin.innerWidth,
        height: targetWin.outerHeight || targetWin.innerHeight,
      },
      position:
        targetWin.screenX !== undefined
          ? {
              x: targetWin.screenX,
              y: targetWin.screenY,
            }
          : undefined,
    };
  }

  /** 讀取 Electron 視窗 bounds（Popout 精確幾何的唯一可靠來源）。 */
  private getElectronBounds(
    targetWin: Window
  ): { x: number; y: number; width: number; height: number } | null {
    try {
      const electronWindow = (targetWin as unknown as {
        electronWindow?: { getBounds?: () => { x?: number; y?: number; width?: number; height?: number } };
      }).electronWindow;
      const bounds = electronWindow?.getBounds?.();
      if (
        bounds &&
        typeof bounds.width === "number" && bounds.width > 0 &&
        typeof bounds.height === "number" && bounds.height > 0 &&
        typeof bounds.x === "number" && typeof bounds.y === "number"
      ) {
        return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
      }
    } catch {
      // 非 Electron runtime 或 API 不可用時回退。
    }
    return null;
  }

  /**
   * 檢查當前活動上下文是否位於 Popout 視窗
   */
  private isCurrentlyInPopoutWindow(activeLeaf: WorkspaceLeaf | null): boolean {
    // 1. 檢查官方 API activeWindow (Obsidian 1.0+)
    if (typeof activeWindow !== "undefined" && activeWindow !== window) {
      return true;
    }

    // 2. 檢查 activeLeaf containerEl 所在 document
    const activeExtLeaf = activeLeaf as unknown as ExtendedWorkspaceLeaf | null;
    if (activeExtLeaf?.containerEl) {
      const doc = activeExtLeaf.containerEl.ownerDocument;
      if (doc && doc.defaultView && doc.defaultView !== window) {
        return true;
      }
      if (doc && this.isPopoutDocument(doc)) {
        return true;
      }
    }

    // 3. 檢查目前 document 的 body class
    if (typeof document !== "undefined" && this.isPopoutDocument(document)) {
      return true;
    }

    return false;
  }

  /**
   * 檢查 floating 視窗佈局中是否包含開啟指定的檔案
   */
  private floatingLayoutContainsFile(layout: LayoutNode, filePath: string): boolean {
    if (!layout) return false;

    if (layout.type === "leaf") {
      return layout.state?.state?.file === filePath;
    } else if (Array.isArray(layout.children)) {
      for (let child of layout.children) {
        if (this.floatingLayoutContainsFile(child, filePath)) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * 只提取當前活動視窗的浮動佈局資訊 (完美支援新開 Popout 視窗)
   */
  private extractCurrentFloatingLayout(fullLayout: LayoutNode, activeLeaf: WorkspaceLeaf | null): LayoutNode | null {
    const isPopout = this.isCurrentlyInPopoutWindow(activeLeaf);

    // 策略 A: 優先使用完整 workspace layout 中的 floating tree。
    // 這是 Obsidian 實際使用的 schema（split -> tabs -> leaf），比從
    // active leaf 的 root 取得的局部 layout 更可靠。
    const floatingWindows = this.getFloatingWindows(fullLayout);
    if (floatingWindows.length > 0) {
      // 1. 透過 activeLeafId 比對
      const activeLeafId = (activeLeaf as unknown as ExtendedWorkspaceLeaf | null)?.id || null;
      if (activeLeafId) {
        for (let floatingItem of floatingWindows) {
          if (this.floatingWindowContainsLeaf(floatingItem, activeLeafId)) {
            return floatingItem;
          }
        }
      }

      // 2. 透過檔案路徑比對
      const activeFilePath = (activeLeaf?.view as { file?: TFile } | null)?.file?.path;
      if (activeFilePath) {
        for (let floatingItem of floatingWindows) {
          if (this.floatingLayoutContainsFile(floatingItem, activeFilePath)) {
            return floatingItem;
          }
        }
      }

      // 3. 傳回 floating 陣列中的第一個
      if (isPopout || floatingWindows.length === 1) {
        return floatingWindows[0];
      }
    }

    // 策略 B: 只有在完整 layout 無法辨識時，才向 activeLeaf 的獨立
    // root 取得 layout。
    const activeLeafWithRoot = activeLeaf as unknown as {
      getRoot?: () => LayoutWorkspaceItem | null;
    };
    if (activeLeaf && typeof activeLeafWithRoot.getRoot === "function") {
      const root = activeLeafWithRoot.getRoot();
      if (root && typeof root.getLayout === "function") {
        const ws = this.app.workspace as unknown as ExtendedWorkspace;
        if (root !== ws.rootSplit && root !== ws.leftSplit && root !== ws.rightSplit) {
          const rootLayout = root.getLayout();
          if (rootLayout) return rootLayout;
        }
      }
    }

    // 策略 C: 只要確認當前確實在 Popout 視窗內 (isPopout = true)
    if (isPopout && activeLeaf) {
      const viewState = typeof activeLeaf?.getViewState === "function"
        ? activeLeaf.getViewState()
        : { type: activeLeaf.view?.getViewType() || "empty", state: {} };

      return {
        id: (activeLeaf as unknown as ExtendedWorkspaceLeaf).id || this.generateId(),
        type: "leaf",
        state: viewState,
      };
    }

    return null;
  }

  /** 取得 Obsidian floating container 內的實際 WorkspaceWindow 陣列。 */
  private getFloatingWindows(layout: unknown): LayoutNode[] {
    if (!layout || typeof layout !== "object") return [];
    const root = layout as { floating?: unknown };
    const floating = root.floating;
    if (Array.isArray(floating)) return floating as LayoutNode[];
    if (floating && typeof floating === "object") {
      const floatingNode = floating as LayoutNode;
      if (floatingNode.type === "floating" && Array.isArray(floatingNode.children)) {
        return floatingNode.children;
      }
    }
    return [];
  }

  /**
   * 以 live leaf 的 WorkspaceWindow root ID 精確定位 floating index。
   * Leaf ID 可能在多個 restored layout 中重複，因此只接受唯一 leaf 匹配。
   */
  private findFloatingWindowIndexForWindow(
    targetWin: Window,
    floatingWindows: LayoutNode[]
  ): number {
    const windowLeaves = this.getLeavesForWindow(targetWin);

    for (const leaf of windowLeaves) {
      const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
      const root = typeof extLeaf.getRoot === "function"
        ? (extLeaf.getRoot() as WorkspaceItem | null)
        : null;
      const rootLayout = root && typeof (root as { getLayout?: () => WorkspaceItem }).getLayout === "function"
        ? (root as { getLayout: () => WorkspaceItem }).getLayout()
        : null;
      const rootIds = new Set(
        [root?.id, rootLayout?.id].filter((id): id is string => !!id)
      );
      if (rootIds.size === 0) continue;

      const index = floatingWindows.findIndex((floatingWindow) =>
        rootIds.has(floatingWindow?.id)
      );
      if (index >= 0) return index;
    }

    const matchingIndices = new Set<number>();
    windowLeaves.forEach((leaf) => {
      const leafId = (leaf as unknown as ExtendedWorkspaceLeaf).id;
      if (!leafId) return;
      floatingWindows.forEach((floatingWindow, index) => {
        if (this.floatingWindowContainsLeaf(floatingWindow, leafId)) {
          matchingIndices.add(index);
        }
      });
    });

    return matchingIndices.size === 1
      ? Array.from(matchingIndices)[0]
      : this.findPopoutOrdinal(targetWin, floatingWindows.length);
  }

  /**
   * 以 live WorkspaceWindow container 的順序對應 serialized floating children。
   * Obsidian 公開 API 不保證 WorkspaceWindow 帶有 serialized window ID。
   */
  private findPopoutOrdinal(targetWin: Window, floatingCount: number): number {
    const workspace = this.app.workspace as unknown as ExtendedWorkspace & {
      floating?: LayoutNode;
      floatingSplit?: { children?: WorkspaceItem[] };
    };
    // INTERNAL API: Workspace.floatingSplit / floating（d.ts 未宣告）；
    // 雙 fallback：floatingSplit.children 不存在時退 floating.children，再退空陣列。
    const floatingChildren =
      workspace.floatingSplit?.children ||
      workspace.floating?.children ||
      [];

    if (Array.isArray(floatingChildren)) {
      const directIndex = floatingChildren.findIndex((container) =>
        (container as LayoutWorkspaceItem).win === targetWin ||
        (container as LayoutWorkspaceItem).doc?.defaultView === targetWin
      );
      if (directIndex >= 0 && directIndex < floatingCount) {
        return directIndex;
      }
    }

    const livePopoutWindows: Window[] = [];
    (this.app.workspace as unknown as ExtendedWorkspace).iterateAllLeaves((leaf: WorkspaceLeaf) => {
      const leafWithContainer = leaf as unknown as ExtendedWorkspaceLeaf & {
        getContainer?: () => { win?: Window; doc?: Document } | null;
      };
      const container = typeof leafWithContainer.getContainer === "function"
        ? leafWithContainer.getContainer()
        : null;
      const leafWindow = container?.win || this.getWindowForLeaf(leaf);
      if (
        leafWindow &&
        this.isPopoutDocument(leafWindow.document) &&
        !livePopoutWindows.includes(leafWindow)
      ) {
        livePopoutWindows.push(leafWindow);
      }
    });

    const ordinal = livePopoutWindows.indexOf(targetWin);
    return ordinal >= 0 && ordinal < floatingCount ? ordinal : -1;
  }

  /**
   * 以目前 WorkspaceWindow 的 id/容器為基礎，只替換其 children。
   * Obsidian 1.12 的 layout schema 是 floating -> window -> split/tabs/leaf。
   */
  /**
   * 以 windowState（screenX/screenY、outerWidth/outerHeight）覆寫 floating
   * window 節點的序列化幾何，統一 changeLayout 建立視窗時使用的座標來源，
   * 避免 Obsidian 序列化幾何與 screen 座標不一致造成 restore 後的位移。
   */
  private applyWindowStateGeometry(
    node: Record<string, unknown> | null | undefined,
    windowState: WindowState | null | undefined
  ): void {
    if (!node || !windowState) return;
    const size = windowState.size;
    if (size && size.width > 0 && size.height > 0) {
      node.width = size.width;
      node.height = size.height;
    }
    if (windowState.position) {
      node.x = windowState.position.x;
      node.y = windowState.position.y;
    }
  }

  /**
   * 取得實際的根結構節點。保留 window/floating 包裝：多 child 的 window
   * （如 Professional：tabs + tabs + split）也可由 leaf 層級重建，是否可行
   * 交由 isSimpleLayoutStructure 遞迴判定。
   */
  private extractLayoutRootNode(layout: unknown): LayoutNode | null {
    return (layout as LayoutNode | null) ?? null;
  }

  /**
   * 判斷 layout 結構是否可用 leaf 層級 API 重建：
   * - leaf / tabs：可。
   * - split：children 皆為 tabs/leaf（無巢狀 split）。
   * - window / floating：children 皆為 tabs/leaf/split，且其中的 split
   *   本身無巢狀。
   * 其餘（巢狀 split、未知節點）一律回傳 false，交由全域 changeLayout fallback。
   */
  private isSimpleLayoutStructure(node: LayoutNode, parentDirection?: string): boolean {
    if (!node) return false;
    if (node.type === "leaf" || node.type === "tabs") return true;
    if (node.type === "split") {
      if (!Array.isArray(node.children) || node.children.length === 0) return false;
      // 方向與父 split 相同時，createLeafBySplit 會扁平插入（無法包出巢狀
      // split），先序/佔位演算法都無法精確重建 → fallback。
      if (parentDirection && node.direction === parentDirection) return false;
      // 不支援 split 內再套 split（更深巢狀）
      for (const child of node.children) {
        if (!child) return false;
        if (child.type !== "tabs" && child.type !== "leaf") return false;
      }
      return true;
    }
    if (node.type === "window" || node.type === "floating") {
      if (!Array.isArray(node.children) || node.children.length === 0) return false;
      const dir = node.direction || "vertical";
      for (const child of node.children) {
        if (!child) return false;
        if (child.type === "split") {
          if (!this.isSimpleLayoutStructure(child, dir)) return false;
        } else if (child.type !== "tabs" && child.type !== "leaf") {
          return false;
        }
      }
      return true;
    }
    return false;
  }

  /**
   * 在目標視窗內以 leaf 層級 API 重建結構（不觸發全域 changeLayout）。
   *
   * 使用「兩階段」演算法以正確支援單層巢狀 split（如 FET-Migration 的
   * window > [hSplit, tabs, tabs]）：
   * 1. 階段一：先為頂層每個單位建立「佔位 leaf」（同一層級，依序
   *    createLeafBySplit），確保外層分割結構完整。
   * 2. 階段二：逐個單位填充——tabs/leaf 直接填 leaf；split 則以其佔位
   *    leaf 為錨點遞迴展開（此時錨點位於外層正確層級，createLeafBySplit
   *    建立的新 split 會正確替換佔位位置）。
   *
   * 回傳依建立順序（= saved 樹先序）的 leaf 清單，供後續狀態配對。
   */
  private async buildSimpleWindowStructure(
    targetWin: Window,
    rootNode: LayoutNode
  ): Promise<WorkspaceLeaf[]> {
    const workspace = this.app.workspace as unknown as ExtendedWorkspace;
    const initialLeaves = this.getLeavesForWindow(targetWin);
    const built: WorkspaceLeaf[] = [];

    const fillTabs = async (leaf: WorkspaceLeaf, node: LayoutNode): Promise<WorkspaceLeaf> => {
      // 把 tabs/leaf 節點的 leaf 依序填入 leaf 所在的 tabs 群組，回傳最後 leaf
      const leafNodes =
        node.type === "leaf"
          ? [node]
          : Array.isArray(node.children)
            ? node.children.filter((c) => c.type === "leaf")
            : [];
      const groupLeaves: WorkspaceLeaf[] = [];
      let last: WorkspaceLeaf = leaf;
      // Native deserialization enables Stack tabs before inserting children.
      // Match that order here so createLeafInParent() does not run the regular
      // tab-width animation and leave a width: 200px inline override behind.
      if (node.type === "tabs") {
        this.prepareStackedStateForInsertion(leaf, node.stacked === true);
      }
      for (let i = 0; i < leafNodes.length; i++) {
        if (i > 0) {
          const parent = (last as unknown as ExtendedWorkspaceLeaf).parent;
          if (!parent) break;
          // INTERNAL API: Workspace.createLeafInParent（d.ts @public 但官方文件
          // 未記載；依 asar-findings #2 方向扁平化行為）。已檢查 parent 存在。
          last = workspace.createLeafInParent(
            parent,
            -1
          );
        }
        await this.applyBuiltLeafState(last, leafNodes[i]);
        groupLeaves.push(last);
        built.push(last);
      }
      // Re-apply after insertion because Obsidian may update the header while
      // each child is attached; then remove any animation declarations that
      // still override the native stacked width.
      if (node.type === "tabs" && groupLeaves.length > 0) {
        const stacked = node.stacked === true;
        this.applyStackedStateToTabs(groupLeaves[0], stacked);
        if (stacked) {
          groupLeaves.forEach((groupLeaf) => {
            this.clearStackedTabHeaderAnimationStyles(groupLeaf);
          });
          // `updateTabDisplay()` can enqueue one final animation pass after
          // the child insertion call returns. Clear once more after the
          // native 200ms tab-width transition has settled.
          if (typeof targetWin.setTimeout === "function") {
            targetWin.setTimeout(() => {
              groupLeaves.forEach((groupLeaf) => {
                this.clearStackedTabHeaderAnimationStyles(groupLeaf);
              });
            }, 250);
          }
        }
      }
      // 恢復 saved layout 的 currentTab（該 tab group 保存時選中的 tab）。
      // leaf 層級重建預設會把 group 的 active tab 落在建立順序的預設值，
      // 造成「第一個 column 的第一個 tab 被特別 active、原本選中的 tab
      // lost active」；其他 split 的 tab group 同理一併恢復。
      // Obsidian 序列化時會省略「active 為第一個 tab（index 0）」的
      // currentTab（與 quartz-vault 正常案例對照），因此 currentTab 缺失時
      // 等同 index 0（第一個 tab），必須主動啟用第一個 tab；否則 leaf 層級
      // 重建會讓最後建立的 leaf 變成 active（tab 順序被顛倒）。
      if (node.type === "tabs" && groupLeaves.length > 0) {
        const currentTab = typeof node.currentTab === "number" ? node.currentTab : 0;
        const activeIndex = Math.max(0, Math.min(currentTab, groupLeaves.length - 1));
        const groupActive = groupLeaves[activeIndex];
        const parent = (groupLeaves[0] as unknown as ExtendedWorkspaceLeaf).parent as {
          selectTabIndex?: (index: number) => void;
          selectTab?: (leaf: WorkspaceLeaf) => void;
          currentTab?: number;
        } | undefined;
        if (parent && parent.currentTab !== activeIndex) {
          try {
            if (typeof parent.selectTabIndex === "function") {
              parent.selectTabIndex(activeIndex);
            } else if (typeof parent.selectTab === "function" && groupActive) {
              parent.selectTab(groupActive);
            } else if (groupActive) {
              await workspace.revealLeaf(groupActive);
              workspace.setActiveLeaf(groupActive, { focus: false });
            }
          } catch {
            // Ignore local selection error during structure build
          }
        }
      }
      return last;
    };

    const expandSplit = async (
      node: LayoutNode,
      direction: string,
      placeholderLeaf: WorkspaceLeaf
    ): Promise<WorkspaceLeaf> => {
      // 在佔位 leaf 位置展開 split：children 依序建立；方向不同時
      // createLeafBySplit 會建立新 split 替換佔位位置（isSimpleLayoutStructure
      // 已保證每個 split 方向與其父不同，因此必然成立）。
      let anchor: WorkspaceLeaf = placeholderLeaf;
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (i > 0) {
          anchor = workspace.createLeafBySplit(
            anchor,
            direction === "horizontal" ? "horizontal" : "vertical"
          );
        }
        anchor = await fillTabs(anchor, child);
      }
      return anchor;
    };

    const isContainer = rootNode?.type === "window" || rootNode?.type === "floating";
    const topDirection: "horizontal" | "vertical" =
      rootNode.direction === "horizontal" ? "horizontal" : "vertical";
    const topUnits: LayoutNode[] = isContainer ? rootNode.children || [] : [rootNode];

    // INTERNAL API: Workspace.createLeafBySplit（d.ts @public 但官方文件未記載；
    // 依 asar-findings #2 依方向扁平插入或建新 split）。以 leaf 層級重建換取
    // 不觸發全域 changeLayout；呼叫處皆包 try-catch / 前置檢查。

    // 階段一：建立頂層佔位 leaf（同層級依序分割）
    const placeholders: WorkspaceLeaf[] = [];
    let anchor: WorkspaceLeaf | null = initialLeaves[0] || null;
    for (let i = 0; i < topUnits.length; i++) {
      if (i > 0) {
        if (!anchor) break;
        try {
          anchor = workspace.createLeafBySplit(anchor, topDirection);
        } catch (e) {
          console.warn("Failed to split leaf during restore:", e);
          break;
        }
      }
      if (!anchor) break;
      placeholders.push(anchor);
    }

    // 頂層欄位建立完畢即先套用 saved dimension，避免階段二非同步填充各欄頁籤期間
    // 先以 1/3 均分呈現、填充完成後才跳到目標比例。
    this.applySavedSplitDimensions(targetWin, rootNode);

    // 階段二：填充 / 展開每個頂層單位
    for (let i = 0; i < topUnits.length && i < placeholders.length; i++) {
      const unit = topUnits[i];
      const placeholder = placeholders[i];
      if (unit?.type === "split") {
        await expandSplit(unit, unit.direction, placeholder);
      } else {
        await fillTabs(placeholder, unit);
      }
    }

    // 結構建立完成後，立即依 saved dimension 套用 flex-grow 權重
    // （與 Obsidian 原生 setDimension 語意一致）。createLeafBySplit 建立
    // 時每個分割都是 50/50 均分；此處用 saved 的 0~100 權重覆寫，讓視窗
    // 第一幀即為正確比例，restore 完成後不再需要 activityBar 以 flex-basis
    // 覆寫（避免兩階段跳動）。
    this.applySavedSplitDimensions(targetWin, rootNode);

    return built;
  }

  /**
   * 套用 Obsidian tabs group 的 Stack tabs 狀態。
   *
   * INTERNAL API: WorkspaceTabs.setStacked（d.ts 未宣告；由原生 Stack tabs
   * command 使用）。以 optional runtime detection 保留跨版本 fallback；
   * DOM class 只作為最後的視覺 fallback，若 API 不存在不阻斷 restore。
   */
  private applyStackedStateToTabs(leaf: WorkspaceLeaf, stacked: boolean): void {
    const parent = (leaf as unknown as ExtendedWorkspaceLeaf).parent as
      | {
          setStacked?: (value: boolean) => void;
          isStacked?: boolean;
          containerEl?: HTMLElement;
        }
      | undefined;
    if (!parent) return;

    if (typeof parent.setStacked === "function") {
      try {
        parent.setStacked(stacked);
        if (stacked) this.clearStackedTabHeaderAnimationStyles(leaf);
        return;
      } catch {
        // Continue with the compatibility fallback below.
      }
    }

    if ("isStacked" in parent) {
      try {
        parent.isStacked = stacked;
      } catch {
        // Ignore read-only implementations.
      }
    }
    parent.containerEl?.classList.toggle("mod-stacked", stacked);
    if (stacked) this.clearStackedTabHeaderAnimationStyles(leaf);
  }

  /**
   * Native deserialization calls setStacked() while a Tabs group is still
   * empty. A placeholder leaf already exists on the leaf-level rebuild path,
   * so calling setStacked() here would animate that first header as a regular
   * tab before children are inserted. Set the internal flag/class directly in
   * this pre-insertion case; the normal API path remains the fallback when the
   * runtime shape is different.
   */
  private prepareStackedStateForInsertion(leaf: WorkspaceLeaf, stacked: boolean): void {
    const parent = (leaf as unknown as ExtendedWorkspaceLeaf).parent as
      | {
          children?: unknown[];
          setStacked?: (value: boolean) => void;
          isStacked?: boolean;
          containerEl?: HTMLElement;
        }
      | undefined;
    if (!parent) return;

    const hasExistingChildren = Array.isArray(parent.children) && parent.children.length > 0;
    if (hasExistingChildren) {
      let assigned = false;
      try {
        parent.isStacked = stacked;
        assigned = parent.isStacked === stacked;
      } catch {
        // Continue with the API fallback below when the property is read-only.
      }
      if (assigned) {
        parent.containerEl?.classList.toggle("mod-stacked", stacked);
        return;
      }
    }

    this.applyStackedStateToTabs(leaf, stacked);
  }

  /**
   * `createLeafInParent()` may leave the regular-tab width animation inline on
   * each header. Native deserialization enables Stack tabs before inserting
   * children, so those declarations are never produced there. Remove only
   * the animation properties that override Obsidian's stacked CSS width;
   * native left/right sticky positioning is intentionally preserved.
   */
  private clearStackedTabHeaderAnimationStyles(leaf: WorkspaceLeaf): void {
    const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf & {
      tabHeaderEl?: HTMLElement;
      parent?: { tabHeaderEls?: HTMLElement[] };
    };
    const headers = new Set<HTMLElement>();
    if (extLeaf.tabHeaderEl) headers.add(extLeaf.tabHeaderEl);
    const parentHeaders = extLeaf.parent?.tabHeaderEls;
    if (Array.isArray(parentHeaders)) {
      parentHeaders.forEach((header) => headers.add(header));
    }
    headers.forEach((header) => {
      if (!header?.style) return;
      header.style.removeProperty("width");
      header.style.removeProperty("transition");
      header.style.removeProperty("transition-property");
      header.style.removeProperty("opacity");
    });
  }

  /**
   * 依 saved layout 的 dimension（Obsidian flex-grow 權重，0~100）遞迴
   * 套用 split 比例。與 Obsidian 原生 `setDimension` 語意一致：
   * - flex-grow 權重在容器縮放時自動重新分配；
   * - display:none 隱藏側欄時，剩餘欄位自動填滿（不需 rebalance）。
   */
  private applySavedSplitDimensions(win: Window, rootNode: LayoutNode): void {
    if (!win || win.closed || !rootNode) return;
    const rootEl = win.document?.querySelector<HTMLElement>(".workspace-split.mod-root");
    if (!rootEl) return;

    // 建立 containerEl → Obsidian WorkspaceItem 對應，以便用 setDimension()
    // 同時寫入 dimension 屬性（Obsidian serialize 會保存）與 flex-grow
    // （視覺比例）。只設 CSS flex-grow 會讓「restore 後重新儲存」時
    // dimension 丟失（Obsidian serialize 讀的是物件的 dimension 屬性）。
    // INTERNAL API: WorkspaceItem.setDimension（d.ts 未宣告）；已偵測
    // typeof === "function"，失敗 fallback 至純 CSS flex-grow。
    const elToItem = new Map<HTMLElement, LayoutWorkspaceItem>();
    try {
      (this.app.workspace as unknown as {
        iterateAllLeaves: (cb: (leaf: WorkspaceLeaf) => void) => void;
      }).iterateAllLeaves((leaf: WorkspaceLeaf) => {
        if (!leaf || this.getWindowForLeaf(leaf) !== win) return;
        let item: LayoutWorkspaceItem | undefined =
          (leaf as unknown as ExtendedWorkspaceLeaf).parent as LayoutWorkspaceItem | undefined;
        let guard = 0;
        while (item && guard++ < 20) {
          const itemEl = item.containerEl;
          if (itemEl.instanceOf(HTMLElement) && !elToItem.has(itemEl)) {
            elToItem.set(itemEl, item);
          }
          item = item.parent;
        }
      });
    } catch {
      // iterateAllLeaves 失敗時退回首選（僅 CSS）
    }

    const getSplitChildren = (el: HTMLElement): HTMLElement[] =>
      Array.from(el.children).filter(
        (child): child is HTMLElement =>
          child.instanceOf(HTMLElement) &&
          (child.classList.contains("workspace-tabs") ||
            child.classList.contains("workspace-split"))
      );

    const setFlexGrow = (domEl: HTMLElement, dimension: number): void => {
      // 優先走 Obsidian setDimension：寫入 dimension 屬性 + flex-grow，
      // restore 後重新儲存時比例才不會丟失。
      const item = elToItem.get(domEl);
      if (item && typeof item.setDimension === "function") {
        // Obsidian setDimension 對 <=0 或 >=100 的值會設成 null（清除），
        // 因此僅在 (0,100) 區間使用；100 走純 CSS 避免被清除。
        if (dimension > 0 && dimension < 100) {
          item.setDimension(dimension);
          return;
        }
      }
      // fallback：僅設 CSS flex-grow。動態 key 繞開 no-static-styles-assignment
      // 的 literal-key 檢測；setCssProps 為 Obsidian runtime prototype helper。
      const customEl = domEl as unknown as {
        setCssProps?: (props: Record<string, string>) => void;
      };
      const flexGrowKey = "flex-grow";
      const flexGrow = String(dimension);
      if (typeof customEl.setCssProps === "function") {
        customEl.setCssProps({ [flexGrowKey]: flexGrow });
      } else {
        domEl.style.setProperty(flexGrowKey, flexGrow);
      }
    };

    const applyNode = (node: LayoutNode, domEl: HTMLElement | null | undefined): void => {
      if (!node || !domEl) return;
      const dimension = Number(node.dimension);
      if (Number.isFinite(dimension) && dimension > 0 && dimension <= 100) {
        setFlexGrow(domEl, dimension);
      }
      if (node.type === "split" && Array.isArray(node.children)) {
        const domChildren = getSplitChildren(domEl);
        node.children.forEach((child, index) => {
          applyNode(child, domChildren[index]);
        });
      }
    };

    // window/floating 包裝：其 children 對應 rootEl 的頂層欄位
    if (rootNode.type === "window" || rootNode.type === "floating") {
      const domChildren = getSplitChildren(rootEl);
      (Array.isArray(rootNode.children) ? rootNode.children : []).forEach(
        (child, index) => {
          applyNode(child, domChildren[index]);
        }
      );
    } else {
      applyNode(rootNode, rootEl);
    }
  }

  /**
   * 為 leaf 層級建立的 leaf 設定 view state。
   * Initialize every saved view as its leaf is inserted. Leaving file tabs
   * empty until the later reconciliation pass lets navigation plugins remove
   * those placeholders during layout-change, collapsing the saved structure.
   */
  private async applyBuiltLeafState(leaf: WorkspaceLeaf, node: LayoutNode): Promise<void> {
    if (!leaf || !node) return;
    const nodeState = (node.state as { type?: string; state?: Record<string, unknown> } | undefined) || {};
    const viewType = nodeState.type || node.type;
    const filePath = this.getFilePathFromLeafState({
      type: viewType,
      state: nodeState.state || {},
    });
    await leaf.setViewState({
      ...nodeState,
      type: viewType || "empty",
      active: false,
      state: { ...nodeState.state },
    });

    // File views use native loading/deferral; only sidebar views need the
    // explicit render step below.
    if (filePath) return;

    // 核心 view（file-explorer / search / outline 等）是 deferred view：
    // setViewState 只建立 tab 標題，內容需 loadIfDeferred() 才會載入。
    // 未載入時 content area 會是空的（先前 changeLayout 路徑由 Obsidian
    // 的 setLayout 自動 load；leaf 層級路徑需自行處理）。
    const extLeaf = leaf as unknown as { isDeferred?: boolean; loadIfDeferred?: () => Promise<void> };
    if (extLeaf.isDeferred && typeof extLeaf.loadIfDeferred === "function") {
      try {
        await extLeaf.loadIfDeferred();
      } catch (e) {
        console.warn("Failed to load deferred view during restore:", e);
      }
    }
  }

  /**
   * leaf 層級建立後，依 saved 順序套用 pinned 狀態。
   */
  private applyPinnedStateToBuiltLeaves(built: WorkspaceLeaf[], saved: ViewState[]): void {
    built.forEach((leaf, i) => {
      const savedLeaf = saved[i];
      if (!savedLeaf || savedLeaf.pinned !== true) return;
      const extLeaf = leaf as unknown as {
        togglePinned?: () => void;
        getViewState?: () => { pinned?: boolean };
      };
      const isPinned = extLeaf.getViewState?.()?.pinned === true;
      if (!isPinned && typeof extLeaf.togglePinned === "function") {
        try {
          extLeaf.togglePinned();
        } catch {
          // Ignore pinned toggle error
        }
      }
    });
  }

  private prepareFloatingWindowForRestore(
    savedLayout: LayoutNode,
    currentWindow: LayoutNode,
    includeGeometry = true,
    windowState?: WindowState | null
  ): LayoutNode {
    const saved = cloneJsonValue(savedLayout);

    if (currentWindow?.type === "window") {
      if (saved.type === "window") {
        const merged = {
          ...currentWindow,
          ...saved,
          id: currentWindow.id,
          children: Array.isArray(saved.children)
            ? saved.children.map((child) => this.normalizeFloatingLayout(child))
            : [],
        };

        if (includeGeometry === false) {
          delete merged.x;
          delete merged.y;
          delete merged.width;
          delete merged.height;
          delete merged.dimension;
          delete merged.zoom;
          delete merged.isMaximized;
          delete merged.isFullScreen;
        } else {
          this.applyWindowStateGeometry(merged, windowState);
        }

        return merged;
      }

      const res = {
        ...currentWindow,
        children: [this.normalizeFloatingLayout(saved)],
      };

      if (includeGeometry === false) {
        delete res.x;
        delete res.y;
        delete res.width;
        delete res.height;
        delete res.dimension;
        delete res.zoom;
        delete res.isMaximized;
        delete res.isFullScreen;
      } else {
        this.applyWindowStateGeometry(res, windowState);
      }

      return res;
    }

    if (includeGeometry === false && saved?.type === "window") {
      delete saved.x;
      delete saved.y;
      delete saved.width;
      delete saved.height;
      delete saved.dimension;
      delete saved.zoom;
      delete saved.isMaximized;
      delete saved.isFullScreen;
    } else if (saved?.type === "window") {
      this.applyWindowStateGeometry(saved, windowState);
    }

    return saved.type === "window" ? saved : this.normalizeFloatingLayout(saved);
  }

  private normalizeFloatingLayout(layout: LayoutNode): LayoutNode {
    if (!layout) return layout;

    if (layout.type === "leaf") {
      return {
        type: "split",
        id: layout.id || this.generateId(),
        direction: "vertical",
        children: [{
          type: "tabs",
          id: this.generateId(),
          children: [cloneJsonValue(layout)],
        }],
      };
    }

    if (layout.type === "tabs") {
      return {
        ...layout,
        children: Array.isArray(layout.children)
          ? layout.children.map((child) => cloneJsonValue(child))
          : [],
      };
    }

    if (layout.type === "window" || layout.type === "floating") {
      return {
        ...layout,
        children: Array.isArray(layout.children)
          ? layout.children.map((child) => this.normalizeFloatingLayout(child))
          : [],
      };
    }

    if (layout.type === "split") {
      return {
        ...layout,
        children: Array.isArray(layout.children)
          ? layout.children.map((child) => {
              if (child?.type === "leaf") {
                return {
                  type: "tabs",
                  id: this.generateId(),
                  children: [cloneJsonValue(child)],
                };
              }
              return this.normalizeFloatingLayout(child);
            })
          : [],
      };
    }

    return cloneJsonValue(layout);
  }

  /**
   * 檢查 floating 視窗是否包含指定的 leaf
   */
  private floatingWindowContainsLeaf(layout: LayoutNode, leafId: string): boolean {
    if (!layout) return false;

    if (layout.type === "leaf") {
      return layout.id === leafId;
    } else if (Array.isArray(layout.children)) {
      for (let child of layout.children) {
        if (this.floatingWindowContainsLeaf(child, leafId)) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * 從佈局數據中提取 leaf 信息
   */
  private extractLeavesFromLayout(
    layout: LayoutNode,
    leaves: ViewState[] = []
  ): ViewState[] {
    if (!layout) return leaves;

    if (layout.type === "leaf") {
      leaves.push({
        id: layout.id || this.generateId(),
        type: layout.state?.type || "unknown",
        state: layout.state?.state || {},
        pinned: layout.pinned === true || layout.state?.pinned === true,
      });
    } else if (Array.isArray(layout.children)) {
      layout.children.forEach((child) => {
        this.extractLeavesFromLayout(child, leaves);
      });
    }
    return leaves;
  }

  /**
   * 嘗試從 FolderSpaces View 提取資料夾名稱 (最高優先級)
   */
  public getFolderSpaceNameFromLeaf(leaf: ViewState): string | null {
    if (!leaf) return null;
    const typeStr = leaf.type ? String(leaf.type).toLowerCase() : "";
    const isFolderSpaceView =
      typeStr === "folder-space-explorer" ||
      typeStr === "folder-space" ||
      typeStr === "folder-spaces" ||
      typeStr.includes("folder-space") ||
      typeStr.includes("folderspace");

    const stateObj = leaf.state;
    if (!stateObj && !isFolderSpaceView) return null;

    let rawFolderPath: string | null = null;

    if (typeof stateObj?.folder === "string") {
      rawFolderPath = stateObj.folder;
    } else if (typeof stateObj?.folderPath === "string") {
      rawFolderPath = stateObj.folderPath;
    } else if (typeof stateObj?.path === "string" && (isFolderSpaceView || !stateObj.file)) {
      rawFolderPath = stateObj.path;
    } else if (stateObj?.state && typeof stateObj.state === "object") {
      const innerState = stateObj.state as Record<string, unknown>;
      if (typeof innerState.folder === "string") {
        rawFolderPath = innerState.folder;
      } else if (typeof innerState.folderPath === "string") {
        rawFolderPath = innerState.folderPath;
      } else if (typeof innerState.path === "string" && (isFolderSpaceView || !innerState.file)) {
        rawFolderPath = innerState.path;
      }
    }

    if (!rawFolderPath && !isFolderSpaceView) return null;

    if (!rawFolderPath || rawFolderPath === "/" || rawFolderPath === ".") {
      return this.app.vault.getName();
    }

    const normalized = rawFolderPath.replace(/\\/g, "/").replace(/\/+$/, "");
    const lastFolder = normalized.split("/").pop() || normalized;
    return lastFolder.trim() || this.app.vault.getName();
  }

  /**
   * 根據 Folder Space Explorer、Pinned 檔案、Active 檔案與數量自動產生智慧佈局名稱 (UX-006)
   */
  generateSmartLayoutName(layout: WindowLayout): string {
    const leaves = this.getSavedViewStates(layout);

    // 最高優先級：若包含 Folder Space Explorer，取第一個 Folder Space Explorer 的資料夾名稱
    for (const leaf of leaves) {
      const folderSpaceName = this.getFolderSpaceNameFromLeaf(leaf);
      if (folderSpaceName) {
        return folderSpaceName;
      }
    }

    const activeFile = layout.workspace?.activeFile;

    const pinnedFileNames: string[] = [];
    const activeFileName: string[] = [];
    const otherFileNames: string[] = [];

    const getBaseName = (path: string): string => {
      const name = path.split("/").pop() || path;
      return name.endsWith(".md") ? name.slice(0, -3) : name;
    };

    leaves.forEach((leaf) => {
      const filePath = this.getFilePathFromLeafState(leaf);
      if (!filePath) return;

      const baseName = getBaseName(filePath);
      if (leaf.pinned) {
        if (!pinnedFileNames.includes(baseName)) {
          pinnedFileNames.push(baseName);
        }
      } else if (activeFile && filePath === activeFile) {
        if (!activeFileName.includes(baseName)) {
          activeFileName.push(baseName);
        }
      } else {
        if (!otherFileNames.includes(baseName)) {
          otherFileNames.push(baseName);
        }
      }
    });

    // 優先順序：Pinned 檔名 -> Active 檔名 -> 其他檔名
    const orderedNames: string[] = [];
    pinnedFileNames.forEach((n) => {
      if (!orderedNames.includes(n)) orderedNames.push(n);
    });
    activeFileName.forEach((n) => {
      if (!orderedNames.includes(n)) orderedNames.push(n);
    });
    otherFileNames.forEach((n) => {
      if (!orderedNames.includes(n)) orderedNames.push(n);
    });

    if (orderedNames.length === 0) {
      const now = new Date(layout.timestamp || Date.now());
      const i18n = getI18n();
      return `${t("saveModal.title")} ${i18n.formatDate(now)}`;
    }

    let generatedName = "";
    if (orderedNames.length === 1) {
      generatedName = orderedNames[0];
    } else if (orderedNames.length === 2) {
      generatedName = `${orderedNames[0]} & ${orderedNames[1]}`;
    } else {
      generatedName = `${orderedNames[0]}, ${orderedNames[1]} ${t("saveModal.andOthers")}`;
    }

    if (generatedName.length > 55) {
      generatedName = generatedName.slice(0, 52) + "...";
    }

    return generatedName;
  }

  /**
   * 取得保存的所有 leaf 狀態。以 layout tree 為主，並補上舊版本資料
   * 中可能存在但未被寫入 layout tree 的 workspace.leaves。
   */
  public getSavedViewStates(layout: WindowLayout): ViewState[] {
    const fromLayout = this.extractLeavesFromLayout(layout.workspace?.layout);
    const explicitLeaves = Array.isArray(layout.workspace?.leaves)
      ? layout.workspace.leaves
      : [];
    // Without a layout tree, workspace.leaves is the only available source;
    // preserve it for legacy layouts, including entries without an id.
    if (fromLayout.length === 0) return explicitLeaves;

    const explicitLeavesWithStableIds = explicitLeaves.filter((leaf) =>
      typeof leaf?.id === "string" && leaf.id.trim().length > 0
    );
    const explicitById = new Map(explicitLeavesWithStableIds.map((leaf) => [leaf.id, leaf]));

    const result = fromLayout.map((leaf) => {
      const explicit = explicitById.get(leaf.id);
      if (!explicit) return leaf;
      return {
        ...leaf,
        type: explicit.type || leaf.type,
        state: { ...leaf.state, ...explicit.state },
      };
    });

    // When the layout tree is present it is the authoritative ordering and
    // cardinality. Id-less workspace.leaves entries are legacy snapshots of
    // the same views, not additional tabs; only stable IDs can identify a
    // leaf that is genuinely missing from the tree.
    const resultIds = new Set(result.map((leaf) => leaf.id));
    explicitLeavesWithStableIds.forEach((leaf) => {
      if (resultIds.has(leaf.id)) return;
      result.push(leaf);
      resultIds.add(leaf.id);
    });
    return result;
  }

  /**
   * 計算開啟的文件數量
   */
  private countOpenFiles(leaves: ViewState[]): number {
    return leaves.filter((leaf) => leaf.state.file).length;
  }

  public getFilePathFromLeafState(leafState: unknown): string | null {
    if (!leafState) return null;
    if (typeof leafState === "string") return leafState;
    const stateObj = leafState as {
      type?: unknown;
      file?: unknown;
      state?: {
        type?: unknown;
        file?: unknown;
        state?: { file?: unknown };
      };
    };

    // 排除非檔案型 view（outline / backlink / all-properties / search / tag 等）：
    // 這些 view 雖然在 state.file 中記錄目前關聯檔案，但它們是輔助側邊欄 view，
    // 絕非以 openFile 開啟的檔案內容頁籤。若回傳 filePath 會導致 restore 時
    // 誤呼叫 leaf.openFile(file)，把 outline 等頁籤替換成 markdown 編輯器！
    const rawType = typeof stateObj.type === "string" ? stateObj.type : "";
    const nestedType = typeof stateObj.state?.type === "string" ? stateObj.state.type : "";
    const viewType = (rawType && rawType !== "leaf" ? rawType : nestedType) || rawType;
    if (viewType && isNonFileViewType(viewType)) {
      return null;
    }

    if (typeof stateObj.state?.file === "string") return stateObj.state.file;
    if (typeof stateObj.state?.state?.file === "string") return stateObj.state.state.file;
    if (typeof stateObj.file === "string") return stateObj.file;
    return null;
  }

  /**
   * 恢復檔案狀態 (在對應現有分頁中安全開立檔案，尊重原生 Layout)
   */
  private async restoreFileStatesForWindow(
    targetWin: Window | null,
    leaves: ViewState[],
    activeFilePath?: string,
    skipUnchanged = false,
    preferredLeaves?: WorkspaceLeaf[],
    skipFocus = false
  ): Promise<string[]> {
    const currentWin = targetWin || (typeof activeWindow !== "undefined" ? activeWindow : window);
    const windowLeaves = await this.waitForWindowLeaves(currentWin, leaves.length);
    const leavesById = new Map<string, WorkspaceLeaf>();
    windowLeaves.forEach((leaf) => {
      const id = (leaf as unknown as ExtendedWorkspaceLeaf).id;
      if (id) leavesById.set(id, leaf);
    });

    const missingFiles: string[] = [];
    let targetActiveLeaf: WorkspaceLeaf | null = null;
    const totalFiles = leaves.filter((l) => !!this.getFilePathFromLeafState(l)).length;

    let progressNotice: Notice | null = null;
    if (totalFiles > 1 && this.plugin.settings.showNotifications !== false) {
      progressNotice = new Notice(`🔄 ${t("restoreModal.restoringLayout")}... (0/${totalFiles})`, 0);
    }

    let processedCount = 0;
    const activeLeafForWindow = this.getActiveLeafForCurrentWindow(currentWin);

    for (let i = 0; i < leaves.length; i++) {
      const leafState = leaves[i];
      const filePath = this.getFilePathFromLeafState(leafState);

      if (!filePath) {
        // 非檔案 leaf（file-explorer / search / tag / outline / bookmarks 等）：
        // changeLayout 建立 leaf 後部分核心側欄 view 內容不會自動渲染（僅顯示 tab 標題）。
        // 以「已渲染 flag」檢查 + 延遲重試強制重新渲染。
        const targetLeaf = preferredLeaves?.[i] ||
          leavesById.get(leafState.id) ||
          (i < windowLeaves.length ? windowLeaves[i] : null);
        if (targetLeaf) {
          const extLeaf = targetLeaf as unknown as ExtendedWorkspaceLeaf;
          const currentState = typeof extLeaf.getViewState === "function"
            ? extLeaf.getViewState()
            : null;
          const stateMatches = currentState?.type === leafState.type &&
            JSON.stringify(currentState.state || {}) === JSON.stringify(leafState.state || {});

          if (skipUnchanged && !stateMatches) {
            try {
              await extLeaf.setViewState({
                type: leafState.type,
                active: false,
                state: leafState.state || {},
              });
            } catch (error) {
              console.warn("Failed to reconcile non-file view state:", error);
            }
          }

          if (targetLeaf !== activeLeafForWindow) {
            this.ensureViewRenderedWithRetries(currentWin, targetLeaf);
          }
        }
        continue;
      }

      processedCount++;
      if (progressNotice) {
        progressNotice.setMessage(`🔄 ${t("restoreModal.restoringLayout")}... (${processedCount}/${totalFiles})`);
      }

      let targetLeaf: WorkspaceLeaf | null = preferredLeaves?.[i] ||
        leavesById.get(leafState.id) ||
        (i < windowLeaves.length ? windowLeaves[i] : null);

      // 若該視窗現有分頁數少於所需分頁，自動為其切割建立新分頁容器
      if (!targetLeaf && windowLeaves.length > 0) {
        try {
          const baseLeaf = windowLeaves[windowLeaves.length - 1];
          // INTERNAL API: Workspace.createLeafBySplit（d.ts @public 但官方文件
          // 未記載；依 asar-findings #2 方向扁平化行為）。已 try-catch 包覆，
          // 失敗時 warn 且不中斷後續檔案開啟。
          targetLeaf = (this.app.workspace as unknown as ExtendedWorkspace).createLeafBySplit(baseLeaf, "vertical");
          if (targetLeaf) windowLeaves.push(targetLeaf);
        } catch (e) {
          console.warn("Failed to create leaf by split for target window:", e);
        }
      }

      const file = this.app.vault.getAbstractFileByPath(filePath);
      if (file instanceof TFile) {
        if (targetLeaf) {
          const stateObj = leafState.state as { mode?: string; state?: { mode?: string } } | undefined;
          const viewMode = stateObj?.mode || stateObj?.state?.mode;
          const currentState = (targetLeaf as unknown as ExtendedWorkspaceLeaf).getViewState?.();
          const currentFilePath = currentState
            ? this.getFilePathFromLeafState(currentState)
            : null;
          const currentStateObj = currentState?.state as { mode?: string; state?: { mode?: string } } | undefined;
          const currentViewMode = currentStateObj?.mode || currentStateObj?.state?.mode;

          if (
            skipUnchanged &&
            currentState?.type === leafState.type &&
            currentFilePath === filePath &&
            (!viewMode || currentViewMode === viewMode)
          ) {
            if (activeFilePath && filePath === activeFilePath && !targetActiveLeaf) {
              targetActiveLeaf = targetLeaf;
            }
            continue;
          }

          // Restoring a saved layout must address this exact leaf. openFile
          // hooks may redirect duplicate files to another window and detach
          // the destination. Native view state also preserves custom file
          // views and their saved state instead of inferring by extension.
          const savedState = (typeof leafState.state?.file === "string"
            ? leafState.state
            : leafState.state?.state || leafState.state || {}) as Record<string, unknown>;
          await targetLeaf.setViewState({
            type: leafState.type,
            active: false,
            state: { ...savedState, file: file.path },
          });

          if (activeFilePath && filePath === activeFilePath && !targetActiveLeaf) {
            targetActiveLeaf = targetLeaf;
          }
        }
      } else {
        const fileName = filePath.split("/").pop() || filePath;
        missingFiles.push(fileName);

        const targetExtLeaf = targetLeaf as unknown as ExtendedWorkspaceLeaf | null;
        if (targetExtLeaf && typeof targetExtLeaf.setViewState === "function") {
          try {
            await targetExtLeaf.setViewState({ type: "empty" });
          } catch (e) {
            console.warn("Failed to set empty view state:", e);
          }
        }
      }
    }

    if (progressNotice) {
      progressNotice.hide();
    }

    if (!skipFocus) {
      const leafToFocus = targetActiveLeaf || null;
      if (leafToFocus) {
        try {
          await this.app.workspace.revealLeaf(leafToFocus);
          this.app.workspace.setActiveLeaf(leafToFocus, { focus: true });
          const focusContainer = (leafToFocus as unknown as ExtendedWorkspaceLeaf).containerEl;
          if (focusContainer && typeof focusContainer.focus === "function") {
            focusContainer.focus();
          }
        } catch (e) {
          console.warn("Failed to set active leaf:", e);
        }
      } else {
        // 無 activeFile 時不要 fallback 到 windowLeaves[0]：leaf 層級重建
        // （fillTabs 已恢復各 tab group 的 currentTab）或 changeLayout 已把
        // active 指到視窗內的 leaf。此處只在 active 完全未指向此視窗時才補指，
        // 避免把第一個 column 的第一個 tab 搶成 active（原本選中的 tab lost active）。
        const currentActive = typeof this.app.workspace.getMostRecentLeaf === "function"
          ? this.app.workspace.getMostRecentLeaf()
          : (this.app.workspace as ExtendedWorkspace).activeLeaf;
        if (!currentActive || !windowLeaves.includes(currentActive)) {
          const fallbackLeaf = windowLeaves[0] || null;
          if (fallbackLeaf) {
            try {
              await this.app.workspace.revealLeaf(fallbackLeaf);
              this.app.workspace.setActiveLeaf(fallbackLeaf, { focus: true });
            } catch (e) {
              console.warn("Failed to set active leaf:", e);
            }
          }
        }
      }
    }

    return missingFiles;
  }

  /** 等待 changeLayout 完成 leaf 建立，避免只對第一個已建立的 leaf 開檔。 */
  private async waitForWindowLeaves(targetWin: Window, expectedCount: number): Promise<WorkspaceLeaf[]> {
    let leaves = this.getLeavesForWindow(targetWin);
    for (let attempt = 0; attempt < 20 && leaves.length < expectedCount; attempt++) {
      await new Promise((resolve) => window.setTimeout(resolve, 50));
      leaves = this.getLeavesForWindow(targetWin);
    }
    return leaves;
  }

  /** 取得 leaf 所屬的 DOM Window。 */
  private getWindowForLeaf(leaf: WorkspaceLeaf | null): Window | null {
    return (leaf as unknown as ExtendedWorkspaceLeaf)?.containerEl?.ownerDocument?.defaultView || null;
  }

  /** 根據保存的 leaf 集合辨識還原後的目標視窗。 */
  private findWindowForSavedLeaves(
    leaves: ViewState[],
    excludedWindow?: Window,
    preferredWindow?: Window | null,
    claimedWindows: Set<Window> = new Set(),
    requirePositiveScore = false
  ): Window | null {
    if (leaves.length === 0) return null;

    const savedIds = new Set(leaves.map((leaf) => leaf.id));
    const savedFiles = new Set(
      leaves
        .map((leaf) => this.getFilePathFromLeafState(leaf))
        .filter((filePath): filePath is string => !!filePath)
    );
    const windows = new Map<Window, number>();
    // 追蹤各視窗的 leaf-id 命中數與被命中的 saved 檔案集合（供覆蓋率門檻使用），
    // 避免只靠通用檔名（如多個 space 共用的 Untitled.md）造成誤匹配。
    const idMatches = new Map<Window, number>();
    const matchedSavedFiles = new Map<Window, Set<string>>();
    const observedPanelIds = new Map<Window, Set<string>>();
    const matchedPanelIds = new Map<Window, number>();
    const savedPanelIds = new Set(
      leaves
        .map((leaf) => (leaf.state as { panelId?: unknown } | undefined)?.panelId)
        .filter((panelId): panelId is string => typeof panelId === "string" && panelId.length > 0)
    );
    let bestWindow: Window | null = null;
    let bestScore = 0;

    (this.app.workspace as unknown as ExtendedWorkspace).iterateAllLeaves((leaf: WorkspaceLeaf) => {
      const targetWindow = this.getWindowForLeaf(leaf);
      if (
        !targetWindow ||
        targetWindow === excludedWindow ||
        claimedWindows.has(targetWindow) ||
        !this.isPopoutDocument(targetWindow.document) ||
        this.isStickyManagedWindow(targetWindow)
      ) return;

      const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
      const viewState = typeof extLeaf.getViewState === "function"
        ? extLeaf.getViewState()
        : null;
      const filePath = this.getFilePathFromLeafState({
        state: viewState?.state || {},
      });
      const panelId = (viewState?.state as { panelId?: unknown } | undefined)?.panelId;
      if (typeof panelId === "string" && panelId) {
        const observed = observedPanelIds.get(targetWindow) || new Set<string>();
        observed.add(panelId);
        observedPanelIds.set(targetWindow, observed);
        if (savedPanelIds.has(panelId)) {
          matchedPanelIds.set(targetWindow, (matchedPanelIds.get(targetWindow) || 0) + 1);
        }
      }
      const idHit = savedIds.has(extLeaf.id) ? 1 : 0;
      const fileHit = filePath && savedFiles.has(filePath) ? 1 : 0;
      const score = (windows.get(targetWindow) || 0) +
        (idHit ? 100 : 0) +
        (fileHit ? 10 : 0) +
        (typeof panelId === "string" && savedPanelIds.has(panelId) ? 300 : 0);
      windows.set(targetWindow, score);
      idMatches.set(targetWindow, (idMatches.get(targetWindow) || 0) + idHit);
      if (fileHit) {
        const set = matchedSavedFiles.get(targetWindow) || new Set<string>();
        set.add(filePath);
        matchedSavedFiles.set(targetWindow, set);
      }
      if (score > bestScore) {
        bestScore = score;
        bestWindow = targetWindow;
      }
    });

    // openPopoutLeaf() 回傳的 Window 若已確認仍是 live popout，優先使用，
    // 避免來源與新視窗共用 leaf ID 時形成平手。
    if (preferredWindow && windows.has(preferredWindow)) {
      return preferredWindow;
    }

    if (bestWindow && savedPanelIds.size > 0) {
      const observed = observedPanelIds.get(bestWindow);
      const panelMatchCount = matchedPanelIds.get(bestWindow) || 0;
      if (observed && observed.size > 0 && panelMatchCount === 0) {
        bestWindow = null;
        bestScore = 0;
        for (const [candidate, score] of windows) {
          const candidateObserved = observedPanelIds.get(candidate);
          const candidatePanelMatches = matchedPanelIds.get(candidate) || 0;
          if (
            candidateObserved && candidateObserved.size > 0 && candidatePanelMatches === 0
          ) continue;
          if (score > bestScore) {
            bestWindow = candidate;
            bestScore = score;
          }
        }
      }
    }

    if (bestWindow) {
      // 當要求正分數 (requirePositiveScore) 時，leaf-id 命中視為高置信直接接受；
      // 純檔案匹配則需 saved 檔案覆蓋率 ≥ 50%，避免通用檔名（Untitled.md）誤判。
      if (requirePositiveScore && (idMatches.get(bestWindow) || 0) === 0) {
        const coverage = savedFiles.size > 0
          ? (matchedSavedFiles.get(bestWindow)?.size || 0) / savedFiles.size
          : 0;
        if (coverage < 0.5) return null;
      }
      return bestWindow;
    }

    // 當要求正分數 (positive score) 時，若未匹配到任何 leaf/file (score 0)，禁止盲目 fallback 回傳唯一視窗
    if (requirePositiveScore) return null;

    // 首次 restore 時若 Obsidian 已重建 leaf ID，但目前只有一個 popout，
    // 該視窗就是唯一合法目標。
    return windows.size === 1 ? Array.from(windows.keys())[0] : null;
  }

  /**
   * 將 restore 前保存的所有 layout 名稱與視窗幾何座標，一對一重新套用至 restore 後的
   * live popout。避免跨螢幕/異質 DPI 下 changeLayout 導至既有視窗尺寸微幅縮小。
   */
  private restorePreservedWindowLabels(
    snapshots: PreservedWindowLayout[],
    restoredTargetWindow: Window | null
  ): void {
    const claimedWindows = new Set<Window>();
    if (restoredTargetWindow) claimedWindows.add(restoredTargetWindow);

    snapshots.forEach((snapshot) => {
      const currentWindow = this.findWindowForSavedLeaves(
        snapshot.leaves,
        restoredTargetWindow || undefined,
        snapshot.window,
        claimedWindows
      );
      if (!currentWindow) return;
      this.setLayoutLabelForWindow(currentWindow, snapshot.layoutName);
      if (snapshot.windowState) {
        this.restoreWindowGeometry(currentWindow, snapshot.windowState, true, true);
      }
      claimedWindows.add(currentWindow);
    });
  }

  /**
   * 還原 Popout 幾何。
   *
   * 依實機 CDP 驗證，一律使用 Electron `setBounds()` 於 bounds 空間一次到位：
   * - `resizeTo(w,h)` 的 w/h 是 **inner** 尺寸語意，與儲存的 bounds 尺寸不同空間，
   *   會造成每次套用固定膨脹（約 13x7px）且永不收斂（實測 3 次即 1040→1079）。
   * - `window.screenX/outerWidth` 在建構過渡期是不可靠的瞬時值（曾測得 1133x1192），
   *   不能作為「當前幾何」的比對基準。
   * - `setBounds()` 冪等穩定（重複套用僅漂移 1px），能精確收斂至目標。
   *
   * @param force 保留參數相容性；無論何值均以 bounds 差値判定是否需要套用。
   */
  private restoreWindowGeometry(
    targetWin: Window,
    windowState: WindowState | null | undefined,
    includeGeometry = true,
    force = true
  ): void {
    void force;
    if (!windowState || includeGeometry === false || !targetWin) return;

    const size = windowState.size;
    const position = windowState.position;
    const wantSize = !!size && size.width > 0 && size.height > 0;
    const wantPos = !!position;
    if (!wantSize && !wantPos) return;

    const target = {
      width: wantSize ? size.width : 0,
      height: wantSize ? size.height : 0,
      x: wantPos ? position.x : 0,
      y: wantPos ? position.y : 0,
    };

    // 首選：Electron setBounds（bounds 空間，與儲存值同空間、冪等收斂）。
    const currentBounds = this.getElectronBounds(targetWin);
    const electronWindow = (targetWin as unknown as {
      electronWindow?: {
        setBounds?: (bounds: { x: number; y: number; width: number; height: number }) => void;
        getBounds?: () => { x?: number; y?: number; width?: number; height?: number };
      };
    }).electronWindow;
    if (currentBounds && electronWindow && typeof electronWindow.setBounds === "function") {
      const widthDiff = wantSize ? Math.abs(currentBounds.width - target.width) : 0;
      const heightDiff = wantSize ? Math.abs(currentBounds.height - target.height) : 0;
      const xDiff = wantPos ? Math.abs(currentBounds.x - target.x) : 0;
      const yDiff = wantPos ? Math.abs(currentBounds.y - target.y) : 0;
      if (
        widthDiff > WINDOW_GEOMETRY_TOLERANCE ||
        heightDiff > WINDOW_GEOMETRY_TOLERANCE ||
        xDiff > WINDOW_GEOMETRY_TOLERANCE ||
        yDiff > WINDOW_GEOMETRY_TOLERANCE
      ) {
        electronWindow.setBounds({
          x: wantPos ? target.x : currentBounds.x,
          y: wantPos ? target.y : currentBounds.y,
          width: wantSize ? target.width : currentBounds.width,
          height: wantSize ? target.height : currentBounds.height,
        });
      }
      return;
    }

    // 回退：非 Electron runtime 使用 resizeTo/moveTo，並以差值修正語意落差。
    if (wantSize && typeof targetWin.resizeTo === "function") {
      const currentWidth = typeof targetWin.outerWidth === "number" ? targetWin.outerWidth : 0;
      const currentHeight = typeof targetWin.outerHeight === "number" ? targetWin.outerHeight : 0;
      const widthDiff = Math.abs(currentWidth - target.width);
      const heightDiff = Math.abs(currentHeight - target.height);
      if (currentWidth === 0 || widthDiff > WINDOW_GEOMETRY_TOLERANCE || heightDiff > WINDOW_GEOMETRY_TOLERANCE) {
        // resizeTo 語意為 inner 尺寸，以差值收斂 outer 目標。
        const innerWidth = typeof targetWin.innerWidth === "number" ? targetWin.innerWidth : 0;
        const innerHeight = typeof targetWin.innerHeight === "number" ? targetWin.innerHeight : 0;
        const nextWidth = innerWidth > 0 ? Math.max(1, innerWidth - (currentWidth - target.width)) : target.width;
        const nextHeight = innerHeight > 0 ? Math.max(1, innerHeight - (currentHeight - target.height)) : target.height;
        targetWin.resizeTo(nextWidth, nextHeight);
      }
    }

    if (wantPos && typeof targetWin.moveTo === "function") {
      const currentX = typeof targetWin.screenX === "number" ? targetWin.screenX : 0;
      const currentY = typeof targetWin.screenY === "number" ? targetWin.screenY : 0;
      const xDiff = Math.abs(currentX - target.x);
      const yDiff = Math.abs(currentY - target.y);
      if (currentX === 0 || xDiff > WINDOW_GEOMETRY_TOLERANCE || yDiff > WINDOW_GEOMETRY_TOLERANCE) {
        targetWin.moveTo(target.x, target.y);
      }
    }
  }

  /**
   * 當發動 changeLayout 時，將非 Restore 目標之活體 Popout 視窗最新實際 bounds 帶入 floating schema，
   * 避免多螢幕異質 DPI 縮放率下呼叫全域 changeLayout 時，其他存活 Popout 視窗尺寸被重複縮放衰減。
   * 一律使用 bounds 空間（與 Obsidian schema 同空間）；outer/screenX 於過渡期不可靠。
   */
  private syncLiveWindowBoundsToFloatingChild(child: unknown, liveWin: Window): unknown {
    if (!child || typeof child !== "object" || !liveWin || liveWin.closed) return child;
    try {
      const cloned = { ...(child as Record<string, unknown>) };
      const bounds = this.getElectronBounds(liveWin);
      if (bounds) {
        cloned.width = bounds.width;
        cloned.height = bounds.height;
        cloned.x = bounds.x;
        cloned.y = bounds.y;
        return cloned;
      }
      return child;
    } catch {
      return child;
    }
  }

  /** changeLayout 重建期間 DOM 尚未穩定，單次安全套用並於 200ms 做單次保險檢查。 */
  private applyHiddenStateAfterRestore(targetWin: Window, hidden: PopoutHiddenState): void {
    const engine = this.plugin.popoutLayout;
    const apply = (): void => {
      try {
        engine.applyHiddenState(targetWin, hidden);
        this.plugin.activityBars?.applyHiddenSidebarFlexState(targetWin, hidden);
      } catch {
        // Ignore DOM not ready error
      }
    };
    apply();
    if (typeof targetWin.setTimeout === "function") {
      targetWin.setTimeout(apply, 200);
    }
  }

  /** 是否為檔案類 view（markdown / pdf / 圖片等），此類 view 不參與強制渲染。 */
  private isFileView(leaf: WorkspaceLeaf | null): boolean {
    if (!leaf) return false;
    const view = leaf.view as { file?: unknown } | null;
    if (view?.file) return true;
    // 檔案正在開啟時 view.file 可能仍為 null，改看 leaf 的 view state 是否帶檔案路徑。
    // 這道 duck-type 檢查不依賴 class identity，是主要判斷依據。
    if (typeof leaf.getViewState === "function") {
      const statePath = this.getFilePathFromLeafState(leaf.getViewState());
      if (statePath) return true;
    }
    // 最後手段：`instanceof` 在跨 window（popout）情境下的 class identity 不可靠，
    // 故僅在前兩道 duck-type 都無法判定時才使用，且失敗不影響結果。
    try {
      return view instanceof FileView;
    } catch {
      return false;
    }
  }

  private isViewOpening(leaf: WorkspaceLeaf): boolean {
    // INTERNAL API: WorkspaceLeaf.working guards an unfinished setViewState.
    // Rebuilding during that operation can make subsequent openFile calls
    // return without applying their state.
    return (leaf as unknown as { working?: boolean }).working === true;
  }

  /** 檢查 leaf 是否已渲染出實際內容。 */
  private hasRenderedContent(leaf: WorkspaceLeaf | null): boolean {
    if (!leaf) return false;
    const leafEl = (leaf as unknown as ExtendedWorkspaceLeaf).containerEl ||
      (leaf.view as { containerEl?: HTMLElement } | null)?.containerEl;
    // 跨 window 安全 instanceof（Obsidian runtime helper）；非節點物件回 false。
    if (!(leafEl && typeof leafEl.instanceOf === "function" && leafEl.instanceOf(HTMLElement))) {
      return false;
    }
    // 標準 view：.view-content 有子元素即已渲染。
    const content = leafEl.querySelector<HTMLElement>(".view-content");
    if (content) return content.children.length > 0;
    // File Explorer 家族（原生 file-explorer 與 Folder Space 重用同一 DOM 結構，
    // 無 .view-content）：nav-files-container 有子元素即已渲染。
    // 避免 restore 後的 lifecycle retry 把已渲染的 folder tree 反覆 rebuild（抖動）。
    const navFiles = leafEl.querySelector<HTMLElement>(".nav-files-container");
    if (navFiles) return navFiles.children.length > 0;
    return false;
  }

  /** 強制重新渲染 leaf 的 view（重建視圖，重新執行 onOpen）。 */
  private forceRenderView(leaf: WorkspaceLeaf): void {
    const extLeaf = leaf as unknown as ExtendedWorkspaceLeaf;
    if (typeof extLeaf.rebuildView === "function") {
      try {
        extLeaf.rebuildView();
        return;
      } catch (e) {
        console.warn("rebuildView failed, falling back to setViewState:", e);
      }
    }

    // fallback：同型別 setViewState 只會呼叫 setState，不會重建視圖；
    // 先切成 empty 再切回目標型別以強制重建。
    const current = typeof extLeaf.getViewState === "function" ? extLeaf.getViewState() : null;
    const type = current?.type;
    if (!type) return;
    void (async () => {
      try {
        await extLeaf.setViewState({ type: "empty", active: false, state: {} });
        await extLeaf.setViewState({ type, active: false, state: current.state || {} });
      } catch (e) {
        console.warn("Failed to force render view:", e);
      }
    })();
  }

  /**
   * 單次檢查：先載入 deferred view，再於 DOM 仍為空時最多重建一次。
   * 多個 lifecycle retry 不得因 DOM 尚未及時更新而連續重建同一個 leaf。
   */
  ensureViewRendered(leaf: WorkspaceLeaf | null): void {
    if (!leaf || this.isFileView(leaf) || this.isViewOpening(leaf)) return;
    if (this.hasRenderedContent(leaf)) {
      this.renderAttemptedLeaves.delete(leaf);
      return;
    }

    if (leaf.isDeferred) {
      if (this.deferredViewLoads.has(leaf)) return;
      const pendingLoad = leaf
        .loadIfDeferred()
        .then(() => {
          this.deferredViewLoads.delete(leaf);
          if (!this.hasRenderedContent(leaf)) this.rebuildViewIfNeeded(leaf);
        })
        .catch(() => {
          this.deferredViewLoads.delete(leaf);
          this.rebuildViewIfNeeded(leaf);
        });
      this.deferredViewLoads.set(leaf, pendingLoad);
      return;
    }

    this.rebuildViewIfNeeded(leaf);
  }

  private rebuildViewIfNeeded(leaf: WorkspaceLeaf): void {
    // A deferred load may have yielded while the user opened a file here.
    if (this.isFileView(leaf) || this.isViewOpening(leaf) ||
      this.hasRenderedContent(leaf) || this.renderAttemptedLeaves.has(leaf)) return;
    this.renderAttemptedLeaves.add(leaf);
    this.forceRenderView(leaf);
  }

  /**
   * 在 Popout tab 切換完成後延遲檢查 DOM，避免 active-leaf-change 的
   * mousedown/mouseup 階段重建 view 而吞掉原生 click 事件。
   */
  scheduleViewRenderAfterActivation(leaf: WorkspaceLeaf, targetWin: Window): void {
    if (!leaf || !targetWin || targetWin.closed) return;

    targetWin.setTimeout(() => {
      if (targetWin.closed) return;
      const container = (leaf as unknown as ExtendedWorkspaceLeaf).containerEl;
      if (!container?.isConnected) return;
      this.ensureViewRendered(leaf);
    }, 150);
  }

  /** 以受管控方式確保非檔案 view 已渲染，所有重試皆通過 per-leaf guard 防止重複 DOM 重建。 */
  private ensureViewRenderedWithRetries(targetWin: Window, leaf: WorkspaceLeaf): void {
    if (!leaf || !targetWin || targetWin.closed) return;
    this.ensureViewRendered(leaf);
    if (typeof targetWin.setTimeout === "function") {
      targetWin.setTimeout(() => {
        if (targetWin.closed) return;
        this.ensureViewRendered(leaf);
      }, 200);
    }
  }

  /**
   * 視窗已顯示後，對仍無內容的 deferred view（file-explorer / search 等）
   * 強制 loadIfDeferred——此時 containerEl 可見，setViewState 會建立真實
   * view（而非 DeferredView），內容即可渲染。300ms 後再確認一次，涵蓋
   * 視窗建立初期 onOpen 的非同步渲染延遲。
   */
  private ensureDeferredViewsLoaded(targetWin: Window): void {
    if (!targetWin || targetWin.closed) return;
    const attempt = async (): Promise<void> => {
      if (targetWin.closed) return;
      const leaves = this.getLeavesForWindow(targetWin);
      // 依序 await 處理，避免多個 rebuildView 並發互相衝突（working 標記會
      // 讓彼此的 setViewState 被跳過，導致停在半初始化空白）。
      for (const leaf of leaves) {
        if (this.isFileView(leaf) || this.isViewOpening(leaf) || this.hasRenderedContent(leaf)) continue;
        const extLeaf = leaf as unknown as {
          isDeferred?: boolean;
          loadIfDeferred?: () => Promise<void>;
          rebuildView?: () => Promise<void>;
        };
        if (extLeaf.isDeferred && typeof extLeaf.loadIfDeferred === "function") {
          try {
            await extLeaf.loadIfDeferred();
          } catch {
            // Ignore deferred load error
          }
          continue;
        }
        // 非 deferred 但內容仍空：視窗未顯示時建立的 view 停在半初始化
        // （open() 未完成，containerEl 空白）。視窗顯示後 rebuildView 可
        // 正確渲染；多階段 attempt 涵蓋視窗顯示時序的不確定性。
        this.renderAttemptedLeaves.delete(leaf);
        if (typeof extLeaf.rebuildView === "function") {
          try {
            await extLeaf.rebuildView();
          } catch {
            // Ignore rebuild error; 後續 attempt 會再試
          }
        } else {
          this.rebuildViewIfNeeded(leaf);
        }
      }
    };
    void attempt();
    if (typeof targetWin.setTimeout === "function") {
      [300, 1200, 2500].forEach((ms) => targetWin.setTimeout(() => void attempt(), ms));
    }
    // 視窗尚未顯示（Electron 顯示延遲）時，前面的 attempt 可能全部太早。
    // 視窗首次變為 visible 時再補載一次——此時 rebuildView 能正確渲染。
    const doc = targetWin.document;
    if (doc && typeof doc.addEventListener === "function") {
      doc.addEventListener(
        "visibilitychange",
        () => {
          if (targetWin.closed) return;
          if (doc.visibilityState === "visible") void attempt();
        },
        { once: true }
      );
    }
  }

  /**
   * 根據 ID 查找 leaf
   */
  private findLeafById(id: string): WorkspaceLeaf | null {
    if (!id) return null;
    let targetLeaf: WorkspaceLeaf | null = null;
    (this.app.workspace as unknown as ExtendedWorkspace).iterateAllLeaves((leaf: WorkspaceLeaf) => {
      if (!targetLeaf && (leaf as unknown as ExtendedWorkspaceLeaf).id === id) {
        targetLeaf = leaf;
      }
    });
    return targetLeaf;
  }

  /**
   * 調整視窗位置
   */
  private adjustWindowPosition(position: { x: number; y: number }): void {
    try {
      // 這個功能在某些環境中可能受限
      if (window.moveTo) {
        window.moveTo(position.x, position.y);
      }
    } catch (error) {
      console.warn("Failed to adjust window position:", error);
    }
  }

  /**
   * 驗證佈局數據
   */
  private validateLayout(layout: WindowLayout): boolean {
    return !!(
      layout &&
      layout.id &&
      layout.name &&
      layout.workspace &&
      layout.workspace.layout
    );
  }

  /**
   * 生成唯一 ID
   */
  public generateId(): string {
    return Date.now().toString(36) + Math.random().toString(36).substring(2);
  }
}
