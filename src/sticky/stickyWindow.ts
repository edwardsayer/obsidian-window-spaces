import { STICKY_BOUNDS_TOLERANCE_PX, StickyRect } from "./stickyTypes";

export interface ElectronBrowserWindow {
  setBounds(bounds: Partial<StickyRect>): void;
  getBounds(): StickyRect;
  setMinimumSize(width: number, height: number): void;
  setResizable?(resizable: boolean): void;
  isMaximized?(): boolean;
  maximize?(): void;
  unmaximize?(): void;
  setAlwaysOnTop(flag: boolean, level?: string): void;
  isAlwaysOnTop?(): boolean;
  setSkipTaskbar(skip: boolean): void;
  setOpacity?(opacity: number): void;
  setShape?(rects: StickyRect[]): void;
  moveTop(): void;
  focus(): void;
  show(): void;
  hide(): void;
  on?(event: string, listener: () => void): void;
  removeListener?(event: string, listener: () => void): void;
}

export interface DisplayMetrics {
  displayId: number | null;
  workArea: StickyRect;
  hasLeftAdjacent: boolean;
  hasRightAdjacent: boolean;
  scaleFactor?: number;
}

export function cloneRect(r: StickyRect): StickyRect {
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

/**
 * WindowSpaces geometry contract: skip redundant `setBounds` when within 5px tolerance.
 */
export function isWithinBoundsTolerance(
  a: StickyRect,
  b: StickyRect,
  tolerance = STICKY_BOUNDS_TOLERANCE_PX,
): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  );
}

export function getBrowserWindow(win: Window): ElectronBrowserWindow | null {
  // INTERNAL API: Window.electronWindow - Obsidian popout Electron BrowserWindow handle.
  const candidate = (win as unknown as { electronWindow?: ElectronBrowserWindow }).electronWindow;
  return candidate && typeof candidate.setBounds === "function" ? candidate : null;
}

export function applyBoundsWithTolerance(bw: ElectronBrowserWindow | null, target: StickyRect): void {
  if (!bw) return;
  const current = cloneRect(bw.getBounds());
  if (isWithinBoundsTolerance(current, target)) return;
  bw.setBounds(target);
}

export function applyAlwaysOnTop(bw: ElectronBrowserWindow | null, enabled: boolean, level = "floating"): boolean {
  if (!bw) return false;
  bw.setAlwaysOnTop(enabled, level);
  return typeof bw.isAlwaysOnTop === "function" ? Boolean(bw.isAlwaysOnTop()) : enabled;
}

export interface EdgeSnapResult {
  rect: StickyRect;
  snapped: boolean;
  edges: { left: boolean; right: boolean; top: boolean; bottom: boolean };
}

export const STICKY_EDGE_SNAP_THRESHOLD_PX = 16;

/**
 * Computes workArea edge snapping for a floating window without altering width or height.
 */
export function computeEdgeSnap(
  bounds: StickyRect,
  workArea: StickyRect,
  threshold = STICKY_EDGE_SNAP_THRESHOLD_PX,
): EdgeSnapResult {
  const leftDist = Math.abs(bounds.x - workArea.x);
  const rightDist = Math.abs(bounds.x + bounds.width - (workArea.x + workArea.width));
  const topDist = Math.abs(bounds.y - workArea.y);
  const bottomDist = Math.abs(bounds.y + bounds.height - (workArea.y + workArea.height));

  let x = bounds.x;
  let left = false;
  let right = false;
  if (leftDist <= threshold && leftDist <= rightDist) {
    x = workArea.x;
    left = true;
  } else if (rightDist <= threshold) {
    x = workArea.x + workArea.width - bounds.width;
    right = true;
  }

  let y = bounds.y;
  let top = false;
  let bottom = false;
  if (topDist <= threshold && topDist <= bottomDist) {
    y = workArea.y;
    top = true;
  } else if (bottomDist <= threshold) {
    y = workArea.y + workArea.height - bounds.height;
    bottom = true;
  }

  return {
    rect: { x, y, width: bounds.width, height: bounds.height },
    snapped: left || right || top || bottom,
    edges: { left, right, top, bottom },
  };
}

interface ElectronDisplay {
  id: number;
  workArea: StickyRect;
  scaleFactor?: number;
}

interface ElectronScreen {
  getPrimaryDisplay(): ElectronDisplay;
  getAllDisplays(): ElectronDisplay[];
  getDisplayMatching?(rect: StickyRect): ElectronDisplay;
  getDisplayNearestPoint?(point: { x: number; y: number }): ElectronDisplay;
  getCursorScreenPoint?(): { x: number; y: number };
}

function getElectronScreen(): ElectronScreen | null {
  try {
    // INTERNAL API: @electron/remote screen - multi-display workArea and cursor lookup for sticky placement.
    const req = (window as unknown as { require?: (id: string) => unknown }).require;
    if (typeof req !== "function") return null;
    const electron = req("electron") as { remote?: { screen?: ElectronScreen } };
    return electron?.remote?.screen ?? (req("@electron/remote") as { screen?: ElectronScreen })?.screen ?? null;
  } catch {
    return null;
  }
}

function fallbackDisplayMetrics(): DisplayMetrics {
  const dpr = typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : undefined;
  return {
    displayId: null,
    workArea: {
      x: 0,
      y: 0,
      width: window.screen.availWidth,
      height: window.screen.availHeight,
    },
    hasLeftAdjacent: false,
    hasRightAdjacent: false,
    ...(dpr !== undefined ? { scaleFactor: dpr } : {}),
  };
}

function buildDisplayMetrics(target: ElectronDisplay, all: ElectronDisplay[]): DisplayMetrics {
  const workArea = cloneRect(target.workArea);
  const hasLeftAdjacent = all.some((d) => {
    if (d.id === target.id) return false;
    const wa = cloneRect(d.workArea);
    return Math.abs(wa.x + wa.width - workArea.x) <= 4 && wa.y < workArea.y + workArea.height && wa.y + wa.height > workArea.y;
  });
  const hasRightAdjacent = all.some((d) => {
    if (d.id === target.id) return false;
    const wa = cloneRect(d.workArea);
    return Math.abs(wa.x - (workArea.x + workArea.width)) <= 4 && wa.y < workArea.y + workArea.height && wa.y + wa.height > workArea.y;
  });
  const scaleFactor = typeof target.scaleFactor === "number" && Number.isFinite(target.scaleFactor) && target.scaleFactor > 0
    ? target.scaleFactor
    : undefined;
  return {
    displayId: target.id,
    workArea,
    hasLeftAdjacent,
    hasRightAdjacent,
    ...(scaleFactor !== undefined ? { scaleFactor } : {}),
  };
}

/**
 * Computes a temporary or initial rail bounds rectangle safely inside `workArea`
 * away from a cross-display boundary so Windows completes `WM_DPICHANGED` before
 * edge alignment.
 */
export function computeSafeInwardRailRect(
  side: "left" | "right",
  workArea: StickyRect,
  width: number,
  height: number,
  y: number,
  minWidth = 120,
  minInset = 240,
): StickyRect {
  const safeW = Math.min(workArea.width, Math.max(width, minWidth));
  const safeH = Math.min(workArea.height, Math.max(1, height));
  const maxX = workArea.x + Math.max(0, workArea.width - safeW);
  const maxY = workArea.y + Math.max(0, workArea.height - safeH);
  const safeY = Math.max(workArea.y, Math.min(maxY, Math.round(y)));
  const inset = Math.min(Math.round(workArea.width / 2), Math.max(minInset, safeW * 2));
  const x = side === "right"
    ? Math.max(workArea.x, Math.min(maxX, workArea.x + workArea.width - inset))
    : Math.max(workArea.x, Math.min(maxX, workArea.x + Math.max(0, inset - safeW)));
  return { x, y: safeY, width: safeW, height: safeH };
}

export function getDisplayMetrics(preferredDisplayId: number | null = null): DisplayMetrics {
  const scr = getElectronScreen();
  if (!scr) return fallbackDisplayMetrics();
  try {
    const all = scr.getAllDisplays();
    const target = (preferredDisplayId !== null ? all.find((d) => d.id === preferredDisplayId) : undefined) ?? scr.getPrimaryDisplay();
    return buildDisplayMetrics(target, all);
  } catch {
    return fallbackDisplayMetrics();
  }
}

/**
 * Checks whether another display touches the specified horizontal edge of `preferredDisplayId`
 * within the vertical band `[y, y + height]`. Prevents false positives when an adjacent
 * monitor is vertically offset (e.g. aligned to the bottom while the Rail sits near the top).
 */
/**
 * Checks whether any other display exists beyond the specified horizontal edge
 * (regardless of vertical overlap). Crossing more than half the window width
 * past such an edge on Windows triggers Per-Monitor `WM_DPICHANGED` hijacking.
 */
export function hasAnyDisplayBeyondEdge(
  preferredDisplayId: number | null,
  side: "left" | "right",
): boolean {
  const scr = getElectronScreen();
  if (!scr) return false;
  try {
    const all = scr.getAllDisplays();
    const target = (preferredDisplayId !== null ? all.find((d) => d.id === preferredDisplayId) : undefined) ?? scr.getPrimaryDisplay();
    const wa = cloneRect(target.workArea);
    const edgeX = side === "right" ? wa.x + wa.width : wa.x;
    return all.some((d) => {
      if (d.id === target.id) return false;
      const other = cloneRect(d.workArea);
      return side === "right" ? other.x >= edgeX - 4 : other.x + other.width <= edgeX + 4;
    });
  } catch {
    return false;
  }
}

export function hasAdjacentDisplayAtEdge(
  preferredDisplayId: number | null,
  side: "left" | "right",
  y: number,
  height: number,
): boolean {
  const scr = getElectronScreen();
  if (!scr) return false;
  try {
    const all = scr.getAllDisplays();
    const target = (preferredDisplayId !== null ? all.find((d) => d.id === preferredDisplayId) : undefined) ?? scr.getPrimaryDisplay();
    const wa = cloneRect(target.workArea);
    const edgeX = side === "right" ? wa.x + wa.width : wa.x;
    return all.some((d) => {
      if (d.id === target.id) return false;
      const other = cloneRect(d.workArea);
      const touchesEdge = side === "right"
        ? Math.abs(other.x - edgeX) <= 4
        : Math.abs(other.x + other.width - edgeX) <= 4;
      if (!touchesEdge) return false;
      return other.y < y + height && other.y + other.height > y;
    });
  } catch {
    return false;
  }
}

export function getDisplayForRect(rect: StickyRect): DisplayMetrics {
  const scr = getElectronScreen();
  if (!scr) return fallbackDisplayMetrics();
  try {
    const all = scr.getAllDisplays();
    const target = typeof scr.getDisplayMatching === "function"
      ? scr.getDisplayMatching(rect)
      : scr.getPrimaryDisplay();
    return buildDisplayMetrics(target, all);
  } catch {
    return fallbackDisplayMetrics();
  }
}

export function getDisplayForPoint(point: { x: number; y: number }): DisplayMetrics {
  const scr = getElectronScreen();
  if (!scr) return fallbackDisplayMetrics();
  try {
    const all = scr.getAllDisplays();
    const target = typeof scr.getDisplayNearestPoint === "function"
      ? scr.getDisplayNearestPoint(point)
      : scr.getPrimaryDisplay();
    return buildDisplayMetrics(target, all);
  } catch {
    return fallbackDisplayMetrics();
  }
}

export function getCursorScreenPoint(): { x: number; y: number } | null {
  try {
    const scr = getElectronScreen();
    return scr && typeof scr.getCursorScreenPoint === "function" ? scr.getCursorScreenPoint() : null;
  } catch {
    return null;
  }
}

export function readRibbonWidth(doc: Document = document): number {
  const view = doc.defaultView ?? window;
  const raw = view.getComputedStyle(doc.body).getPropertyValue("--ribbon-width").trim();
  const parsed = Number.parseFloat(raw);
  if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
  const el = doc.querySelector(".workspace-ribbon") ?? document.querySelector(".workspace-ribbon");
  if (el) {
    const w = Math.round(el.getBoundingClientRect().width);
    if (w > 0) return w;
  }
  return 44;
}

export function readEdgeSnapThreshold(): number {
  return readRibbonWidth();
}

/**
 * Finds a non-overlapping screen position for a minimized icon window inside `workArea`.
 */
export function computeNonOverlappingIconPos(
  desired: { x: number; y: number },
  size: number,
  existing: StickyRect[],
  workArea: StickyRect,
  gap = 8,
): { x: number; y: number } {
  const maxX = Math.max(workArea.x, workArea.x + workArea.width - size);
  const maxY = Math.max(workArea.y, workArea.y + workArea.height - size);
  const x = Math.max(workArea.x, Math.min(maxX, desired.x));
  let y = Math.max(workArea.y, Math.min(maxY, desired.y));
  const step = size + gap;
  for (let i = 0; i < existing.length + 1; i += 1) {
    const overlaps = existing.some(
      (r) => Math.abs(r.x - x) < size && Math.abs(r.y - y) < size,
    );
    if (!overlaps) break;
    y += step;
    if (y > maxY) {
      y = workArea.y;
    }
  }
  return { x, y };
}
