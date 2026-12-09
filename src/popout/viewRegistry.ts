import { App, setIcon, WorkspaceLeaf } from "obsidian";
import { ActivityBarItem, ExtendedViewRegistry } from "../types";

/**
 * View type 列舉與解析工具。
 *
 * 三層組合（設計書 §4.3）：
 * 1. 內建精選清單（固定、可離線）。
 * 2. 防禦式讀取 `app.viewRegistry.viewByType`（非公開 API，try/catch）。
 * 3. 自訂 type 輸入（由設定頁處理）。
 */

/** 內建側欄可用的精選 View（對齊 Obsidian 原生左右 Sidedock 習慣配置）。 */
export const BUILTIN_SIDEBAR_VIEWS: ActivityBarItem[] = [
  // Left Sidedock (導覽、檔案與空間管理)
  { viewType: "file-explorer", label: "File explorer", icon: "folder-closed", side: "left" },
  { viewType: "search", label: "Search", icon: "search", side: "left" },
  { viewType: "bookmarks", label: "Bookmarks", icon: "bookmark", side: "left" },
  { viewType: "window-spaces-layouts", label: "Window Spaces", icon: "layout", side: "left" },

  // Right Sidedock (內容資訊、大綱與關聯)
  { viewType: "outline", label: "Outline", icon: "list", side: "right" },
  { viewType: "all-properties", label: "Properties", icon: "archive", side: "right" },
  { viewType: "tag", label: "Tags", icon: "tags", side: "right" },
  { viewType: "backlink", label: "Backlinks", icon: "links-coming-in", side: "right" },
];

/** Return a detached copy so settings edits cannot mutate the registry defaults. */
export function getDefaultActivityBarItems(side: "left" | "right"): ActivityBarItem[] {
  return BUILTIN_SIDEBAR_VIEWS
    .filter((item) => item.side === side)
    .map((item) => ({ ...item }));
}

/**
 * 輔助側邊欄/非檔案型 View 的類型集合。
 * 這些 View 雖然可能在 state.file 中記錄目前關聯或顯示的文件路徑（如 outline、backlink），
 * 但它們絕非以 openFile 開啟的檔案內容頁籤，在空間存檔與還原時不得被當作一般檔案處理。
 */
export const NON_FILE_VIEW_TYPES = new Set([
  "outline",
  "backlink",
  "backlinks",
  "outgoing-link",
  "tag",
  "tags",
  "search",
  "bookmarks",
  "file-explorer",
  "folder-spaces-explorer",
  "all-properties",
  "file-properties",
  "graph",
  "localgraph",
  "sync",
  "release-notes",
  "window-spaces-layouts",
  "recent-files",
  "style-settings",
  "grid-view",
  "agent-client-chat-view",
  "agent-client-session-manager",
  "notebook-navigator",
  "notebook-navigator-folder-note-sidebar",
  "explorer-view",
  "empty",
]);

export function isNonFileViewType(type?: string): boolean {
  if (!type || typeof type !== "string") return false;
  return NON_FILE_VIEW_TYPES.has(type.toLowerCase());
}

/** 常見官方視圖與熱門社群外掛的靜態 Icon 對照表（加速解析，零閃爍）。 */
export const KNOWN_PLUGIN_VIEW_ICONS: Record<string, string> = {
  "outgoing-link": "arrow-up-right",
  "folder-spaces-explorer": "folders",
  "recent-files": "clock",
  "notebook-navigator": "notebook-navigator",
  "omnisearch": "search",
  "graph": "git-fork",
  "localgraph": "git-fork",
  "sync": "refresh-cw",
  "canvas": "frame",
  "command-palette": "terminal",
  "calendar": "calendar",
  "dataview": "table",
  "excalidraw": "pen-tool",
};

/** 常見視圖的顯示標籤對照表。 */
export const KNOWN_PLUGIN_VIEW_LABELS: Record<string, string> = {
  "folder-spaces-explorer": "Folder Spaces",
  "outgoing-link": "Outgoing links",
  "recent-files": "Recent files",
  "notebook-navigator": "Notebook Navigator",
  "omnisearch": "Omnisearch",
  "localgraph": "Local graph",
  "graph": "Graph view",
};

/** 已知非側欄可嵌入的 View type（列舉時排除）。 */
const EXCLUDED_VIEW_TYPES = new Set<string>([
  "empty",
  "markdown",
  "pdf",
  "image",
  "audio",
  "video",
  "release-notes",
  "sync",
]);

// INTERNAL API: App.viewRegistry/viewByType - no public API exposes the installed view registry;
// return an empty registry when the host does not expose it.
function getViewRegistry(app: App): ExtendedViewRegistry {
  return (app as unknown as { viewRegistry?: ExtendedViewRegistry })?.viewRegistry ?? {};
}

/** Discover already-open views without constructing a view or running its lifecycle. */
function getOpenViewMetadata(app: App): { type: string; label?: string }[] {
  const views: { type: string; label?: string }[] = [];
  const workspace = (app as unknown as {
    workspace?: { iterateAllLeaves?: (callback: (leaf: WorkspaceLeaf) => void) => void };
  })?.workspace;
  if (typeof workspace?.iterateAllLeaves !== "function") return views;
  try {
    workspace.iterateAllLeaves((leaf) => {
      try {
        const type = leaf.view?.getViewType?.() || leaf.getViewState?.()?.type;
        if (!type || EXCLUDED_VIEW_TYPES.has(type)) return;
        const label = leaf.view?.getDisplayText?.();
        views.push({ type, ...(typeof label === "string" && label.trim() ? { label } : {}) });
      } catch {
        // Deferred or third-party metadata must not hide other available views.
      }
    });
  } catch {
    // The host may not expose a usable leaf iterator yet.
  }
  return views;
}

/** 從 viewRegistry 動態取得 view type 清單（防禦式）。 */
export function getRegistryViewTypes(app: App): string[] {
  try {
    const registry = getViewRegistry(app);
    const viewByType = registry.viewByType;
    if (!viewByType || typeof viewByType !== "object") return [];
    return Object.keys(viewByType).filter((type) => !EXCLUDED_VIEW_TYPES.has(type));
  } catch {
    return [];
  }
}

/** 設定 icon 並驗證是否成功渲染（無效名稱會產生空 svg）。 */
export function setIconWithCheck(el: HTMLElement, name: string): boolean {
  try {
    el.empty();
    setIcon(el, name);
    const svg = el.querySelector("svg");
    return !!svg && svg.children.length > 0;
  } catch {
    return false;
  }
}

/** 檔案類型 view 的固定 icon（Obsidian 無公開的文件類型 icon API）。 */
const FILE_VIEW_ICONS: Record<string, string> = {
  markdown: "file-text",
  pdf: "file-text",
  image: "image",
  audio: "audio",
  video: "video",
  canvas: "frame",
};

/** 取得檔案類型 view 的固定 icon（無則回傳 null）。 */
export function getFileTypeIcon(viewType: string): string | null {
  return FILE_VIEW_ICONS[viewType] ?? null;
}

function getStaticViewIcon(viewType: string): string | null {
  const fixedFileIcon = FILE_VIEW_ICONS[viewType];
  if (fixedFileIcon) return fixedFileIcon;

  const cached = iconCache.get(viewType);
  if (cached?.icon) return cached.icon;

  return KNOWN_PLUGIN_VIEW_ICONS[viewType] ??
    BUILTIN_SIDEBAR_VIEWS.find((item) => item.viewType === viewType)?.icon ??
    null;
}

function shouldValidateKnownPluginIcon(viewType: string): boolean {
  return Boolean(KNOWN_PLUGIN_VIEW_ICONS[viewType]) &&
    !FILE_VIEW_ICONS[viewType] &&
    !BUILTIN_SIDEBAR_VIEWS.some((item) => item.viewType === viewType);
}

/** 取得某 view type 的 icon（動態快取 → 已知對照 → 內建 fallback）。 */
export function resolveViewIcon(_app: App, viewType: string): string {
  const cached = iconCache.get(viewType);
  const icon = getStaticViewIcon(viewType);
  iconCache.set(viewType, { icon, dynamicAttempted: cached?.dynamicAttempted ?? false });
  return icon ?? "layout";
}

/**
 * 把 view 的 icon 套用到按鈕上：
 * - 0：檔案類型 view 使用固定 icon。
 * - 快取/內建硬編碼 icon。
 * - 兜底："layout"。
 * 若 `opts.allowDynamicIcon`（activity bar 中的 view 且無自訂 icon），在一般路徑都找不到
 * icon 時，會以非同步觸發動態偵測（掃描全部視窗已開啟的 leaf → 動態建立不可見實體），
 * 找到後直接更新按鈕。
 */
export function applyViewIcon(
  btn: HTMLElement,
  app: App,
  viewType: string,
  opts?: { allowDynamicIcon?: boolean }
): void {
  // 0：檔案類型 view 使用固定 icon
  const fixedFileIcon = FILE_VIEW_ICONS[viewType];
  if (fixedFileIcon && setIconWithCheck(btn, fixedFileIcon)) return;

  const cached = iconCache.get(viewType);
  const icon = getStaticViewIcon(viewType);
  if (icon) {
    setIconWithCheck(btn, icon);
  } else {
    setIcon(btn, "layout");
  }

  // 動態偵測（gated）：僅在「無固定/內建 icon」且「此 view 位於 activity bar」且「尚未嘗試過」時進行，
  // 避免為無關 view 浪費掃描 / 建立實體的開銷。
  if (opts?.allowDynamicIcon && !cached?.dynamicAttempted &&
    (!icon || shouldValidateKnownPluginIcon(viewType))) {
    iconCache.set(viewType, { icon, dynamicAttempted: true });
    void detectViewIcon(app, viewType).then((dynamicIcon) => {
      if (!dynamicIcon) return;
      iconCache.set(viewType, { icon: dynamicIcon, dynamicAttempted: true });
      if (btn.isConnected) setIconWithCheck(btn, dynamicIcon);
    });
  }
}

/**
 * 套用 ActivityBarItem 的 icon：若有自訂 icon 先用自訂，否則走 applyViewIcon
 * （並允許動態偵測，因為這是 activity bar 中已設定的 view）。
 */
export function applyItemIcon(btn: HTMLElement, app: App, item: ActivityBarItem): void {
  if (item.icon && setIconWithCheck(btn, item.icon)) return;
  applyViewIcon(btn, app, item.viewType, { allowDynamicIcon: true });
}

// ===== 動態 icon 偵測 =====

/** icon 快取：icon 為 null 表示「未找到」，dynamicAttempted 表示已嘗試過動態偵測。 */
interface IconCacheEntry {
  icon: string | null;
  dynamicAttempted: boolean;
}
const iconCache = new Map<string, IconCacheEntry>();

/** 掃描全部視窗已開啟的 leaf，找該 view 的實體並取其 `view.getIcon()`。 */
function findIconFromOpenLeaves(app: App, viewType: string): string | null {
  let found: string | null = null;
  const ws = app.workspace as unknown as {
    iterateAllLeaves?: (cb: (leaf: { view?: unknown }) => void) => void;
  };
  if (typeof ws.iterateAllLeaves !== "function") return null;

  ws.iterateAllLeaves((leaf) => {
    if (found) return;
    const view = leaf?.view as { getViewType?: () => string; getIcon?: () => string } | undefined;
    if (!view) return;
    try {
      const vt = typeof view.getViewType === "function" ? view.getViewType() : "";
      if (vt !== viewType) return;
      const icon = typeof view.getIcon === "function" ? view.getIcon() : "";
      if (icon && typeof icon === "string") found = icon;
    } catch {
      // skip this leaf
    }
  });
  return found;
}

type ViewCreatorFn = (leaf: WorkspaceLeaf) => { getIcon?: () => string };

/** 以多種內部存取方式取得 view creator（registry 方法 → entry 欄位）。 */
function getViewCreatorForType(app: App, viewType: string): ViewCreatorFn | null {
  const registry = getViewRegistry(app);
  let creator: ViewCreatorFn | null = null;

  if (typeof registry.getViewCreator === "function") {
    const c = registry.getViewCreator(viewType);
    if (typeof c === "function") creator = c as ViewCreatorFn;
  }

  if (!creator) {
    const entry = (registry.viewByType ?? {})[viewType];
    // 情況 A：viewByType[type] 本身就是 view creator function
    if (typeof entry === "function") {
      creator = entry;
    } else if (entry && typeof entry === "object") {
      // 情況 B：entry 物件內含 creator 欄位
      for (const key of ["creator", "view", "viewCreator"] as const) {
        const candidate = (entry as { creator?: unknown; view?: unknown; viewCreator?: unknown })[key];
        if (typeof candidate === "function") {
          creator = candidate as ViewCreatorFn;
          break;
        }
      }
    }
  }

  return creator;
}

/** 嘗試直接呼叫 registry entry 上的 getIcon（若 Obsidian 內部有提供）。 */
function getIconFromRegistryEntry(app: App, viewType: string): string | null {
  const entry = getViewRegistry(app).viewByType?.[viewType];
  if (entry && typeof entry.getIcon === "function") {
    try {
      const icon = entry.getIcon();
      if (icon && typeof icon === "string") return icon;
    } catch {
      // fallthrough
    }
  }
  return null;
}

/** 透過 Obsidian 樣式 Helper 隱藏元素（避免直接指派 el.style.display）。 */
function hideElement(el: HTMLElement): void {
  const customEl = el as unknown as {
    setCssProps?: (props: Record<string, string>) => void;
  };
  const displayKey = "display";
  const displayValue = "none";
  if (typeof customEl.setCssProps === "function") {
    customEl.setCssProps({ [displayKey]: displayValue });
  } else {
    el.style.setProperty(displayKey, displayValue);
  }
}

/** 動態建立該 view 的一個不可見實體（detached container）並取其 `getIcon()`。 */
async function getIconFromEphemeralView(app: App, viewType: string): Promise<string | null> {
  const creator = getViewCreatorForType(app, viewType);
  if (!creator) return null;

  const host = document.createDiv();
  hideElement(host);
  try {

    // 提供完整點的 fake leaf（Obsidian View 建構子會讀 leaf.app / viewState / history 等）
    const leaf = {
      app,
      containerEl: host,
      view: null,
      viewState: { type: viewType, state: {}, eState: {} },
      // View 基底建構子建立導覽按鈕時會讀 leaf.history.backHistory / forwardHistory
      history: { backHistory: [], forwardHistory: [] },
      parent: null,
      getViewState: () => ({ type: viewType, state: {}, eState: {} }),
      setViewState: () => Promise.resolve(),
      getRoot: () => null,
      detach: () => undefined,
    } as unknown as WorkspaceLeaf;

    const view = creator(leaf);
    (leaf as { view?: unknown }).view = view;

    const icon = typeof view.getIcon === "function" ? view.getIcon() : "";
    return icon && typeof icon === "string" ? icon : null;
  } catch (error: unknown) {
    console.debug(`[Window Spaces] Ephemeral view creation failed for "${viewType}"`, error);
    return null;
  } finally {
    host.remove();
  }
}

/** 以真實 leaf（getLeaf + setViewState）建立實體取 icon，讀取後立即 detach。 */
async function getIconFromRealLeaf(app: App, viewType: string): Promise<string | null> {
  const workspace = app.workspace as unknown as {
    getLeaf?: (type: string) => WorkspaceLeaf;
  };
  if (typeof workspace.getLeaf !== "function") return null;

  let leaf: WorkspaceLeaf | null = null;
  try {
    leaf = workspace.getLeaf("tab");
    // 先隱藏 leaf 容器再開 view，避免 tab 開啟觸發版面計算（forced reflow）
    const container = (leaf as unknown as { containerEl?: HTMLElement }).containerEl;
    if (container && container.instanceOf(HTMLElement)) {
      hideElement(container);
    }
    await leaf.setViewState({ type: viewType, active: false, state: {} });
    const view = (leaf as unknown as { view?: { getIcon?: () => string } }).view;
    const icon = view && typeof view.getIcon === "function" ? view.getIcon() : "";
    return icon && typeof icon === "string" ? icon : null;
  } catch {
    return null;
  } finally {
    if (leaf && typeof leaf.detach === "function") {
      try {
        leaf.detach();
      } catch {
        // ignore
      }
    }
  }
}

const inFlightDetections = new Map<string, Promise<string | null>>();

/** 動態偵測 view icon：掃全部視窗 → registry entry → 不可見實體 → 真實 leaf 兜底。 */
async function detectViewIcon(app: App, viewType: string): Promise<string | null> {
  const inFlight = inFlightDetections.get(viewType);
  if (inFlight !== undefined) return inFlight;

  const promise = (async () => {
    const openIcon = findIconFromOpenLeaves(app, viewType);
    if (openIcon) return openIcon;

    const entryIcon = getIconFromRegistryEntry(app, viewType);
    if (entryIcon) return entryIcon;

    const ephemeralIcon = await getIconFromEphemeralView(app, viewType);
    if (ephemeralIcon) return ephemeralIcon;

    return getIconFromRealLeaf(app, viewType);
  })().finally(() => {
    inFlightDetections.delete(viewType);
  });

  inFlightDetections.set(viewType, promise);
  return promise;
}

/**
 * 重新進行動態 icon 偵測（掃描全部視窗 + 動態建立不可見實體）。
 * 用於使用者從 View type list 選定新的 view、且該 view 尚未解析到 icon 時。
 * 已有 icon 時直接回傳快取結果。
 */
export async function ensureViewIcon(app: App, viewType: string): Promise<string | null> {
  const cached = iconCache.get(viewType);
  if (cached?.icon && (!shouldValidateKnownPluginIcon(viewType) || cached.dynamicAttempted)) {
    return cached.icon;
  }

  const icon = await detectViewIcon(app, viewType);
  const resolvedIcon = icon || cached?.icon || null;
  iconCache.set(viewType, { icon: resolvedIcon, dynamicAttempted: true });
  return resolvedIcon;
}

/** 設定頁 icon 選擇器提供的候選 icon 清單。 */
export const ICON_CHOICES = [
  "folder", "search", "list-tree", "bookmark", "link", "tag", "list",
  "folder-closed", "archive", "tags", "links-coming-in",
  "layout", "frame", "canvas", "history", "star", "hash", "file-text",
  "image", "audio", "video", "calendar", "mail", "message-square",
  "arrow-up-right", "book-open", "clock", "git-fork", "table", "pen-tool",
  "command", "terminal", "code", "pen", "pencil", "note", "copy",
  "settings", "sliders-horizontal", "filter", "globe", "eye",
  "eye-off", "check", "x", "plus", "minus", "arrow-right", "arrow-left",
  "arrow-up", "arrow-down", "chevron-up", "chevron-down", "chevron-left",
  "chevron-right", "panel-left", "panel-right", "panel-top", "panel-bottom",
  "columns", "rows", "layout-grid", "layout-list", "grid", "inbox",
  "archive", "trash", "refresh-cw", "more-horizontal", "more-vertical",
] as const;


/**
 * 將 viewType ID 美化為標題大小寫（如 "folder-spaces-explorer" -> "Folder Spaces Explorer"）。
 */
export function formatViewTypeId(viewType: string): string {
  if (!viewType) return "";
  return viewType
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** Resolve labels from registry, known defaults, or an open view before formatting the ID. */
export function resolveViewLabel(app: App, viewType: string): string {
  // Folder Spaces 的實例名稱是資料夾名稱，view 清單需使用固定的類型名稱。
  if (viewType === "folder-spaces-explorer") return KNOWN_PLUGIN_VIEW_LABELS[viewType];

  // 1. 優先取 view 自己在 viewRegistry 註冊的 display text
  try {
    const registry = getViewRegistry(app);
    const label =
      typeof registry.getDisplayText === "function" ? registry.getDisplayText(viewType) : "";
    if (label) return label;
  } catch {
    // fallthrough
  }

  // 2. 取已知社群外掛顯示標籤
  const knownLabel = KNOWN_PLUGIN_VIEW_LABELS[viewType];
  if (knownLabel) return knownLabel;

  // 3. 取內建清單
  const builtin = BUILTIN_SIDEBAR_VIEWS.find((item) => item.viewType === viewType);
  if (builtin?.label) return builtin.label;

  // Community views often expose their display name only on the live instance.
  const openLabel = getOpenViewMetadata(app).find((view) => view.type === viewType && view.label)?.label;
  if (openLabel) return openLabel;

  // Fallback：純粹將 ID 的 '-' 替換為空格，單詞首字母大寫
  return formatViewTypeId(viewType);
}

/** 設定清單保留一般自訂名稱，但 Folder Spaces 一律顯示 view 類型名稱。 */
export function resolveActivityBarItemLabel(app: App, item: ActivityBarItem): string {
  return item.viewType === "folder-spaces-explorer"
    ? resolveViewLabel(app, item.viewType)
    : item.label || resolveViewLabel(app, item.viewType);
}

/** 依現有側欄實例、已知面板及副檔名映射區分一般與待確認的 view。 */
/** 主視窗側欄 view type 的短期快取：右鍵與設定頁會頻繁呼叫，避免每次都走訪 DOM。 */
const SIDEBAR_TYPES_TTL_MS = 500;
// 以 app 物件為鍵，避免不同 app（或測試情境）之間互相汙染。
const sidebarTypesCache = new WeakMap<App, { at: number; types: Set<string> }>();

function getHostSidebarViewTypes(app: App): Set<string> {
  const now = Date.now();
  const cached = sidebarTypesCache.get(app);
  if (cached && now - cached.at < SIDEBAR_TYPES_TTL_MS) {
    return cached.types;
  }
  const types = new Set([
    ...getViewsFromHostSplit(app, "left"),
    ...getViewsFromHostSplit(app, "right"),
  ].map((item) => item.viewType));
  sidebarTypesCache.set(app, { at: now, types });
  return types;
}

export function classifyAvailableViews(app: App, types: string[]): { known: string[]; unknown: string[] } {
  const registry = getViewRegistry(app) as ExtendedViewRegistry & { typeByExtension?: Record<string, string> };
  const fileTypes = new Set(Object.values(registry.typeByExtension ?? {}));
  const sidebarTypes = getHostSidebarViewTypes(app);
  const known: string[] = [];
  const unknown: string[] = [];
  for (const type of sortViewTypesByLabel(app, types)) {
    if (!fileTypes.has(type) && (BUILTIN_SIDEBAR_VIEWS.some((item) => item.viewType === type) ||
      isNonFileViewType(type) || sidebarTypes.has(type))) known.push(type);
    else unknown.push(type);
  }
  return { known, unknown };
}

/** 依 view 的顯示名稱排序，名稱相同時以 view type 作穩定排序。 */
export function sortViewTypesByLabel(app: App, viewTypes: string[]): string[] {
  return [...viewTypes].sort((a, b) => {
    const labelOrder = resolveViewLabel(app, a).localeCompare(
      resolveViewLabel(app, b),
      undefined,
      { sensitivity: "base" },
    );
    return labelOrder || a.localeCompare(b);
  });
}

/**
 * 將內建精選 + 動態 registry view 合併為「可用 view type」清單（去重）。
 * 回傳 items 已依照 `side` 分派至 left / right。
 */
export function enumerateAvailableViews(app: App): {
  left: ActivityBarItem[];
  right: ActivityBarItem[];
} {
  const seen = new Set<string>();
  const left: ActivityBarItem[] = [];
  const right: ActivityBarItem[] = [];

  const push = (item: ActivityBarItem) => {
    if (seen.has(item.viewType)) return;
    seen.add(item.viewType);
    if (item.side === "right") right.push(item);
    else left.push(item);
  };

  BUILTIN_SIDEBAR_VIEWS.forEach(push);

  const registryTypes = new Set([
    ...getRegistryViewTypes(app),
    ...getOpenViewMetadata(app).map((view) => view.type),
  ]);
  for (const type of registryTypes) {
    if (!seen.has(type)) {
      push({
        viewType: type,
        side: "left",
      });
    }
  }

  return { left, right };
}

/**
 * 從主視窗指定側欄（leftSplit 或 rightSplit）讀取實際開啟的 views。
 * This is intentionally an explicit import source rather than a live mirror.
 */
export function getViewsFromHostSplit(app: App, side: "left" | "right"): ActivityBarItem[] {
  // INTERNAL API: Workspace.leftSplit/rightSplit - the public Workspace API has
  // no main-window sidebar tree enumeration; fall back to an empty import.
  const ws = (app as unknown as { workspace?: {
    leftSplit?: unknown;
    rightSplit?: unknown;
  } })?.workspace;
  if (!ws || typeof ws !== "object") {
    console.warn("[Window Spaces] Host workspace sidebar API is unavailable");
    return [];
  }

  const splitKey = side === "left" ? "leftSplit" : "rightSplit";
  if (!(splitKey in ws)) {
    console.warn(`[Window Spaces] Host workspace ${splitKey} API is unavailable`);
    return [];
  }

  const split = ws[splitKey];
  if (!split) return [];
  if (typeof split !== "object") {
    console.warn(`[Window Spaces] Host workspace ${splitKey} has an unexpected shape`);
    return [];
  }

  const imported = new Map<string, ActivityBarItem>();
  const visited = new WeakSet<object>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (visited.has(node)) return;
    visited.add(node);

    const n = node as {
      view?: { getViewType?: () => string };
      getViewType?: () => string;
      getViewState?: () => { type?: string };
      children?: unknown[];
    };

    let type: string | undefined;
    try {
      type = (typeof n.view?.getViewType === "function" ? n.view.getViewType() : undefined) ||
        (typeof n.getViewType === "function" ? n.getViewType() : undefined) ||
        (typeof n.getViewState === "function" ? n.getViewState()?.type : undefined);
    } catch {
      // A deferred/third-party view may not expose its state during import.
    }
    if (type && typeof type === "string" && !EXCLUDED_VIEW_TYPES.has(type)) {
      const existing = imported.get(type);
      const view = n.view as {
        getIcon?: () => string;
        getDisplayText?: () => string;
      } | undefined;
      let icon: string | undefined;
      let label: string | undefined;
      try {
        const candidateIcon = view?.getIcon?.();
        if (typeof candidateIcon === "string" && candidateIcon.trim()) icon = candidateIcon;
        const candidateLabel = view?.getDisplayText?.();
        if (typeof candidateLabel === "string" && candidateLabel.trim()) label = candidateLabel;
      } catch {
        // A deferred/third-party view may not expose metadata during import.
      }

      if (existing) {
        // Keep the first tree position, but accept metadata from a later tab
        // when the first instance was deferred or incomplete.
        if (!existing.icon && icon) existing.icon = icon;
        if (!existing.label && label) existing.label = label;
      } else {
        imported.set(type, {
          viewType: type,
          side,
          ...(label ? { label } : {}),
          ...(icon ? { icon } : {}),
        });
      }
    }
    if (Array.isArray(n.children)) {
      n.children.forEach(walk);
    }
  };
  walk(split);

  return Array.from(imported.values());
}

/**
 * 外掛啟動時預熱安全的 icon sources（known map / registry entry）。
 * 不在啟動期建立 real leaf，避免為每個已安裝 view 改動 workspace layout。
 */
export function prewarmViewIcons(app: App): void {
  try {
    const types = new Set([
      ...BUILTIN_SIDEBAR_VIEWS.map((item) => item.viewType),
      ...getRegistryViewTypes(app),
    ]);
    for (const viewType of types) {
      if (!iconCache.has(viewType)) {
        const fixed = getStaticViewIcon(viewType) || getIconFromRegistryEntry(app, viewType);
        if (fixed) {
          iconCache.set(viewType, { icon: fixed, dynamicAttempted: false });
        }
      }
    }
  } catch (err) {
    console.warn("[Window Spaces] Prewarm view icons failed:", err);
  }
}
