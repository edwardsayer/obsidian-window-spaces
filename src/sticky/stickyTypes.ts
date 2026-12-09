/**
 * Formal Sticky Space types and narrow host interface.
 * `src/sticky/` never couples to `PopoutLayoutManager` internals.
 */

import type { ActivityBarItem, StickySpaceLayoutData, WindowLayout } from "../types";

export interface StickyRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StickyRailViewItem {
  viewType: string;
  icon?: string;
  label?: string;
}

export type StickyRailSide = "left" | "right";

export interface StickyHostBridge {
  getSpaces(): WindowLayout[];
  getDefaultRailItems(side?: StickyRailSide): ActivityBarItem[];
  getDefaultActivityBarVisible?(side: StickyRailSide): boolean;
  isGlobalRouteViewsEnabled?(): boolean;
  applySpaceTheme?(win: Window, layout: WindowLayout | null): void;
  showRailContextMenu?(win: Window, evt: MouseEvent, side: StickyRailSide, layout: WindowLayout): void;
  saveSpaces(): Promise<void>;
  loadLegacyPluginData(): Promise<Record<string, unknown> | null>;
  clearLegacyStickyData(): Promise<void>;
  getWindowId(win: Window): string | null;
  isRestoringLayout(): boolean;
  isOpeningRegistryPopout?(): boolean;
  generateId(): string;
  onSpaceStateChanged?(): void;
  onStickyWindowClaimed?(win: Window): void;
}

export type StickyPersistedState = StickySpaceLayoutData;

export const STICKY_DEFAULT_PANEL_WIDTH = 300;
export const STICKY_DEFAULT_COLLAPSED_RATIO = 1 / 6;
export const STICKY_BOUNDS_TOLERANCE_PX = 5;
export const STICKY_DEFAULT_RAIL_VIEW_TYPES = ["file-explorer", "search", "outline", "backlink"];
