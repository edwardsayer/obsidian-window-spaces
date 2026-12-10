import type {
  ActivityBarItem,
  StickyFloatLayoutEntry,
  StickyPanelSplitGroup,
  StickyPanelSplitLeaf,
  StickyRailSideState,
  StickySpaceLayoutData,
  WindowLayout,
} from "../types";
import {
  STICKY_DEFAULT_COLLAPSED_RATIO,
  STICKY_DEFAULT_PANEL_WIDTH,
  STICKY_DEFAULT_RAIL_VIEW_TYPES,
  StickyHostBridge,
  StickyRailSide,
  StickyRailViewItem,
  StickyRect,
} from "./stickyTypes";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function sanitizeRect(raw: unknown): StickyRect | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isFiniteNumber(r.x) || !isFiniteNumber(r.y) || !isFiniteNumber(r.width) || !isFiniteNumber(r.height)) {
    return null;
  }
  if (r.width <= 0 || r.height <= 0) return null;
  return {
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.round(r.width),
    height: Math.round(r.height),
  };
}

function sanitizeFloats(raw: unknown): StickyFloatLayoutEntry[] {
  if (!Array.isArray(raw)) return [];
  const result: StickyFloatLayoutEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.length > 0
      ? obj.id
      : typeof obj.floatingId === "string" && obj.floatingId.length > 0
        ? obj.floatingId
        : null;
    if (!id) continue;
    const bounds = sanitizeRect(obj.bounds);
    if (!bounds) continue;
    const filePaths = Array.isArray(obj.filePaths)
      ? obj.filePaths.filter((p): p is string => typeof p === "string" && p.length > 0)
      : undefined;
    const rawOpacity = obj.opacity;
    const opacity = isFiniteNumber(rawOpacity)
      ? Math.min(1, Math.max(0.2, Math.round(rawOpacity * 100) / 100))
      : 1;
    const rawCollapse = obj.collapseMode;
    const collapseMode: StickyFloatLayoutEntry["collapseMode"] =
      rawCollapse === "shade" || rawCollapse === "icon" ? rawCollapse : "none";
    const rawIconPos = obj.iconPos && typeof obj.iconPos === "object" ? (obj.iconPos as Record<string, unknown>) : null;
    const iconPos = rawIconPos && isFiniteNumber(rawIconPos.x) && isFiniteNumber(rawIconPos.y)
      ? { x: Math.round(rawIconPos.x), y: Math.round(rawIconPos.y) }
      : undefined;
    result.push({
      id,
      bounds,
      onTop: Boolean(obj.onTop),
      simplify: typeof obj.simplify === "boolean" ? obj.simplify : true,
      opacity,
      skipTaskbar: obj.skipTaskbar === true,
      collapseMode,
      ...(iconPos ? { iconPos } : {}),
      filePath: typeof obj.filePath === "string" ? obj.filePath : undefined,
      filePaths: filePaths && filePaths.length > 0 ? filePaths : undefined,
    });
  }
  return result;
}

export function createDefaultStickyRailSideState(): StickyRailSideState {
  return {
    offsetYRatio: 0.3,
    displayId: null,
    autoHide: false,
  };
}

export function createDefaultStickyLayoutData(): StickySpaceLayoutData {
  return {
    active: false,
    panelWidth: STICKY_DEFAULT_PANEL_WIDTH,
    collapsedRatio: STICKY_DEFAULT_COLLAPSED_RATIO,
    rail: createDefaultStickyRailSideState(),
    rightRail: createDefaultStickyRailSideState(),
    floats: [],
  };
}

function sanitizePanelSplits(raw: unknown): StickyPanelSplitGroup[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const groups: StickyPanelSplitGroup[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (!Array.isArray(obj.leaves)) continue;
    const leaves: StickyPanelSplitLeaf[] = [];
    for (const rawLeaf of obj.leaves) {
      if (!rawLeaf || typeof rawLeaf !== "object") continue;
      const leafObj = rawLeaf as Record<string, unknown>;
      if (typeof leafObj.type !== "string" || leafObj.type.trim().length === 0) continue;
      const state = leafObj.state && typeof leafObj.state === "object" && !Array.isArray(leafObj.state)
        ? { ...(leafObj.state as Record<string, unknown>) }
        : undefined;
      leaves.push({
        type: leafObj.type.trim(),
        ...(state ? { state } : {}),
      });
    }
    if (leaves.length === 0) continue;
    const activeIndex = isFiniteNumber(obj.activeIndex) && obj.activeIndex >= 0 && obj.activeIndex < leaves.length
      ? Math.floor(obj.activeIndex)
      : undefined;
    groups.push({
      leaves,
      ...(activeIndex !== undefined ? { activeIndex } : {}),
    });
  }
  return groups.length > 0 ? groups : undefined;
}

function sanitizeRailSideState(raw: unknown): StickyRailSideState {
  const defaults = createDefaultStickyRailSideState();
  const railRaw = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const offsetYRatio = isFiniteNumber(railRaw.offsetYRatio)
    ? Math.max(0, Math.min(1, railRaw.offsetYRatio))
    : defaults.offsetYRatio;
  const displayId = isFiniteNumber(railRaw.displayId) ? railRaw.displayId : null;
  const autoHide = Boolean(railRaw.autoHide);
  const panelPinned = Boolean(railRaw.panelPinned);
  const panelOpen = Boolean(railRaw.panelOpen);
  const activePanel = typeof railRaw.activePanel === "string" && railRaw.activePanel.trim().length > 0
    ? railRaw.activePanel.trim()
    : undefined;
  const panelSplits = sanitizePanelSplits(railRaw.panelSplits);
  const floatingId = typeof railRaw.floatingId === "string" && railRaw.floatingId.length > 0
    ? railRaw.floatingId
    : undefined;
  const rawKnownIds = Array.isArray(railRaw.knownFloatingIds)
    ? railRaw.knownFloatingIds.filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
  const knownFloatingIds = Array.from(new Set(floatingId ? [floatingId, ...rawKnownIds] : rawKnownIds)).slice(0, 12);
  return {
    offsetYRatio,
    displayId,
    autoHide,
    ...(panelPinned ? { panelPinned } : {}),
    ...(panelOpen ? { panelOpen } : {}),
    ...(activePanel ? { activePanel } : {}),
    ...(panelSplits ? { panelSplits } : {}),
    ...(floatingId ? { floatingId } : {}),
    ...(knownFloatingIds.length > 0 ? { knownFloatingIds } : {}),
  };
}

export function sanitizeStickyLayoutData(raw: unknown): StickySpaceLayoutData {
  const defaults = createDefaultStickyLayoutData();
  if (!raw || typeof raw !== "object") return defaults;
  const data = raw as Record<string, unknown>;

  const rail = sanitizeRailSideState(data.rail);
  const rightRail = sanitizeRailSideState(data.rightRail);

  const panelWidth = isFiniteNumber(data.panelWidth) && data.panelWidth >= 180
    ? Math.round(data.panelWidth)
    : defaults.panelWidth;
  const collapsedRatio = isFiniteNumber(data.collapsedRatio) && data.collapsedRatio > 0 && data.collapsedRatio <= 1
    ? data.collapsedRatio
    : defaults.collapsedRatio;

  return {
    active: Boolean(data.active),
    panelWidth,
    collapsedRatio,
    rail,
    rightRail,
    floats: sanitizeFloats(data.floats),
  };
}

export function resolveRailItemsForSpace(
  layout: WindowLayout,
  defaultItems: ActivityBarItem[],
  side: StickyRailSide = "left",
): StickyRailViewItem[] {
  const spaceItems = layout.activityBars?.[side]?.items;
  const source = spaceItems && spaceItems.length > 0 ? spaceItems : defaultItems;
  if (source && source.length > 0) {
    return source.map((item) => ({
      viewType: item.viewType,
      icon: item.icon,
      label: item.label,
    }));
  }
  return STICKY_DEFAULT_RAIL_VIEW_TYPES.map((viewType) => ({ viewType }));
}

export function resolveRailSideVisibility(
  layout: WindowLayout,
  getDefaultVisible?: (side: StickyRailSide) => boolean,
): { left: boolean; right: boolean } {
  const defaultLeft = getDefaultVisible ? getDefaultVisible("left") : true;
  const defaultRight = getDefaultVisible ? getDefaultVisible("right") : false;
  const left = layout.activityBars?.left?.show ?? defaultLeft;
  const right = layout.activityBars?.right?.show ?? defaultRight;
  if (!left && !right) {
    return { left: true, right: false };
  }
  return { left, right };
}

/**
 * Stores Sticky Space state directly on `WindowLayout` (`mode: "sticky"`, `sticky: StickySpaceLayoutData`),
 * supporting multiple Sticky Spaces and preserving all Float View tabs across close/reopen.
 */
export class StickyStore {
  constructor(private readonly host: StickyHostBridge) {}

  findStickySpaces(): WindowLayout[] {
    return this.host.getSpaces().filter((s) => s.mode === "sticky");
  }

  findSpaceById(spaceId: string): WindowLayout | undefined {
    return this.host.getSpaces().find((s) => s.id === spaceId && s.mode === "sticky");
  }

  ensureDefaultStickySpace(initialData?: StickySpaceLayoutData): WindowLayout {
    const existing = this.findStickySpaces()[0];
    if (existing) {
      existing.sticky = sanitizeStickyLayoutData(existing.sticky);
      return existing;
    }
    const now = Date.now();
    const created: WindowLayout = {
      id: this.host.generateId(),
      name: "Sticky Space",
      mode: "sticky",
      autoSave: true,
      timestamp: now,
      createdAt: now,
      updatedAt: now,
      icon: "sticky-note",
      windowState: { size: { width: 520, height: 440 } },
      workspace: { layout: {}, leaves: [] },
      metadata: {
        fileCount: 0,
        tabCount: 0,
        splitCount: 0,
        createdAt: new Date(now).toISOString(),
        obsidianVersion: "",
        pluginVersion: "",
      },
      sticky: initialData ?? createDefaultStickyLayoutData(),
    };
    this.host.getSpaces().push(created);
    return created;
  }

  async migrateLegacyIfNeeded(): Promise<void> {
    try {
      const legacyRoot = await this.host.loadLegacyPluginData();
      if (!legacyRoot || !legacyRoot.sticky || typeof legacyRoot.sticky !== "object") return;
      const migrated = sanitizeStickyLayoutData(legacyRoot.sticky);
      const existing = this.findStickySpaces()[0];
      if (!existing) {
        this.ensureDefaultStickySpace(migrated);
        await this.host.saveSpaces();
      }
      await this.host.clearLegacyStickyData();
    } catch {
      // Never block startup on legacy migration.
    }
  }

  async saveSpace(layout: WindowLayout, data: StickySpaceLayoutData): Promise<void> {
    layout.mode = "sticky";
    layout.sticky = { ...data };
    layout.updatedAt = Date.now();
    await this.host.saveSpaces();
  }
}
