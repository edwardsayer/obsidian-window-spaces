/**
 * Sticky Space native-variable-only chrome injector & teardown helpers.
 * Zero hardcoded px values; reuses Obsidian CSS variables and native classes.
 */

import { setIcon } from "obsidian";

export const STICKY_STYLE_ID = "window-spaces-sticky-style";
export const STICKY_RAIL_PANEL_CLASS = "window-spaces-sticky-rail-panel-win";
export const STICKY_RAIL_LEFT_CLASS = "window-spaces-sticky-rail-side-left";
export const STICKY_RAIL_RIGHT_CLASS = "window-spaces-sticky-rail-side-right";
export const STICKY_RAIL_FLUSH_EDGE_CLASS = "window-spaces-sticky-rail-flush-edge";
export const STICKY_PANEL_OPEN_CLASS = "window-spaces-sticky-panel-open";
export const STICKY_FLOAT_CLASS = "window-spaces-sticky-float-win";
export const STICKY_SIMPLIFY_CLASS = "window-spaces-sticky-simplify";
export const STICKY_COLLAPSED_CLASS = "window-spaces-sticky-collapsed";
export const STICKY_COLLAPSED_PILL_CLASS = "window-spaces-sticky-collapsed-pill";
export const STICKY_RAIL_DRAGGING_CLASS = "window-spaces-sticky-rail-dragging";
export const STICKY_SHADE_CLASS = "window-spaces-sticky-shade";
export const STICKY_ICON_CLASS = "window-spaces-sticky-icon";
export const STICKY_ICON_BADGE_CLASS = "window-spaces-sticky-icon-badge";
export const STICKY_FLASH_CLASS = "window-spaces-sticky-flash";
export const STICKY_TAB_CONTROLS_CLASS = "window-spaces-sticky-tab-controls";
export const STICKY_RAIL_CLASS = "window-spaces-sticky-rail";
export const STICKY_NOTE_TINT_CLASS = "has-sticky-note-tint";

/** Preset palette for per-note `sticky-color` frontmatter overrides. */
export const STICKY_NOTE_COLOR_PRESETS: Record<string, string> = {
  yellow: "#eab308",
  amber: "#f59e0b",
  pink: "#ec4899",
  rose: "#f43f5e",
  blue: "#3b82f6",
  cyan: "#06b6d4",
  green: "#10b981",
  purple: "#8b5cf6",
  indigo: "#6366f1",
};

/**
 * Resolves the effective Sticky Note tint color for a floating note:
 * 1. Frontmatter `sticky-color` (or `stickyColor`) takes precedence.
 *    `"none"` / `"off"` / `"transparent"` / `false` explicitly disables tinting.
 * 2. Falls back to the Space's Frame color (`spaceColor`).
 * 3. Returns `null` when neither is set.
 */
export function resolveStickyNoteColor(
  frontmatter: Record<string, unknown> | null | undefined,
  spaceColor?: string | null,
): string | null {
  if (frontmatter) {
    const raw = "sticky-color" in frontmatter
      ? frontmatter["sticky-color"]
      : "stickyColor" in frontmatter
        ? frontmatter.stickyColor
        : undefined;
    if (raw === false) return null;
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed.length > 0) {
        const lower = trimmed.toLowerCase();
        if (lower === "none" || lower === "off" || lower === "transparent") {
          return null;
        }
        return STICKY_NOTE_COLOR_PRESETS[lower] ?? trimmed;
      }
    }
  }
  const fallback = typeof spaceColor === "string" ? spaceColor.trim() : "";
  return fallback.length > 0 ? fallback : null;
}

const STICKY_CSS = [
  /* Hide status bars / native ribbons / Window Spaces activity bar inside Sticky Space windows */
  `.${STICKY_RAIL_PANEL_CLASS} .status-bar,`,
  `.${STICKY_FLOAT_CLASS} .status-bar,`,
  `.${STICKY_RAIL_PANEL_CLASS} .window-spaces-layout-status,`,
  `.${STICKY_FLOAT_CLASS} .window-spaces-layout-status,`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-ribbon,`,
  `.${STICKY_FLOAT_CLASS} .workspace-ribbon,`,
  `.${STICKY_RAIL_PANEL_CLASS} .window-spaces-activity-bar,`,
  `.${STICKY_FLOAT_CLASS} .window-spaces-activity-bar,`,
  `.${STICKY_FLOAT_CLASS} .mod-left-split,`,
  `.${STICKY_FLOAT_CLASS} .mod-right-split { display: none !important; }`,

  /* Hide native min/max/close buttons so integrated tab-bar controls sit on the far right */
  `.${STICKY_RAIL_PANEL_CLASS} .titlebar-button-container.mod-right,`,
  `.${STICKY_FLOAT_CLASS} .titlebar-button-container.mod-right { display: none !important; }`,

  /* ---- Unified Rail + Side Panel Window (Left & Right) ---- */
  `.${STICKY_RAIL_PANEL_CLASS} .tooltip { display: none !important; }`,
  /* Rail + Side Panel never displays the top-left folded-corner decoration (Float Note still respects Space setting) */
  `body.is-popout-window.${STICKY_RAIL_PANEL_CLASS}.has-window-space-folded-corner::before {`,
  `  display: none !important;`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS}:not(.${STICKY_PANEL_OPEN_CLASS}) .workspace-split.mod-root {`,
  `  display: none !important;`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS}.${STICKY_PANEL_OPEN_CLASS}:not(.${STICKY_RAIL_RIGHT_CLASS}) .workspace-split.mod-root {`,
  `  margin-left: calc(var(--ribbon-width) + var(--sticky-rail-edge-bleed, 0em));`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS}.${STICKY_PANEL_OPEN_CLASS}.${STICKY_RAIL_RIGHT_CLASS} .workspace-split.mod-root {`,
  `  margin-left: 0;`,
  `  margin-right: calc(var(--ribbon-width) + var(--sticky-rail-edge-bleed, 0em));`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS}.${STICKY_PANEL_OPEN_CLASS}.${STICKY_RAIL_FLUSH_EDGE_CLASS}:not(.${STICKY_RAIL_RIGHT_CLASS}) .workspace-split.mod-root {`,
  `  margin-left: calc(var(--ribbon-width) - var(--size-2-2) + var(--sticky-rail-edge-bleed, 0em));`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS}.${STICKY_PANEL_OPEN_CLASS}.${STICKY_RAIL_FLUSH_EDGE_CLASS}.${STICKY_RAIL_RIGHT_CLASS} .workspace-split.mod-root {`,
  `  margin-left: 0;`,
  `  margin-right: calc(var(--ribbon-width) - var(--size-2-2) + var(--sticky-rail-edge-bleed, 0em));`,
  `}`,
  /* Hide the Space outer border & corner radius on the screen-touching edge when Rail is expanded */
  `body.is-popout-window.${STICKY_RAIL_PANEL_CLASS}.${STICKY_RAIL_FLUSH_EDGE_CLASS}:not(.${STICKY_RAIL_RIGHT_CLASS}).has-window-space-border::after {`,
  `  inset: 0 0 0 calc(-1 * var(--window-space-border-inset, var(--border-width))) !important;`,
  `  border-top-left-radius: 0 !important;`,
  `  border-bottom-left-radius: 0 !important;`,
  `}`,
  `body.is-popout-window.${STICKY_RAIL_PANEL_CLASS}.${STICKY_RAIL_FLUSH_EDGE_CLASS}.${STICKY_RAIL_RIGHT_CLASS}.has-window-space-border::after {`,
  `  inset: 0 calc(-1 * var(--window-space-border-inset, var(--border-width))) 0 0 !important;`,
  `  border-top-right-radius: 0 !important;`,
  `  border-bottom-right-radius: 0 !important;`,
  `}`,

  /* Native Obsidian Side Panel styling */
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tabs,`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-leaf-content {`,
  `  background-color: var(--background-secondary);`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-leaf-content .view-content {`,
  `  background-color: transparent;`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS} .view-header,`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-inner-title,`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-inner-close-button,`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-close-button,`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-new-tab,`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-tab-list {`,
  `  display: none !important;`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-container {`,
  `  height: var(--header-height) !important;`,
  `  padding: 0 var(--size-4-2) !important;`,
  `  margin: 0 !important;`,
  `  background: var(--background-secondary);`,
  `  display: flex !important;`,
  `  align-items: center !important;`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-container-inner {`,
  `  flex: 0 0 auto !important;`,
  `  overflow-x: hidden !important;`,
  `  display: flex !important;`,
  `  align-items: center !important;`,
  `  height: auto !important;`,
  `  margin: 0 !important;`,
  `  padding: 0 !important;`,
  `  gap: var(--size-2-1);`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header {`,
  `  width: var(--sidebar-tab-width, var(--size-4-8)) !important;`,
  `  height: auto !important;`,
  `  min-width: 0 !important; max-width: none !important;`,
  `  flex: 0 0 var(--sidebar-tab-width, var(--size-4-8)) !important;`,
  `  padding: 0 !important; margin: 0 !important;`,
  `  border: none !important; box-shadow: none !important;`,
  `  background: transparent !important;`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header::before,`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header::after,`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-inner::after {`,
  `  display: none !important; border: none !important; background: none !important;`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-inner {`,
  `  width: 100% !important;`,
  `  height: calc(var(--icon-size) + 2 * var(--size-2-2)) !important;`,
  `  padding: 0 var(--size-4-2) !important; margin: 0 !important;`,
  `  border: none !important;`,
  `  border-radius: var(--clickable-icon-radius, var(--radius-s)) !important;`,
  `  display: flex !important;`,
  `  justify-content: center !important; align-items: center !important;`,
  `  background: transparent;`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header:hover .workspace-tab-header-inner,`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header.is-active .workspace-tab-header-inner {`,
  `  background-color: var(--background-modifier-hover) !important;`,
  `  color: var(--tab-text-color-active, var(--text-normal)) !important;`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-inner-icon {`,
  `  display: inline-flex !important; align-items: center !important;`,
  `  justify-content: center !important; margin: 0 !important; padding: 0 !important;`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS} .workspace-tab-header-spacer,`,
  `.${STICKY_FLOAT_CLASS} .workspace-tab-header-spacer {`,
  `  display: flex !important; flex: 1 1 auto !important;`,
  `}`,

  /* ---- Rail (fixed left or right strip inside the unified window) ---- */
  `.${STICKY_RAIL_CLASS} {`,
  `  position: fixed; top: 0; bottom: 0; left: 0;`,
  `  width: calc(var(--ribbon-width) + var(--sticky-rail-edge-bleed, 0em));`,
  `  padding: var(--size-2-2) 0 var(--size-2-2) var(--sticky-rail-edge-bleed, 0em);`,
  `  box-sizing: border-box;`,
  `  z-index: calc(var(--layer-notice) + 1);`,
  `  display: flex; flex-direction: column; align-items: center;`,
  `  gap: var(--size-2-1);`,
  `  background: var(--background-secondary);`,
  `  border-right: var(--border-width) solid var(--background-modifier-border);`,
  `  overflow: hidden; user-select: none;`,
  `}`,
  `.${STICKY_RAIL_RIGHT_CLASS} .${STICKY_RAIL_CLASS} {`,
  `  left: auto; right: 0;`,
  `  padding: var(--size-2-2) var(--sticky-rail-edge-bleed, 0em) var(--size-2-2) 0;`,
  `  border-right: none;`,
  `  border-left: var(--border-width) solid var(--background-modifier-border);`,
  `}`,
  /* When flushed against screen edge, trim visible Rail width by --size-2-2 (4px) and shift content toward the bezel so screen-side padding halves (~3px vs ~7px) */
  `.${STICKY_RAIL_PANEL_CLASS}.${STICKY_RAIL_FLUSH_EDGE_CLASS}:not(.${STICKY_RAIL_RIGHT_CLASS}) .${STICKY_RAIL_CLASS} {`,
  `  width: calc(var(--ribbon-width) - var(--size-2-2) + var(--sticky-rail-edge-bleed, 0em));`,
  `  padding-right: var(--size-2-2);`,
  `}`,
  `.${STICKY_RAIL_PANEL_CLASS}.${STICKY_RAIL_FLUSH_EDGE_CLASS}.${STICKY_RAIL_RIGHT_CLASS} .${STICKY_RAIL_CLASS} {`,
  `  width: calc(var(--ribbon-width) - var(--size-2-2) + var(--sticky-rail-edge-bleed, 0em));`,
  `  padding-left: var(--size-2-2);`,
  `}`,
  /* When only Rail is shown (Side Panel closed & not auto-hidden), fill the window width and hide Rail's inner divider so it merges cleanly with the outer popout frame border */
  `.${STICKY_RAIL_PANEL_CLASS}:not(.${STICKY_PANEL_OPEN_CLASS}):not(.${STICKY_COLLAPSED_CLASS}) .${STICKY_RAIL_CLASS} {`,
  `  width: 100%;`,
  `  border-left: none !important;`,
  `  border-right: none !important;`,
  `}`,
  `.${STICKY_COLLAPSED_CLASS} .${STICKY_RAIL_CLASS} {`,
  `  width: 100% !important;`,
  `  border: none !important;`,
  `  background: color-mix(in srgb, var(--window-space-color, var(--interactive-accent)) 12%, var(--background-secondary)) !important;`,
  `  cursor: pointer;`,
  `}`,
  `.${STICKY_COLLAPSED_CLASS} .${STICKY_RAIL_CLASS} > * { opacity: 0; pointer-events: none; }`,
  `.sticky-rail-pill-icon { display: none; }`,
  /* Boundary-edge auto-hide pill: compact rounded square flush against the screen edge with a single expand chevron */
  `.${STICKY_COLLAPSED_PILL_CLASS} .${STICKY_RAIL_CLASS} {`,
  `  width: 100% !important;`,
  `  height: 100% !important;`,
  `  padding: 0 !important;`,
  `  border: none !important;`,
  `  justify-content: center;`,
  `  align-items: center;`,
  `  background: color-mix(in srgb, var(--window-space-color, var(--interactive-accent)) 14%, var(--background-secondary)) !important;`,
  `  cursor: pointer;`,
  `}`,
  `.${STICKY_COLLAPSED_PILL_CLASS}.${STICKY_RAIL_FLUSH_EDGE_CLASS}:not(.${STICKY_RAIL_RIGHT_CLASS}) .${STICKY_RAIL_CLASS} {`,
  `  padding: 0 !important;`,
  `}`,
  `.${STICKY_COLLAPSED_PILL_CLASS}.${STICKY_RAIL_FLUSH_EDGE_CLASS}.${STICKY_RAIL_RIGHT_CLASS} .${STICKY_RAIL_CLASS} {`,
  `  padding: 0 !important;`,
  `}`,
  `.${STICKY_COLLAPSED_PILL_CLASS} .${STICKY_RAIL_CLASS} > *:not(.sticky-rail-pill-icon) {`,
  `  display: none !important;`,
  `}`,
  `.${STICKY_COLLAPSED_PILL_CLASS} .sticky-rail-pill-icon {`,
  `  display: flex !important;`,
  `  align-items: center;`,
  `  justify-content: center;`,
  `  width: 100%;`,
  `  height: 100%;`,
  `  color: var(--window-space-color, var(--text-muted));`,
  `  opacity: 1 !important;`,
  `  pointer-events: none;`,
  `}`,
  `.${STICKY_COLLAPSED_PILL_CLASS} .sticky-rail-pill-icon svg {`,
  `  width: var(--icon-xs);`,
  `  height: var(--icon-xs);`,
  `}`,

  /* Space Theme Visualization accents for Sticky Rail (no frame color on active button — matches Activity Bar) */
  `body.has-window-space-color.has-space-accents-activity-bar .${STICKY_RAIL_CLASS} {`,
  `  background: color-mix(in srgb, var(--window-space-color) 12%, var(--background-secondary));`,
  `  border-color: color-mix(in srgb, var(--window-space-color) 35%, var(--background-modifier-border));`,
  `}`,
  `body.has-window-space-color.has-space-accents-activity-bar .${STICKY_RAIL_CLASS} .sticky-rail-sep {`,
  `  background: color-mix(in srgb, var(--window-space-color) 35%, var(--background-modifier-border));`,
  `}`,

  `.sticky-rail-grip {`,
  `  width: 100%; height: var(--size-4-6);`,
  `  display: flex; align-items: center; justify-content: center;`,
  `  color: var(--text-faint); cursor: grab; flex: none;`,
  `}`,
  `.sticky-rail-grip:active { cursor: grabbing; }`,
  `.${STICKY_RAIL_DRAGGING_CLASS} .${STICKY_RAIL_CLASS} {`,
  `  box-shadow: inset 0 0 0 var(--border-width) var(--window-space-color, var(--interactive-accent));`,
  `  border-color: var(--window-space-color, var(--interactive-accent));`,
  `}`,
  `.${STICKY_RAIL_DRAGGING_CLASS} .sticky-rail-grip {`,
  `  color: var(--window-space-color, var(--interactive-accent)); cursor: grabbing;`,
  `}`,
  `.sticky-rail-sep {`,
  `  width: calc(var(--ribbon-width) - var(--size-4-4));`,
  `  height: var(--border-width);`,
  `  background: var(--background-modifier-border);`,
  `  margin: var(--size-2-1) 0; flex: none;`,
  `}`,
  `.sticky-rail-spacer { flex: 1; }`,
  `.${STICKY_RAIL_CLASS} .clickable-icon {`,
  `  -webkit-app-region: no-drag;`,
  `  flex: 0 0 auto;`,
  `  width: calc(var(--icon-l) + 2 * var(--size-2-3));`,
  `  height: calc(var(--icon-l) + 2 * var(--size-2-2));`,
  `  padding: var(--size-2-2) var(--size-2-3);`,
  `  border: none;`,
  `  border-radius: var(--clickable-icon-radius, var(--radius-s));`,
  `  background: transparent;`,
  `}`,
  `.${STICKY_RAIL_CLASS} .clickable-icon:hover {`,
  `  background-color: var(--background-modifier-hover);`,
  `  color: var(--icon-color-hover, var(--text-normal));`,
  `}`,
  `.${STICKY_RAIL_CLASS} .clickable-icon.is-active {`,
  `  color: var(--tab-text-color-active, var(--text-normal));`,
  `  background-color: var(--background-modifier-hover);`,
  `  border: none !important;`,
  `  box-shadow: none !important;`,
  `}`,

  /* ---- Integrated Tab-Bar Controls (far right of Side Panel & Float View) ---- */
  `.${STICKY_TAB_CONTROLS_CLASS},`,
  `.${STICKY_TAB_CONTROLS_CLASS} * {`,
  `  -webkit-app-region: no-drag !important;`,
  `  pointer-events: auto !important;`,
  `}`,
  `.${STICKY_TAB_CONTROLS_CLASS} {`,
  `  position: relative; z-index: var(--layer-popover);`,
  `  display: flex; align-items: center; gap: var(--size-2-1);`,
  `  margin-left: auto; padding-left: var(--size-4-2);`,
  `  flex: none;`,
  `}`,
  `.${STICKY_TAB_CONTROLS_CLASS} .clickable-icon {`,
  `  padding: var(--size-2-1);`,
  `}`,
  `.${STICKY_TAB_CONTROLS_CLASS} .clickable-icon.is-active {`,
  `  color: var(--window-space-color, var(--interactive-accent));`,
  `}`,

  /* ---- Float View ---- */
  `.${STICKY_FLOAT_CLASS} .workspace-tab-header-container {`,
  `  padding-right: var(--size-4-2) !important;`,
  `}`,
  `.${STICKY_FLOAT_CLASS} .workspace-tab-header.is-active {`,
  `  cursor: pointer;`,
  `}`,
  /* In Stacked Tabs mode, no tab headers sit in the titlebar; enable pointer handling on the spacer for click-to-shade + drag + dblclick maximize */
  `.${STICKY_FLOAT_CLASS} .workspace-tabs.mod-stacked .workspace-tab-header-spacer {`,
  `  -webkit-app-region: no-drag !important;`,
  `  cursor: pointer;`,
  `}`,
  `.${STICKY_FLASH_CLASS} .workspace-tab-header-container {`,
  `  background: var(--background-modifier-hover);`,
  `  box-shadow: inset 0 0 0 var(--size-2-1) var(--window-space-color, var(--interactive-accent));`,
  `}`,

  `.${STICKY_SIMPLIFY_CLASS} .view-header {`,
  `  display: none !important;`,
  `}`,

  /* ---- Sticky Note Paper Tint (Space Frame Color or Per-Note Frontmatter Override) ---- */
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} {`,
  `  --tab-container-background: color-mix(in srgb, var(--sticky-note-bg-color) 24%, var(--titlebar-background));`,
  `  --tab-background-active: color-mix(in srgb, var(--sticky-note-bg-color) 16%, var(--background-primary));`,
  `  --tab-stacked-header-bg: var(--tab-container-background);`,
  `}`,
  `body.theme-dark.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} {`,
  `  --tab-container-background: color-mix(in srgb, var(--sticky-note-bg-color) 21%, var(--titlebar-background));`,
  `  --tab-background-active: color-mix(in srgb, var(--sticky-note-bg-color) 13%, var(--background-primary));`,
  `  --tab-stacked-header-bg: var(--tab-container-background);`,
  `}`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-tabs.mod-stacked .workspace-leaf,`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-leaf-content,`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-leaf-content .view-content,`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .markdown-source-view,`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .markdown-reading-view {`,
  `  background-color: var(--tab-background-active) !important;`,
  `}`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-tab-header-container {`,
  `  background-color: var(--tab-container-background) !important;`,
  `}`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-tab-header-container-inner,`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-tab-header-spacer,`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-tab-header-tab-list,`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-tab-header-new-tab,`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-tab-header-container .workspace-tab-header:not(.is-active) {`,
  `  background-color: transparent !important;`,
  `}`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-tabs.mod-stacked .workspace-tab-header:not(.is-active) {`,
  `  background-color: var(--tab-container-background) !important;`,
  `}`,
  `.${STICKY_FLOAT_CLASS}.${STICKY_NOTE_TINT_CLASS} .workspace-tab-header.is-active {`,
  `  background-color: var(--tab-background-active) !important;`,
  `}`,

  /* ---- sticky.icon: Shade (titlebar collapse) & Mini Icon ---- */
  `.${STICKY_SHADE_CLASS} .workspace-tab-container {`,
  `  display: none !important;`,
  `}`,
  `.${STICKY_ICON_BADGE_CLASS} {`,
  `  display: none;`,
  `}`,
  `.${STICKY_ICON_CLASS} .workspace-split.mod-root,`,
  `.${STICKY_ICON_CLASS} .workspace-tab-header-container {`,
  `  display: none !important;`,
  `}`,
  `.${STICKY_ICON_CLASS} .${STICKY_ICON_BADGE_CLASS} {`,
  `  position: fixed; inset: 0; z-index: var(--layer-modal);`,
  `  display: flex; align-items: center; justify-content: center;`,
  `  background: var(--background-secondary);`,
  `  border: var(--border-width) solid var(--window-space-color, var(--interactive-accent));`,
  `  color: var(--window-space-color, var(--interactive-accent));`,
  `  cursor: pointer; user-select: none;`,
  `  -webkit-app-region: no-drag !important;`,
  `}`,
  `.${STICKY_ICON_BADGE_CLASS}:hover {`,
  `  background: var(--background-modifier-hover);`,
  `}`,
].join("\n");

export function ensureStickyStyle(doc: Document): void {
  const existing = doc.getElementById(STICKY_STYLE_ID);
  if (existing) {
    if (existing.textContent !== STICKY_CSS) {
      existing.textContent = STICKY_CSS;
    }
    return;
  }
  doc.head.createEl("style", {
    attr: { id: STICKY_STYLE_ID },
    text: STICKY_CSS,
  });
}

export function createStickyIconButton(
  parentEl: HTMLElement,
  iconName: string,
  hint: string,
  onClick: (ev: MouseEvent) => void,
  useNativeTitleOnly = false,
): HTMLButtonElement {
  const attr: Record<string, string> = { type: "button", title: hint };
  if (!useNativeTitleOnly) {
    attr["aria-label"] = hint;
  }
  const btn = parentEl.createEl("button", {
    cls: "clickable-icon",
    attr,
  });
  setIcon(btn, iconName);
  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    onClick(ev);
  });
  return btn;
}

export function removeStickyChromeFromDocument(doc: Document): void {
  doc.getElementById(STICKY_STYLE_ID)?.remove();
  doc.querySelector(`.${STICKY_RAIL_CLASS}`)?.remove();
  doc.querySelector(`.${STICKY_ICON_BADGE_CLASS}`)?.remove();
  for (const el of Array.from(doc.querySelectorAll(`.${STICKY_TAB_CONTROLS_CLASS}`))) {
    el.remove();
  }
  doc.body.style.removeProperty("--sticky-note-bg-color");
  doc.body.style.removeProperty("--sticky-rail-edge-bleed");
  doc.body.classList.remove(
    STICKY_RAIL_PANEL_CLASS,
    STICKY_RAIL_LEFT_CLASS,
    STICKY_RAIL_RIGHT_CLASS,
    STICKY_RAIL_FLUSH_EDGE_CLASS,
    STICKY_PANEL_OPEN_CLASS,
    STICKY_FLOAT_CLASS,
    STICKY_SIMPLIFY_CLASS,
    STICKY_COLLAPSED_CLASS,
    STICKY_COLLAPSED_PILL_CLASS,
    STICKY_RAIL_DRAGGING_CLASS,
    STICKY_SHADE_CLASS,
    STICKY_ICON_CLASS,
    STICKY_FLASH_CLASS,
    STICKY_NOTE_TINT_CLASS,
  );
}
