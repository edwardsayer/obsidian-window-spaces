/**
 * Cross-platform OS window corner radius calculation and Electron display-change
 * subscription utilities. Compensates for OS differences (Win11 / Win10 / macOS /
 * Linux), window frame style, zoom factor, and hotplugged monitor DPI mismatches.
 */

interface ElectronDisplayInfo {
  id: number;
  scaleFactor?: number;
  workArea: { x: number; y: number; width: number; height: number };
}

interface ElectronScreenEvents {
  getPrimaryDisplay(): ElectronDisplayInfo;
  getAllDisplays(): ElectronDisplayInfo[];
  getDisplayMatching?(rect: { x: number; y: number; width: number; height: number }): ElectronDisplayInfo;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

export interface FrameBrowserWindow {
  getBounds(): { x: number; y: number; width: number; height: number };
  setBounds(rect: { x: number; y: number; width: number; height: number }): void;
  isMaximized?(): boolean;
  isFullScreen?(): boolean;
  isMinimized?(): boolean;
}

/**
 * Returns the OS native window corner radius in OS DIPs for a non-maximized window.
 * - Windows 11 (build >= 22000) frameless/hidden/obsidian: 8 DIPs (DWM DWMWCP_ROUND)
 * - Windows 10 (build < 22000) or Windows/Linux native frame: 0 DIPs
 * - macOS: 10 DIPs
 * - Linux frameless: 0 DIPs (overrideable via CSS `--window-space-corner-radius`)
 */
export function detectOsCornerDip(
  platform: string,
  osRelease: string,
  frameStyle: string | null | undefined,
): number {
  if (platform === "darwin") {
    return 10;
  }
  if (frameStyle === "native") {
    return 0;
  }
  if (platform === "win32") {
    const parts = osRelease.split(".");
    const major = Number.parseInt(parts[0] ?? "0", 10);
    const build = Number.parseInt(parts[2] ?? "0", 10);
    if (major > 10 || (major === 10 && Number.isFinite(build) && build >= 22000)) {
      return 8;
    }
    return 0;
  }
  return 0;
}

/**
 * Converts an OS corner radius in DIPs to CSS px, compensating for both Obsidian
 * zoom factor and Chromium renderer DPR lag after external monitor hotplugs
 * (since `window.devicePixelRatio === compositorScale * zoomFactor`).
 */
export function computeFrameCornerRadiusPx(
  baseDip: number,
  displayScaleFactor: number | null | undefined,
  windowDpr: number | null | undefined,
): number {
  if (!Number.isFinite(baseDip) || baseDip <= 0) return 0;
  const dpr = typeof windowDpr === "number" && Number.isFinite(windowDpr) && windowDpr > 0 ? windowDpr : 1;
  const scale = typeof displayScaleFactor === "number" && Number.isFinite(displayScaleFactor) && displayScaleFactor > 0
    ? displayScaleFactor
    : dpr;
  return Math.round(baseDip * (scale / dpr) * 100) / 100;
}

export function getHostPlatformInfo(): { platform: string; release: string } {
  try {
    const winProcess = (window as unknown as { process?: { platform?: string } }).process;
    const req = (window as unknown as { require?: (m: string) => unknown }).require;
    if (typeof req === "function") {
      const osMod = req("os") as { platform?: () => string; release?: () => string } | undefined;
      const platform = typeof osMod?.platform === "function"
        ? osMod.platform()
        : (typeof winProcess?.platform === "string" ? winProcess.platform : "");
      const release = typeof osMod?.release === "function" ? osMod.release() : "";
      return { platform, release };
    }
    return { platform: typeof winProcess?.platform === "string" ? winProcess.platform : "", release: "" };
  } catch {
    return { platform: "", release: "" };
  }
}

function getElectronScreen(): ElectronScreenEvents | null {
  try {
    const req = (window as unknown as { require?: (m: string) => unknown }).require;
    if (typeof req !== "function") return null;
    // INTERNAL API: @electron/remote screen - queries display scaleFactor and listens for hotplug/DPI events.
    const remote = req("@electron/remote") as { screen?: ElectronScreenEvents } | undefined;
    return remote?.screen ?? null;
  } catch {
    return null;
  }
}

export function getFrameBrowserWindow(win: Window): FrameBrowserWindow | null {
  // INTERNAL API: Window.electronWindow - Obsidian attaches BrowserWindow on popout windows.
  const direct = (win as unknown as { electronWindow?: FrameBrowserWindow }).electronWindow;
  if (direct && typeof direct.getBounds === "function") return direct;
  try {
    const req = (win as unknown as { require?: (m: string) => unknown }).require
      ?? (window as unknown as { require?: (m: string) => unknown }).require;
    if (typeof req !== "function") return null;
    // INTERNAL API: @electron/remote.getCurrentWindow - fallback BrowserWindow accessor.
    const remote = req("@electron/remote") as { getCurrentWindow?: () => FrameBrowserWindow } | undefined;
    const bw = remote?.getCurrentWindow?.();
    return bw && typeof bw.getBounds === "function" ? bw : null;
  } catch {
    return null;
  }
}

export function getDisplayScaleFactorForWindow(win: Window): number | null {
  const scr = getElectronScreen();
  if (!scr) return null;
  try {
    const bw = getFrameBrowserWindow(win);
    if (bw && typeof scr.getDisplayMatching === "function") {
      const matched = scr.getDisplayMatching(bw.getBounds());
      if (typeof matched?.scaleFactor === "number" && Number.isFinite(matched.scaleFactor)) {
        return matched.scaleFactor;
      }
    }
    const primary = scr.getPrimaryDisplay();
    return typeof primary?.scaleFactor === "number" && Number.isFinite(primary.scaleFactor)
      ? primary.scaleFactor
      : null;
  } catch {
    return null;
  }
}

/**
 * Subscribes to Electron `screen` display hotplug & metrics changes (`display-added`,
 * `display-removed`, `display-metrics-changed`) with debounce. Returns an unsubscribe fn.
 */
export function subscribeDisplayChanges(
  onChange: () => void,
  debounceMs = 250,
  screenOverride?: ElectronScreenEvents | null,
): () => void {
  const scr = screenOverride !== undefined ? screenOverride : getElectronScreen();
  if (!scr || typeof scr.on !== "function" || typeof scr.removeListener !== "function") {
    return () => {};
  }
  let timer: number | null = null;
  const trigger = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      onChange();
    }, debounceMs);
  };
  const events = ["display-added", "display-removed", "display-metrics-changed"];
  for (const ev of events) {
    scr.on(ev, trigger);
  }
  return () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    for (const ev of events) {
      try {
        scr.removeListener?.(ev, trigger);
      } catch {
        // Ignore teardown errors if remote screen already disposed.
      }
    }
  };
}
