/**
 * Sticky Mode chrome class constants, icon button factory & teardown helpers.
 * All Sticky Mode CSS rules live in `styles.css` (auto-loaded by Obsidian in
 * both the main window and popout windows).
 */

import { setIcon } from "obsidian";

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
