import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { decideStickyRoute, RouteCandidateTab } from "../src/sticky/stickyRouter";
import { getStickyCompatInfo, isStickyDocumentViewType } from "../src/sticky/stickyCompat";
import { PopoutLayoutEngine } from "../src/shared/popoutLayout";
import {
  acquirePopoutLayoutEngine,
  isPopoutRegistryOpeningWindow,
  releasePopoutLayoutEngine,
} from "../src/shared/popoutLayoutRegistry";
import {
  createDefaultStickyLayoutData,
  resolveRailItemsForSpace,
  resolveRailSideVisibility,
  sanitizeStickyLayoutData,
  StickyStore,
} from "../src/sticky/stickyStore";
import { StickyHostBridge } from "../src/sticky/stickyTypes";
import {
  applyBoundsWithTolerance,
  computeEdgeSnap,
  computeNonOverlappingIconPos,
  computeSafeInwardRailRect,
  ElectronBrowserWindow,
  isWithinBoundsTolerance,
  readEdgeSnapThreshold,
} from "../src/sticky/stickyWindow";
import type { ActivityBarItem, WindowLayout } from "../src/types";
import {
  removeStickyChromeFromDocument,
  resolveStickyNoteColor,
  STICKY_FLOAT_CLASS,
  STICKY_ICON_BADGE_CLASS,
  STICKY_ICON_CLASS,
  STICKY_NOTE_TINT_CLASS,
  STICKY_RAIL_RIGHT_CLASS,
  STICKY_SHADE_CLASS,
  STICKY_SIMPLIFY_CLASS,
  STICKY_TAB_CONTROLS_CLASS,
} from "../src/sticky/stickyChrome";

function readStickyModeCss(): string {
  const fullCss = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
  const marker = "Sticky Mode (Edge Rail, Collapsible Side Panel & Floating Notes)";
  const idx = fullCss.indexOf(marker);
  expect(idx).toBeGreaterThan(-1);
  return fullCss.slice(idx);
}

describe("stickyRouter", () => {
  const sampleTabs: RouteCandidateTab[] = [
    { windowId: 1, leafId: "leaf-1a", filePath: "Notes/Alpha.md", isActiveInWindow: false, isPinned: false },
    { windowId: 1, leafId: "leaf-1b", filePath: "Notes/Beta.md", isActiveInWindow: true, isPinned: false },
    { windowId: 2, leafId: "leaf-2a", filePath: "Notes/Gamma.md", isActiveInWindow: true, isPinned: true },
  ];

  it("raises existing tab when file is already open in any Float View (Rule 1)", () => {
    expect(decideStickyRoute("Notes/Alpha.md", 2, sampleTabs)).toEqual({
      kind: "raise-existing",
      windowId: 1,
      leafId: "leaf-1a",
    });
  });

  it("reuses active unpinned tab in active Float View (Rule 2)", () => {
    expect(decideStickyRoute("Notes/Delta.md", 1, sampleTabs)).toEqual({
      kind: "reuse-active-tab",
      windowId: 1,
      leafId: "leaf-1b",
    });
  });

  it("opens a new tab in the active Float View when its active tab is natively pinned (Rule 3a)", () => {
    expect(decideStickyRoute("Notes/Delta.md", 2, sampleTabs)).toEqual({
      kind: "new-tab-in-window",
      windowId: 2,
      referenceLeafId: "leaf-2a",
    });
  });

  it("opens a new Float View when no active Float exists (Rule 3b)", () => {
    expect(decideStickyRoute("Notes/Delta.md", null, sampleTabs)).toEqual({
      kind: "open-new-float",
    });
  });
});

describe("stickyStore (WindowLayout mode='sticky')", () => {
  it("sanitizes invalid or missing sticky layout data to defaults", () => {
    expect(sanitizeStickyLayoutData(null)).toEqual(createDefaultStickyLayoutData());
    const sanitized = sanitizeStickyLayoutData({
      active: true,
      rail: {
        offsetYRatio: 2.5,
        displayId: 101,
        autoHide: true,
        panelPinned: true,
        panelOpen: true,
        activePanel: "search",
        panelSplits: [
          { leaves: [{ type: "file-explorer" }, { type: "search" }], activeIndex: 1 },
          { leaves: [{ type: "outline" }], activeIndex: 0 },
        ],
      },
      rightRail: { offsetYRatio: 0.4, displayId: 202, autoHide: false, panelPinned: true, panelOpen: false, activePanel: "outline" },
      floats: [
        { id: "f1", bounds: { x: 10, y: 20, width: 500, height: 400 }, onTop: true, filePath: "A.md", filePaths: ["A.md", "B.md"] },
        { id: "", bounds: { x: 0, y: 0, width: 100, height: 100 } },
      ],
    });
    expect(sanitized.active).toBe(true);
    expect(sanitized.rail.offsetYRatio).toBe(1);
    expect(sanitized.rail.panelPinned).toBe(true);
    expect(sanitized.rail.panelOpen).toBe(true);
    expect(sanitized.rail.activePanel).toBe("search");
    expect(sanitized.rail.panelSplits).toEqual([
      { leaves: [{ type: "file-explorer" }, { type: "search" }], activeIndex: 1 },
      { leaves: [{ type: "outline" }], activeIndex: 0 },
    ]);
    expect(sanitized.rightRail?.panelPinned).toBe(true);
    expect(sanitized.rightRail?.activePanel).toBe("outline");
    expect(sanitized.floats).toHaveLength(1);
    expect(sanitized.floats[0].filePaths).toEqual(["A.md", "B.md"]);
  });

  it("stores multi-float multi-tab state on WindowLayout without disturbing normal spaces", async () => {
    const spaces: WindowLayout[] = [
      {
        id: "normal-1",
        name: "NewThree",
        timestamp: 1,
        windowState: { size: { width: 800, height: 600 } },
        workspace: { layout: {}, leaves: [] },
        metadata: { fileCount: 1, tabCount: 1, splitCount: 1, createdAt: "", obsidianVersion: "", pluginVersion: "" },
      },
    ];
    const saveSpaces = vi.fn(async () => {});
    const host: StickyHostBridge = {
      getSpaces: () => spaces,
      getDefaultRailItems: () => [{ viewType: "file-explorer" }, { viewType: "search" }],
      saveSpaces,
      loadLegacyPluginData: async () => null,
      clearLegacyStickyData: async () => {},
      getWindowId: () => null,
      isRestoringLayout: () => false,
      generateId: () => "sticky-1",
    };

    const store = new StickyStore(host);
    const stickyLayout = store.ensureDefaultStickySpace();
    expect(stickyLayout.mode).toBe("sticky");
    expect(spaces).toHaveLength(2);
    expect(spaces[0].name).toBe("NewThree");

    const data = createDefaultStickyLayoutData();
    data.active = true;
    data.floats.push({
      id: "float-1",
      bounds: { x: 100, y: 120, width: 520, height: 440 },
      onTop: true,
      filePath: "Notes/Alpha.md",
      filePaths: ["Notes/Alpha.md", "Notes/Beta.md"],
    });
    await store.saveSpace(stickyLayout, data);

    expect(saveSpaces).toHaveBeenCalledTimes(1);
    expect(stickyLayout.sticky?.floats[0].filePaths).toEqual(["Notes/Alpha.md", "Notes/Beta.md"]);
  });

  it("resolves rail items from space activityBars.left before global defaults", () => {
    const defaultItems: ActivityBarItem[] = [
      { viewType: "file-explorer", icon: "folder", label: "Files" },
      { viewType: "search", icon: "search", label: "Search" },
    ];
    const spaceWithCustom: WindowLayout = {
      id: "s1",
      name: "Monitor 2 Sticky",
      mode: "sticky",
      timestamp: 1,
      windowState: { size: { width: 500, height: 400 } },
      workspace: { layout: {}, leaves: [] },
      metadata: { fileCount: 0, tabCount: 0, splitCount: 0, createdAt: "", obsidianVersion: "", pluginVersion: "" },
      activityBars: {
        left: { visible: true, items: [{ viewType: "bookmarks", icon: "bookmark", label: "Bookmarks" }] },
      },
    };
    const spaceWithoutCustom: WindowLayout = {
      ...spaceWithCustom,
      id: "s2",
      activityBars: undefined,
    };

    expect(resolveRailItemsForSpace(spaceWithCustom, defaultItems).map((i) => i.viewType)).toEqual(["bookmarks"]);
    expect(resolveRailItemsForSpace(spaceWithoutCustom, defaultItems).map((i) => i.viewType)).toEqual(["file-explorer", "search"]);
  });

  it("migrates legacy top-level data.json.sticky into a WindowLayout entry", async () => {
    const spaces: WindowLayout[] = [];
    let legacyDb: Record<string, unknown> = {
      sticky: {
        version: 1,
        active: false,
        panelWidth: 320,
        collapsedRatio: 0.2,
        rail: { offsetYRatio: 0.4, displayId: null, autoHide: true },
        floats: [],
      },
    };
    const host: StickyHostBridge = {
      getSpaces: () => spaces,
      getDefaultRailItems: () => [],
      saveSpaces: vi.fn(async () => {}),
      loadLegacyPluginData: async () => legacyDb,
      clearLegacyStickyData: async () => {
        const next = { ...legacyDb };
        delete next.sticky;
        legacyDb = next;
      },
      getWindowId: () => null,
      isRestoringLayout: () => false,
      generateId: () => "migrated-sticky",
    };

    const store = new StickyStore(host);
    await store.migrateLegacyIfNeeded();

    expect(spaces).toHaveLength(1);
    expect(spaces[0].mode).toBe("sticky");
    expect(spaces[0].sticky?.rail.autoHide).toBe(true);
    expect(legacyDb.sticky).toBeUndefined();
  });
});

describe("stickyWindow geometry tolerance", () => {
  it("treats <=5px deltas as within tolerance", () => {
    expect(
      isWithinBoundsTolerance(
        { x: 100, y: 200, width: 520, height: 440 },
        { x: 103, y: 198, width: 525, height: 437 },
      ),
    ).toBe(true);
    expect(
      isWithinBoundsTolerance(
        { x: 100, y: 200, width: 520, height: 440 },
        { x: 106, y: 200, width: 520, height: 440 },
      ),
    ).toBe(false);
  });

  it("skips setBounds when within tolerance and applies when outside tolerance", () => {
    const setBounds = vi.fn();
    const bw: ElectronBrowserWindow = {
      getBounds: () => ({ x: 100, y: 200, width: 520, height: 440 }),
      setBounds,
      setMinimumSize: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      setSkipTaskbar: vi.fn(),
      moveTop: vi.fn(),
      focus: vi.fn(),
      show: vi.fn(),
      hide: vi.fn(),
    };

    applyBoundsWithTolerance(bw, { x: 102, y: 201, width: 521, height: 441 });
    expect(setBounds).not.toHaveBeenCalled();

    applyBoundsWithTolerance(bw, { x: 120, y: 200, width: 520, height: 440 });
    expect(setBounds).toHaveBeenCalledWith({ x: 120, y: 200, width: 520, height: 440 });
  });
});

describe("sticky.chrome persistence & DOM helpers", () => {
  it("sanitizes per-float chrome fields with simplify defaulting to true and opacity clamped", () => {
    const sanitized = sanitizeStickyLayoutData({
      floats: [
        {
          id: "f-default",
          bounds: { x: 0, y: 0, width: 400, height: 300 },
          onTop: false,
        },
        {
          id: "f-custom",
          bounds: { x: 10, y: 10, width: 420, height: 320 },
          onTop: true,
          simplify: false,
          opacity: 0.05,
          skipTaskbar: true,
        },
      ],
    });
    expect(sanitized.floats[0]).toMatchObject({
      id: "f-default",
      simplify: true,
      opacity: 1,
      skipTaskbar: false,
    });
    expect(sanitized.floats[1]).toMatchObject({
      id: "f-custom",
      simplify: false,
      opacity: 0.2,
      skipTaskbar: true,
    });
  });

  it("defines sticky chrome CSS in styles.css without hardcoded px or !important and cleans up all float chrome classes/elements", () => {
    const styleText = readStickyModeCss();
    expect(styleText).toContain(STICKY_SIMPLIFY_CLASS);
    expect(styleText).toContain(STICKY_RAIL_RIGHT_CLASS);
    expect(styleText).toContain(STICKY_NOTE_TINT_CLASS);
    expect(styleText).not.toMatch(/\b\d+px\b/);
    expect(styleText).not.toContain("!important");

    const doc = document.implementation.createHTMLDocument("sticky-float");
    doc.body.style.setProperty("--sticky-note-bg-color", "#3b82f6");
    doc.body.classList.add(STICKY_FLOAT_CLASS, STICKY_SIMPLIFY_CLASS, STICKY_NOTE_TINT_CLASS);
    const controls = doc.createElement("div");
    controls.className = STICKY_TAB_CONTROLS_CLASS;
    doc.body.append(controls);

    removeStickyChromeFromDocument(doc);
    expect(doc.body.classList.contains(STICKY_FLOAT_CLASS)).toBe(false);
    expect(doc.body.classList.contains(STICKY_SIMPLIFY_CLASS)).toBe(false);
    expect(doc.body.classList.contains(STICKY_NOTE_TINT_CLASS)).toBe(false);
    expect(doc.body.style.getPropertyValue("--sticky-note-bg-color")).toBe("");
    expect(doc.querySelector(`.${STICKY_TAB_CONTROLS_CLASS}`)).toBeNull();
  });

  it("resolves sticky note tint color from frontmatter override before space frame color", () => {
    expect(resolveStickyNoteColor(undefined, "#3b82f6")).toBe("#3b82f6");
    expect(resolveStickyNoteColor({ "sticky-color": "yellow" }, "#3b82f6")).toBe("#eab308");
    expect(resolveStickyNoteColor({ stickyColor: "#ff00aa" }, "#3b82f6")).toBe("#ff00aa");
    expect(resolveStickyNoteColor({ "sticky-color": "none" }, "#3b82f6")).toBeNull();
    expect(resolveStickyNoteColor({ "sticky-color": false }, "#3b82f6")).toBeNull();
    expect(resolveStickyNoteColor(undefined, "")).toBeNull();
  });

  it("resolves dual-side rail visibility from space activityBars with fallback to global defaults", () => {
    const baseLayout: WindowLayout = {
      id: "s-vis",
      name: "Dual",
      mode: "sticky",
      timestamp: 1,
      windowState: { size: { width: 500, height: 400 } },
      workspace: { layout: {}, leaves: [] },
      metadata: { fileCount: 0, tabCount: 0, splitCount: 0, createdAt: "", obsidianVersion: "", pluginVersion: "" },
    };
    expect(
      resolveRailSideVisibility(
        { ...baseLayout, activityBars: { left: { show: true, items: [] }, right: { show: true, items: [] } } },
        () => false,
      ),
    ).toEqual({ left: true, right: true });
    expect(
      resolveRailSideVisibility(
        { ...baseLayout, activityBars: { left: { show: false, items: [] }, right: { show: true, items: [] } } },
        () => true,
      ),
    ).toEqual({ left: false, right: true });
    // Both disabled falls back to keeping left rail reachable
    expect(
      resolveRailSideVisibility(
        { ...baseLayout, activityBars: { left: { show: false, items: [] }, right: { show: false, items: [] } } },
        () => false,
      ),
    ).toEqual({ left: true, right: false });
  });
});

describe("sticky.dock edge snapping", () => {
  const secondaryWorkArea = { x: 2195, y: 0, width: 1152, height: 672 };

  it("snaps left and top edges within 16px without altering window dimensions", () => {
    const res = computeEdgeSnap({ x: 2208, y: 12, width: 400, height: 300 }, secondaryWorkArea);
    expect(res.snapped).toBe(true);
    expect(res.edges).toEqual({ left: true, right: false, top: true, bottom: false });
    expect(res.rect).toEqual({ x: 2195, y: 0, width: 400, height: 300 });
  });

  it("snaps right and bottom edges on secondary display workArea", () => {
    const res = computeEdgeSnap({ x: 2935, y: 360, width: 400, height: 300 }, secondaryWorkArea);
    expect(res.snapped).toBe(true);
    expect(res.edges).toEqual({ left: false, right: true, top: false, bottom: true });
    expect(res.rect).toEqual({ x: 2947, y: 372, width: 400, height: 300 });
  });

  it("does not snap when all edges are farther than threshold", () => {
    const bounds = { x: 2250, y: 80, width: 400, height: 300 };
    const res = computeEdgeSnap(bounds, secondaryWorkArea);
    expect(res.snapped).toBe(false);
    expect(res.rect).toEqual(bounds);
  });

  it("derives snap threshold from --ribbon-width CSS variable", () => {
    document.body.style.setProperty("--ribbon-width", "52px");
    expect(readEdgeSnapThreshold()).toBe(52);
    document.body.style.removeProperty("--ribbon-width");
  });
});

describe("sticky.icon collapse persistence & layout", () => {
  it("sanitizes collapseMode and iconPos fields and rejects invalid modes", () => {
    const sanitized = sanitizeStickyLayoutData({
      floats: [
        {
          id: "f-icon",
          bounds: { x: 100, y: 120, width: 500, height: 420 },
          onTop: true,
          collapseMode: "icon",
          iconPos: { x: 24.4, y: 310.7 },
        },
        {
          id: "f-invalid",
          bounds: { x: 50, y: 60, width: 400, height: 300 },
          onTop: false,
          collapseMode: "bogus",
          iconPos: { x: "bad", y: 10 },
        },
      ],
    });
    expect(sanitized.floats[0].collapseMode).toBe("icon");
    expect(sanitized.floats[0].iconPos).toEqual({ x: 24, y: 311 });
    expect(sanitized.floats[1].collapseMode).toBe("none");
    expect(sanitized.floats[1].iconPos).toBeUndefined();
  });

  it("stacks mini-icon windows cleanly without overlapping inside workArea", () => {
    const workArea = { x: 0, y: 0, width: 1200, height: 800 };
    const existing = [
      { x: 100, y: 100, width: 44, height: 44 },
      { x: 100, y: 152, width: 44, height: 44 },
    ];
    expect(computeNonOverlappingIconPos({ x: 100, y: 100 }, 44, existing, workArea, 8)).toEqual({
      x: 100,
      y: 204,
    });
  });

  it("hides only tab content in shade mode and removes shade/icon artifacts on cleanup", () => {
    const styleText = readStickyModeCss();
    expect(styleText).toContain(`.${STICKY_SHADE_CLASS} .workspace-tab-container`);
    expect(styleText).not.toContain(`.${STICKY_SHADE_CLASS} .workspace-split.mod-root`);

    const doc = document.implementation.createHTMLDocument("sticky-icon");
    doc.body.classList.add(STICKY_FLOAT_CLASS, STICKY_SHADE_CLASS, STICKY_ICON_CLASS);
    const badge = doc.createElement("div");
    badge.className = STICKY_ICON_BADGE_CLASS;
    doc.body.appendChild(badge);

    removeStickyChromeFromDocument(doc);
    expect(doc.body.classList.contains(STICKY_SHADE_CLASS)).toBe(false);
    expect(doc.body.classList.contains(STICKY_ICON_CLASS)).toBe(false);
    expect(doc.querySelector(`.${STICKY_ICON_BADGE_CLASS}`)).toBeNull();
  });
});

describe("stickyCompat & tool-view Space Router rules", () => {
  it("classifies document views separately from tool/AI-chat/explorer views", () => {
    expect(isStickyDocumentViewType("markdown")).toBe(true);
    expect(isStickyDocumentViewType("pdf")).toBe(true);
    expect(isStickyDocumentViewType("canvas")).toBe(true);
    expect(isStickyDocumentViewType("folder-spaces-explorer")).toBe(false);
    expect(isStickyDocumentViewType("grid-view")).toBe(false);
    expect(isStickyDocumentViewType("notebook-navigator")).toBe(false);
    expect(isStickyDocumentViewType("agent-client-chat-view")).toBe(false);
    expect(isStickyDocumentViewType("yolo-chat-view")).toBe(false);
  });

  it("resolves built-in tiers, heuristic categories, and allowlist/blocklist overrides", () => {
    expect(getStickyCompatInfo("folder-spaces-explorer")).toEqual({
      viewType: "folder-spaces-explorer",
      tier: "verified",
      category: "folder-spaces",
    });
    expect(getStickyCompatInfo("grid-view").tier).toBe("limited");
    expect(getStickyCompatInfo("notebook-navigator").tier).toBe("limited");
    expect(getStickyCompatInfo("agent-client-chat-view")).toEqual({
      viewType: "agent-client-chat-view",
      tier: "limited",
      category: "ai-chat",
    });
    expect(getStickyCompatInfo("yolo-chat-view")).toEqual({
      viewType: "yolo-chat-view",
      tier: "limited",
      category: "ai-chat",
    });
    expect(getStickyCompatInfo("floating-notes-view").tier).toBe("unsupported");
    expect(getStickyCompatInfo("custom-plugin-chat").category).toBe("ai-chat");
    expect(getStickyCompatInfo("completely-unknown-view").tier).toBe("unverified");

    expect(getStickyCompatInfo("completely-unknown-view", { allowed: ["completely-unknown-view"] }).tier).toBe("verified");
    expect(getStickyCompatInfo("folder-spaces-explorer", { blocked: ["folder-spaces-explorer"] }).tier).toBe("unsupported");
  });

  it("preserves tool/AI-chat active Float Views and routes opens to a document Float View or new float", () => {
    const onlyToolTabs: RouteCandidateTab[] = [
      { windowId: 10, leafId: "chat-1", isActiveInWindow: true, isPinned: false, isToolView: true },
    ];
    expect(decideStickyRoute("Notes/Alpha.md", 10, onlyToolTabs)).toEqual({
      kind: "open-new-float",
    });

    const toolPlusDocWindow: RouteCandidateTab[] = [
      { windowId: 10, leafId: "chat-1", isActiveInWindow: true, isPinned: false, isToolView: true },
      { windowId: 11, leafId: "doc-1", filePath: "Notes/Beta.md", isActiveInWindow: true, isPinned: false, isToolView: false },
    ];
    expect(decideStickyRoute("Notes/Gamma.md", 10, toolPlusDocWindow)).toEqual({
      kind: "reuse-active-tab",
      windowId: 11,
      leafId: "doc-1",
    });

    const siblingDocInSameWindow: RouteCandidateTab[] = [
      { windowId: 10, leafId: "fs-1", isActiveInWindow: true, isPinned: false, isToolView: true },
      { windowId: 10, leafId: "doc-2", filePath: "Notes/Alpha.md", isActiveInWindow: false, isPinned: false, isToolView: false },
    ];
    expect(decideStickyRoute("Notes/Delta.md", 10, siblingDocInSameWindow)).toEqual({
      kind: "reuse-active-tab",
      windowId: 10,
      leafId: "doc-2",
    });
  });

  it("prevents popout side-column classification on Sticky Rail Panel and Float windows", () => {
    document.body.classList.add(STICKY_FLOAT_CLASS);
    try {
      const containerEl = document.createElement("div");
      const columnEl = document.createElement("div");
      columnEl.className = "window-spaces-sidebar-column";
      columnEl.appendChild(containerEl);
      document.body.appendChild(columnEl);

      const mockWorkspace = {
        activeLeaf: null,
        iterateAllLeaves: vi.fn(),
        getLeaf: vi.fn(),
        createLeafInParent: vi.fn(),
        createLeafBySplit: vi.fn(),
        setActiveLeaf: vi.fn(),
        revealLeaf: vi.fn(),
      };
      const engine = new PopoutLayoutEngine({ workspace: mockWorkspace } as never);
      const fakeLeaf = { view: { containerEl }, containerEl } as never;
      expect(engine.isLeafInSideColumn(window, fakeLeaf)).toBe(false);
      expect(engine.openSideLeafSync(window, "left")).toBeNull();
      expect(mockWorkspace.createLeafBySplit).not.toHaveBeenCalled();
      columnEl.remove();
    } finally {
      document.body.classList.remove(STICKY_FLOAT_CLASS);
    }
  });

  it("restores prototype-inherited workspace methods cleanly on uninstallSpaceRouter", async () => {
    const { StickySpaceManager } = await import("../src/sticky/stickySpace");
    class ProtoWorkspace {
      activeLeaf = null;
      getLeaf() { return {} as never; }
      openLinkText = async () => {};
      createLeafBySplit() { return {} as never; }
      on() { return {}; }
      offref() {}
      iterateAllLeaves() {}
    }
    const workspace = new ProtoWorkspace();
    const mgr = new StickySpaceManager(
      { workspace, vault: { getConfig: () => "hidden", getAbstractFileByPath: () => null }, setting: {} } as never,
      {
        getSpaces: () => [],
        getDefaultRailItems: () => [],
        saveSpaces: async () => {},
        loadLegacyPluginData: async () => null,
        clearLegacyStickyData: async () => {},
        getWindowId: () => null,
        isRestoringLayout: () => false,
        generateId: () => "sticky-1",
      },
    );
    (mgr as unknown as { installSpaceRouter(): void }).installSpaceRouter();
    expect(Object.prototype.hasOwnProperty.call(workspace, "getLeaf")).toBe(true);
    mgr.prepareAppQuit();
    mgr.onunload();
    expect(Object.prototype.hasOwnProperty.call(workspace, "getLeaf")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(workspace, "createLeafBySplit")).toBe(false);
    expect(workspace.getLeaf).toBe(ProtoWorkspace.prototype.getLeaf);
  });

  it("tracks openNewPopoutWindow active state via isPopoutRegistryOpeningWindow", async () => {
    expect(isPopoutRegistryOpeningWindow()).toBe(false);
    let activeDuringInit = false;
    const popoutWindow = {
      document: {
        body: { classList: { contains: (c: string) => c === "is-popout-window" } },
      },
      focus: vi.fn(),
    } as unknown as Window;
    const fakeLeaf: { containerEl: { ownerDocument: { defaultView: Window | null } }; setViewState: () => Promise<void> } = {
      containerEl: { ownerDocument: { defaultView: null } },
      setViewState: vi.fn(async () => {
        await Promise.resolve();
        fakeLeaf.containerEl.ownerDocument.defaultView = popoutWindow;
      }),
    };

    const fakeWorkspace = {
      activeLeaf: null,
      openPopoutLeaf: vi.fn(() => fakeLeaf),
      iterateAllLeaves: vi.fn(),
      getLeaf: vi.fn(),
      createLeafInParent: vi.fn(),
      createLeafBySplit: vi.fn(),
      setActiveLeaf: vi.fn(),
      revealLeaf: vi.fn(),
    };

    const proxy = acquirePopoutLayoutEngine({
      id: "sticky-compat-test-engine",
      apiVersion: 1,
      compatibleFrom: 1,
      implementationRevision: "test",
      create: () => new PopoutLayoutEngine({ workspace: fakeWorkspace } as never),
      initializeNewPopoutWindow: () => {
        activeDuringInit = isPopoutRegistryOpeningWindow();
      },
    });
    try {
      const result = await proxy.openNewPopoutWindow();
      expect(result?.win).toBe(popoutWindow);
      expect(activeDuringInit).toBe(true);
      expect(isPopoutRegistryOpeningWindow()).toBe(false);
    } finally {
      releasePopoutLayoutEngine("sticky-compat-test-engine");
    }
  });

  it("routes Sticky Rail Side Panel getLeaf to Float View even when global route-views is disabled", async () => {
    const { StickySpaceManager } = await import("../src/sticky/stickySpace");

    const railWin = {
      closed: false,
      document: { hasFocus: () => true, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    } as unknown as Window;
    const floatWin = {
      closed: false,
      document: { hasFocus: () => false, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    } as unknown as Window;

    const railLeaf = {
      view: { containerEl: { ownerDocument: { defaultView: railWin } } },
      containerEl: { ownerDocument: { defaultView: railWin } },
      getViewState: () => ({ type: "file-explorer", state: {} }),
    };
    const floatLeaf = {
      view: { containerEl: { ownerDocument: { defaultView: floatWin } } },
      containerEl: { ownerDocument: { defaultView: floatWin } },
      getViewState: () => ({ type: "markdown", state: { file: "Note.md" } }),
      openFile: vi.fn(async () => {}),
    };

    const origGetLeaf = vi.fn(() => ({ origin: "native-getLeaf" }));
    const origGetLeavesOfType = vi.fn(() => [floatLeaf, railLeaf]);
    const workspace = {
      getLeaf: origGetLeaf,
      getLeavesOfType: origGetLeavesOfType,
      getMostRecentLeaf: () => floatLeaf,
      setActiveLeaf: vi.fn(),
      iterateAllLeaves: (cb: (leaf: unknown) => void) => {
        cb(railLeaf);
        cb(floatLeaf);
      },
      on: () => ({}),
      offref: () => {},
    };

    const mgr = new StickySpaceManager(
      { workspace, vault: { getConfig: () => "hidden", getAbstractFileByPath: () => null }, setting: {} } as never,
      {
        getSpaces: () => [],
        getDefaultRailItems: () => [],
        isGlobalRouteViewsEnabled: () => false,
        saveSpaces: async () => {},
        loadLegacyPluginData: async () => null,
        clearLegacyStickyData: async () => {},
        getWindowId: () => null,
        isRestoringLayout: () => false,
        generateId: () => "sticky-route-test",
      },
    );

    const internal = mgr as unknown as {
      rails: { left: { win: Window | null; panelOpen: boolean; panelPinned: boolean } };
      floats: Array<{ id: number; win: Window; bw: null; onTop: boolean; simplify: boolean; opacity: number; skipTaskbar: boolean; collapseMode: "none"; expandedBounds: null; topBtn: null; iconBadgeEl: null; floatingId: string | null }>;
      installSpaceRouter(): void;
      onunload(): void;
    };
    internal.rails.left.win = railWin;
    internal.rails.left.panelOpen = true;
    internal.rails.left.panelPinned = true;
    internal.floats.push({
      id: 1,
      floatingId: null,
      win: floatWin,
      bw: null,
      onTop: false,
      simplify: true,
      opacity: 1,
      skipTaskbar: false,
      collapseMode: "none",
      expandedBounds: null,
      topBtn: null,
      iconBadgeEl: null,
    });

    const hasFocusSpy = vi.spyOn(window.document, "hasFocus").mockReturnValue(false);
    try {
      internal.installSpaceRouter();
      // Even with global route-views disabled and getMostRecentLeaf pointing to a markdown float,
      // focused Sticky Rail Side Panel must still route getLeaf(false) to the Float View tab.
      const target = (workspace.getLeaf as (arg?: unknown) => unknown)(false);
      expect(target).toBe(floatLeaf);
      expect(origGetLeaf).not.toHaveBeenCalled();

      // Non-note view prioritization (getLeavesOfType) still respects global route-views=false.
      expect(workspace.getLeavesOfType("search")).toEqual([floatLeaf, railLeaf]);

      // When main window has focus, getLeaf falls back to native Obsidian even if getMostRecentLeaf was in Rail.
      hasFocusSpy.mockReturnValue(true);
      (workspace as { getMostRecentLeaf: () => unknown }).getMostRecentLeaf = () => railLeaf;
      const mainTarget = (workspace.getLeaf as (arg?: unknown) => unknown)(false);
      expect(mainTarget).toEqual({ origin: "native-getLeaf" });
      expect(origGetLeaf).toHaveBeenCalledTimes(1);
    } finally {
      hasFocusSpy.mockRestore();
      mgr.prepareAppQuit();
      mgr.onunload();
    }
  });

  it("computeSafeInwardRailRect places rails cleanly inside the monitor away from cross-display edges", () => {
    const workArea = { x: 0, y: 0, width: 2752, height: 1104 };
    const rightHop = computeSafeInwardRailRect("right", workArea, 40, 338, 230);
    expect(rightHop.width).toBe(120);
    expect(rightHop.x).toBe(2512);
    expect(rightHop.x + rightHop.width).toBeLessThanOrEqual(workArea.width - 120);

    const leftWorkArea = { x: 1152, y: 0, width: 2752, height: 1104 };
    const leftHop = computeSafeInwardRailRect("left", leftWorkArea, 40, 338, 230);
    expect(leftHop.x).toBe(1272);
    expect(leftHop.x).toBeGreaterThanOrEqual(leftWorkArea.x + 120);
  });

  it("scheduleRailDpiSettle hops inward first when a boundary rail starts on an adjacent higher-DPI display, then aligns flush once DPI settles", async () => {
    const { StickySpaceManager } = await import("../src/sticky/stickySpace");
    vi.useFakeTimers();
    const origRequire = (window as unknown as { require?: unknown }).require;
    const primaryDisplay = { id: 541711524, workArea: { x: 0, y: 0, width: 2752, height: 1104 }, scaleFactor: 1.25 };
    const secondaryDisplay = { id: 4111295707, workArea: { x: 2752, y: 0, width: 1152, height: 672 }, scaleFactor: 2.5 };
    (window as unknown as { require?: (id: string) => unknown }).require = (id: string) => {
      if (id === "electron") {
        return {
          remote: {
            screen: {
              getPrimaryDisplay: () => primaryDisplay,
              getAllDisplays: () => [primaryDisplay, secondaryDisplay],
            },
          },
        };
      }
      return {};
    };

    try {
      const mgr = new StickySpaceManager(
        {
          workspace: {
            on: () => ({}),
            offref: () => {},
            iterateAllLeaves: () => {},
          },
          vault: { getConfig: () => "hidden", getAbstractFileByPath: () => null },
          setting: {},
        } as never,
        {
          getSpaces: () => [],
          getDefaultRailItems: () => [],
          isGlobalRouteViewsEnabled: () => false,
          saveSpaces: async () => {},
          loadLegacyPluginData: async () => null,
          clearLegacyStickyData: async () => {},
          getWindowId: () => null,
          isRestoringLayout: () => false,
          generateId: () => "sticky-dpi-hop-test",
        },
      );

      let currentDpr = 2.5;
      let currentBounds = { x: 2734, y: 100, width: 42, height: 339 };
      const setBoundsCalls: Array<Record<string, number>> = [];
      const fakeBw = {
        getBounds: () => ({ ...currentBounds }),
        setBounds: (next: Partial<{ x: number; y: number; width: number; height: number }>) => {
          const merged = { ...currentBounds, ...next };
          setBoundsCalls.push(merged);
          currentBounds = merged;
          // Simulate Windows WM_DPICHANGED: only switches to 1.25 when the window moves cleanly inside [0..2752].
          if (merged.x + merged.width <= 2700) {
            currentDpr = 1.25;
          }
        },
        setMinimumSize: vi.fn(),
        setResizable: vi.fn(),
        setOpacity: vi.fn(),
        moveTop: vi.fn(),
        show: vi.fn(),
        hide: vi.fn(),
        focus: vi.fn(),
        setSkipTaskbar: vi.fn(),
        setAlwaysOnTop: vi.fn(),
      } as unknown as ElectronBrowserWindow;

      const doc = document.implementation.createHTMLDocument("rail");
      const fakeWin = {
        closed: false,
        document: doc,
        get devicePixelRatio() {
          return currentDpr;
        },
        getComputedStyle: () => ({ getPropertyValue: () => "44px" }),
      } as unknown as Window;

      const internal = mgr as unknown as {
        state: ReturnType<typeof createDefaultStickyLayoutData>;
        rails: {
          right: {
            side: "right";
            win: Window | null;
            bw: ElectronBrowserWindow | null;
            railY: number;
            railContentHeight: number;
            railMinWidth: number;
            hovered: boolean;
            panelOpen: boolean;
            panelPinned: boolean;
            dpiSettleTimers: number[];
            items: ActivityBarItem[];
          };
        };
        scheduleRailDpiSettle(ctx: unknown): void;
      };
      internal.state.rightRail = {
        offsetYRatio: 0.3,
        displayId: 541711524,
        autoHide: false,
      };
      internal.rails.right.win = fakeWin;
      internal.rails.right.bw = fakeBw;
      internal.rails.right.railContentHeight = 338;

      internal.scheduleRailDpiSettle(internal.rails.right);
      // First step must hop inward away from 2752 boundary, NOT snap straight to edge at dpr=2.5
      expect(setBoundsCalls.length).toBe(1);
      expect(setBoundsCalls[0].x).toBe(2512);
      expect(setBoundsCalls[0].width).toBe(120);
      expect(currentDpr).toBe(1.25);

      // After 180ms settle, rail snaps flush to primary display right edge at 1.25x DPI
      vi.advanceTimersByTime(180);
      const last = setBoundsCalls[setBoundsCalls.length - 1];
      expect(last.x + last.width).toBeLessThanOrEqual(2752);
      expect(last.width).toBe(40);
      expect(currentDpr).toBe(1.25);

      mgr.prepareAppQuit();
      mgr.onunload();
    } finally {
      vi.useRealTimers();
      if (origRequire === undefined) {
        delete (window as unknown as { require?: unknown }).require;
      } else {
        (window as unknown as { require?: unknown }).require = origRequire;
      }
    }
  });
});
