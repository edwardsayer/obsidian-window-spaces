/**
 * Sticky Space third-party & cross-plugin view compatibility registry.
 * Distinguishes document views (reusable by Space Router) from tool/explorer/AI-chat
 * views (preserved intact) and tracks verified / limited / unsupported status.
 */

export type StickyCompatTier = "verified" | "limited" | "unsupported" | "unverified";

export type StickyCompatCategory = "native" | "folder-spaces" | "ai-chat" | "explorer" | "third-party";

export interface StickyCompatInfo {
  viewType: string;
  tier: StickyCompatTier;
  category: StickyCompatCategory;
}

export interface StickyCompatOverrides {
  allowed?: string[];
  blocked?: string[];
}

const DOCUMENT_VIEW_TYPES = new Set<string>([
  "markdown",
  "empty",
  "canvas",
  "image",
  "pdf",
  "webviewer",
  "audio",
  "video",
]);

const BUILTIN_COMPAT_ENTRIES: Record<string, { tier: StickyCompatTier; category: StickyCompatCategory }> = {
  "file-explorer": { tier: "verified", category: "native" },
  search: { tier: "verified", category: "native" },
  outline: { tier: "verified", category: "native" },
  backlink: { tier: "verified", category: "native" },
  bookmarks: { tier: "verified", category: "native" },
  tag: { tier: "verified", category: "native" },
  "outgoing-link": { tier: "verified", category: "native" },
  "all-properties": { tier: "verified", category: "native" },
  markdown: { tier: "verified", category: "native" },
  empty: { tier: "verified", category: "native" },
  canvas: { tier: "verified", category: "native" },
  image: { tier: "verified", category: "native" },
  pdf: { tier: "verified", category: "native" },
  webviewer: { tier: "verified", category: "native" },
  "folder-spaces-explorer": { tier: "verified", category: "folder-spaces" },
  "grid-view": { tier: "limited", category: "explorer" },
  "notebook-navigator": { tier: "limited", category: "explorer" },
  "file-tree-view": { tier: "limited", category: "explorer" },
  "agent-client-chat-view": { tier: "limited", category: "ai-chat" },
  "agent-client-session-manager": { tier: "limited", category: "ai-chat" },
  "yolo-chat-view": { tier: "limited", category: "ai-chat" },
  "yolo-lite-chat-view": { tier: "limited", category: "ai-chat" },
  "infio-copilot-chat-view": { tier: "limited", category: "ai-chat" },
  "yolo-whiteboard": { tier: "unverified", category: "third-party" },
  "notebook-navigator-folder-note-sidebar": { tier: "unsupported", category: "explorer" },
  "notebook-navigator-folder-note-placeholder": { tier: "unsupported", category: "explorer" },
  "floating-notes-view": { tier: "unsupported", category: "third-party" },
};

/**
 * Document/content tabs may be reused by Space Router when opening another note;
 * tool/explorer/AI-chat tabs are preserved so clicking links opens in a document Float View.
 */
export function isStickyDocumentViewType(viewType: string | null | undefined): boolean {
  if (!viewType) return true;
  return DOCUMENT_VIEW_TYPES.has(viewType);
}

/**
 * Resolves the compatibility tier and category for a Obsidian or third-party viewType.
 */
export function getStickyCompatInfo(
  viewType: string,
  overrides?: StickyCompatOverrides,
): StickyCompatInfo {
  if (overrides?.blocked?.includes(viewType)) {
    return { viewType, tier: "unsupported", category: "third-party" };
  }
  if (overrides?.allowed?.includes(viewType)) {
    return { viewType, tier: "verified", category: "third-party" };
  }
  const exact = BUILTIN_COMPAT_ENTRIES[viewType];
  if (exact) {
    return { viewType, ...exact };
  }
  const lower = viewType.toLowerCase();
  if (lower.includes("agent-client") || lower.includes("copilot") || lower.includes("chat")) {
    return { viewType, tier: "limited", category: "ai-chat" };
  }
  if (lower.includes("grid") || lower.includes("navigator") || lower.includes("explorer")) {
    return { viewType, tier: "limited", category: "explorer" };
  }
  return { viewType, tier: "unverified", category: "third-party" };
}
