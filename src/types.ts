import { EventRef, Setting, WorkspaceLeaf } from "obsidian";

export interface WorkspaceParent {
  parent?: WorkspaceParent;
  type?: string;
  isRoot?: boolean;
  kind?: string;
  children?: (WorkspaceLeaf | WorkspaceParent)[];
  containerEl?: HTMLElement;
}

export interface StickyFloatLayoutEntry {
  id: string;
  bounds: { x: number; y: number; width: number; height: number };
  onTop: boolean;
  simplify?: boolean;
  opacity?: number;
  skipTaskbar?: boolean;
  collapseMode?: "none" | "shade" | "icon";
  iconPos?: { x: number; y: number };
  filePath?: string;
  filePaths?: string[];
}

export interface StickyPanelSplitLeaf {
  type: string;
  state?: Record<string, unknown>;
}

export interface StickyPanelSplitGroup {
  leaves: StickyPanelSplitLeaf[];
  activeIndex?: number;
}

export interface StickyRailSideState {
  offsetYRatio: number;
  displayId: number | null;
  autoHide: boolean;
  panelPinned?: boolean;
  panelOpen?: boolean;
  activePanel?: string;
  panelSplits?: StickyPanelSplitGroup[];
  floatingId?: string;
  knownFloatingIds?: string[];
}

export interface StickySpaceLayoutData {
  active?: boolean;
  panelWidth: number;
  collapsedRatio: number;
  rail: StickyRailSideState;
  rightRail?: StickyRailSideState;
  floats: StickyFloatLayoutEntry[];
}

export interface WindowLayout {
  id: string;
  name: string;
  mode?: "normal" | "sticky";
  sticky?: StickySpaceLayoutData;
  timestamp: number;
  createdAt?: number;
  updatedAt?: number;
  windowState: WindowState;
  workspace: WorkspaceState;
  metadata: LayoutMetadata;
  autoSave?: boolean;
  /** Per-space override for "Route views to their popout windows". undefined = follow global default. */
  routeViewsToPopouts?: boolean;
  includeGeometry?: boolean;
  sections?: string[];
  archived?: boolean;
  icon?: string;
  color?: string;
  /** Popout frame inset thickness in pixels; undefined follows the global default. */
  borderInset?: number;
  /** Whether to show the folded-corner decoration; undefined follows the global default. */
  showFoldedCorner?: boolean;
  /** Per-space Activity Bar visibility and view-button selection. */
  activityBars?: {
    left?: WindowSpaceActivityBarSettings;
    right?: WindowSpaceActivityBarSettings;
  };
  // 用於識別視窗的資訊
  windowInfo?: {
    /**
     * 穩定的 window instance 識別碼（取自 Obsidian floating child 的 `id`）。
     * 實機 CDP 驗證：此 id 同時存在於 `workspace.getLayout().floating.children[].id`、
     * `workspace.floatingSplit.children[].id` 與 `workspace.json`，且**跨重啟保留**，
     * 因此可作為 Space ↔ Window 的權威識別，不需組合 layout 內容推測。
     */
    windowId?: string;
    firstLeafId?: string;
  };
  // 視窗識別記號：該 space 視窗目前的 live leaf id 集合。Obsidian 重啟後
  // floating 視窗的 leaf id 穩定保留，重啟後可直接核對此記號識別 space，
  // 不需內容比對（leaf id / 檔案 / panelId）。匹配或 restore 成功時回寫。
  leafIdMarker?: string[];
  // 隱藏的側欄/分頁群組狀態（Activity Bar 與 Pane 隱藏功能持久化）
  hidden?: PopoutHiddenState;
  /** 側欄欄位固定寬度（像素），確保視窗縮放或分頁增減時側欄大小維持不變。 */
  sidebarWidths?: {
    left?: number;
    right?: number;
  };
}

export interface WindowState {
  size: { width: number; height: number };
  position?: { x: number; y: number };
}

export interface WorkspaceState {
  layout: Record<string, unknown>;
  activeFile?: string;
  leaves: ViewState[];
}

export interface ViewState {
  id: string;
  type: string;
  state: Record<string, unknown>;
  pinned?: boolean;
}

export interface ExtendedWorkspaceLeaf extends Omit<WorkspaceLeaf, "parent"> {
  id?: string;
  containerEl: HTMLElement;
  parent?: WorkspaceParent;
  getViewState(): ViewState;
  setViewState(state: { type: string; active?: boolean; state?: Record<string, unknown> }): Promise<void>;
  rebuildView?(): void;
}

export interface WorkspaceItem {
  id?: string;
  type?: string;
  children?: WorkspaceItem[];
  leaves?: ExtendedWorkspaceLeaf[];
  win?: Window;
  doc?: Document;
  containerEl?: HTMLElement;
}

export interface WorkspaceSplit extends WorkspaceItem {
  direction?: string;
}

export interface WorkspaceWindow {
  win: Window;
  children?: WorkspaceItem[];
  getLayout(): Record<string, unknown>;
  setTitle?: (title: string) => void;
  _originalSetTitle?: (title: string) => void;
}

export interface ExtendedWorkspace {
  leftSplit?: WorkspaceSplit;
  rightSplit?: WorkspaceSplit;
  rootSplit?: WorkspaceSplit;
  floatingSplit?: {
    children?: WorkspaceWindow[];
  };
  activeLeaf: WorkspaceLeaf | null;
  getMostRecentLeaf?(root?: WorkspaceParent): WorkspaceLeaf | null;
  iterateAllLeaves(callback: (leaf: WorkspaceLeaf) => void | boolean): void;
  getLeftLeaf(split: boolean): WorkspaceLeaf;
  getRightLeaf(split: boolean): WorkspaceLeaf;
  getLeaf(type?: string): WorkspaceLeaf;
  createLeafInParent(parent: unknown, index: number): WorkspaceLeaf;
  createLeafBySplit(target: unknown, direction: "horizontal" | "vertical", before?: boolean): WorkspaceLeaf;
  setActiveLeaf(leaf: WorkspaceLeaf, params?: { focus?: boolean }): void;
  revealLeaf(leaf: WorkspaceLeaf): Promise<void>;
  on(name: "window-open" | "window-close", callback: (workspaceWindow: unknown, window: Window) => void): EventRef;
  on(name: "layout-change" | "active-leaf-change", callback: () => void): EventRef;
  getLayout(): Record<string, unknown>;
  changeLayout(layout: Record<string, unknown>): Promise<void>;
}

export interface LayoutMetadata {
  fileCount: number;
  tabCount: number;
  splitCount: number;
  missingFiles?: string[];
  createdAt: string;
  obsidianVersion: string;
  pluginVersion: string;
}

export const DEFAULT_COLOR_PRESETS: string[] = [
  "#3b82f6",
  "#8b5cf6",
  "#10b981",
  "#f59e0b",
  "#f43f5e",
  "#06b6d4",
  "#6366f1",
];

export interface WindowSettings {
  spaces: WindowLayout[];
  autoSave: boolean;
  showNotifications: boolean;
  version: string;
  showStatusBarIndicator?: boolean;
  showLayoutStatusBar: boolean;
  layoutStatusBarDefaultApplied?: boolean;
  showWindowLayoutsRibbonIcon: boolean;
  sortBy?: "updated-desc" | "updated-asc" | "created-desc" | "created-asc" | "name-asc" | "name-desc";
  sectionsOrder?: string[];
  groupBySection?: boolean;
  showArchived?: boolean;
  defaultIcon?: string;
  colorPresets?: string[];
  /** Default Popout frame inset thickness in pixels. */
  defaultBorderInset?: number;
  /** Internal migration marker for the native-width default frame setting. */
  visualDefaultsVersion?: number;
  /** Default visibility of the Popout folded-corner decoration. */
  defaultShowFoldedCorner?: boolean;
  // Activity Bar 設定
  activityBars?: {
    left: ActivityBarItem[];
    right: ActivityBarItem[];
  };
  /** Default visibility for each Popout Activity Bar side. */
  activityBarDefaults?: {
    left: boolean;
    right: boolean;
  };
  /** Popout window theme accent decorations (tab header, splitter, panel focus, activity bar). */
  popoutAccents?: PopoutAccentSettings;
  // Workspace API 攔截器（Monkey Patch）開關，預設開啟
  workspaceInterceptorEnabled?: boolean;
  /**
   * 當彈出的 Popout 視窗為網址（如 OpenID/OAuth 登入或網頁檢視）時，
   * 停用側邊欄、活動列等 Window Space 功能。預設啟用（舊版相容標記）。
   */
  disableOnUrlPopouts?: boolean;
  /** Obsidian 原生開窗策略，預設 "status-bar-only" */
  nativePopoutPolicy?: PopoutPolicyMode;
  /** URL 與網頁彈窗策略，預設 "disabled" */
  urlPopoutPolicy?: PopoutPolicyMode;
  /** Create every Activity Bar view as a sidebar tab when a new popout opens. Default false. */
  createAllSidebarViews?: boolean;
  /** Popout chrome: Window Spaces' Activity Bars (default) or a main-window-style ribbon with sidebar tabs. */
  popoutChrome?: PopoutChromeMode;
  /** Start page for Web Viewer tabs created in a new popout's sidebar. Empty: the home page of the main window's site. */
  popoutWebViewerStartUrl?: string;
}

export type PopoutChromeMode = "activity-bars" | "ribbon";

export type PopoutPolicyMode = "full" | "status-bar-only" | "disabled";

export interface PopoutAccentSettings {
  enabled: boolean;
  splitter: boolean;
  activityBar: boolean;
}

/**
 * Activity Bar 上的單一 view 按鈕設定。
 */
export interface ActivityBarItem {
  viewType: string;
  label?: string;
  icon?: string;
  side: "left" | "right";
}

export interface WindowSpaceActivityBarSettings {
  show: boolean;
  /** Snapshot of the Activity Bar view buttons for this Space. */
  items?: ActivityBarItem[];
  /** Legacy selection format kept for backwards compatibility. */
  viewTypes?: string[];
}

/**
 * Popout 視窗的隱藏狀態（側欄欄位與分頁群組）。
 */
export interface PopoutHiddenState {
  leftSidebar?: boolean;
  rightSidebar?: boolean;
  hiddenLeafIds?: string[];
  /** Original top-level flex weights captured before a sidebar was hidden. */
  sidebarFlex?: SidebarFlexState;
}

/**
 * Top-level column flex weights used to restore a sidebar after a Space reload.
 * The center array preserves nested content columns without coupling this data
 * to a particular Obsidian workspace tree shape.
 */
export interface SidebarFlexState {
  left?: number;
  center: number[];
  right?: number;
}

/**
 * Obsidian 內部 ViewRegistry 的擴充介面（非公開 API，防禦式存取）。
 */
export interface ViewRegistryEntry {
  type?: string;
  getIcon?: () => string;
  getDisplayText?: () => string;
  creator?: unknown;
}

/**
 * Obsidian `SettingGroup` 的型別宣告（Obsidian 1.12.7+ 新增，
 * 未包含於 obsidian.d.ts 1.10.3）。用於將同一 section 的設定
 * 組合成單一 panel（內部以水平分隔線連接）。
 */
export interface SettingGroupLike {
  settingEl: HTMLElement;
  nameEl?: HTMLElement;
  descEl?: HTMLElement;
  setName(name: string): this;
  setDesc(desc: string): this;
  setHeading(): this;
  addSetting(callback: (setting: Setting) => unknown): this;
  then(callback: (group: this) => unknown): this;
}

export interface ExtendedViewRegistry {
  viewByType?: Record<string, ViewRegistryEntry>;
  getViewCreator?(viewType: string): unknown;
  getIcon?(viewType: string): string;
  getDisplayText?(viewType: string): string;
}

export interface SaveLayoutOptions {
  name?: string;
  includePosition?: boolean;
  includeWindowSize?: boolean;
}

export interface RestoreLayoutOptions {
  activateImmediately?: boolean;
  validateFiles?: boolean;
  showNotifications?: boolean;
  targetWindow?: Window;
  forceNewWindow?: boolean;
  forceReload?: boolean;
  /**
   * 啟動 reconcile 時跳過視窗幾何（position/size）套用。Obsidian 啟動時
   * 已把保留的 Popout 開在「上次關閉的位置」，此時再搬到儲存位置會造成
   * 無謂的跳動與位移；幾何只在「使用者主動 restore 該 space」時套用。
   */
  skipGeometry?: boolean;
  /**
   * 當此 space 已在某個存活 Popout 視窗中開啟時，直接聚焦該視窗，
   * 避免重複 restore 產生重複視窗。clone 流程不會傳入此旗標。
   */
  focusExistingWindow?: boolean;
}

