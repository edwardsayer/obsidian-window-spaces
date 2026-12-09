/**
 * Pure 3-rule Space Router decision logic (unit-testable without Obsidian DOM).
 * Rules (sticky.space.design.md §4):
 * 1. File already open in a Float View tab -> focus/raise that tab & flash.
 * 2. Active Float View has an unpinned active tab -> reuse that active tab.
 * 3. Active tab is natively pinned -> create a new tab in the active Float View;
 *    no active Float View -> open a new blank Float View popout.
 */

export interface RouteCandidateTab {
  windowId: number;
  leafId: string;
  filePath?: string;
  isActiveInWindow: boolean;
  isPinned: boolean;
  isToolView?: boolean;
}

export type StickyRouteDecision =
  | { kind: "raise-existing"; windowId: number; leafId: string }
  | { kind: "reuse-active-tab"; windowId: number; leafId: string }
  | { kind: "new-tab-in-window"; windowId: number; referenceLeafId: string }
  | { kind: "open-new-float" };

function resolveForWindowTabs(windowTabs: RouteCandidateTab[]): StickyRouteDecision | null {
  const activeTab = windowTabs.find((t) => t.isActiveInWindow) ?? windowTabs[0];
  if (!activeTab) return null;
  if (activeTab.isToolView) {
    // Preserve tool / third-party explorer / AI chat views intact; check if a reusable doc tab exists.
    const docTab = windowTabs.find((t) => !t.isToolView && !t.isPinned);
    if (docTab) {
      return { kind: "reuse-active-tab", windowId: docTab.windowId, leafId: docTab.leafId };
    }
    return null;
  }
  if (!activeTab.isPinned) {
    return { kind: "reuse-active-tab", windowId: activeTab.windowId, leafId: activeTab.leafId };
  }
  return { kind: "new-tab-in-window", windowId: activeTab.windowId, referenceLeafId: activeTab.leafId };
}

export function decideStickyRoute(
  filePath: string,
  activeWindowId: number | null,
  tabs: RouteCandidateTab[],
): StickyRouteDecision {
  // Rule 1: already open in any Float View tab
  const existing = tabs.find((t) => t.filePath === filePath);
  if (existing) {
    return { kind: "raise-existing", windowId: existing.windowId, leafId: existing.leafId };
  }

  // Rule 2 & 3a: find active document tab in active Float View
  if (activeWindowId !== null) {
    const activeTabs = tabs.filter((t) => t.windowId === activeWindowId);
    const activeDecision = resolveForWindowTabs(activeTabs);
    if (activeDecision) return activeDecision;

    // Fallback: if active window was a tool/AI-chat window, reuse another document Float View
    for (const t of tabs) {
      if (t.isToolView || t.windowId === activeWindowId) continue;
      const fallbackDecision = resolveForWindowTabs(tabs.filter((x) => x.windowId === t.windowId));
      if (fallbackDecision) return fallbackDecision;
    }
  }

  // Rule 3b: no eligible document Float View -> open new Float View popout
  return { kind: "open-new-float" };
}
