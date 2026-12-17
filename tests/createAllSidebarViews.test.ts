import { describe, expect, test, vi } from "vitest";
import { initI18n } from "../src/i18n";
import { PopoutActivityBarManager, freshSidebarViewState } from "../src/popout/activityBar";

initI18n("en");

/**
 * createAllSidebarViews: a new popout's sidebar lists every Activity Bar view as a tab up front,
 * instead of each view only being created on the first click of its button.
 */

interface MockLeaf {
  type: string;
  parent: MockTabs;
  containerEl: HTMLElement;
  getViewState: () => { type: string };
  setViewState: (state: { type: string }) => Promise<void>;
}

interface MockTabs {
  children: MockLeaf[];
  currentTab: number;
  selectTab: (leaf: MockLeaf) => void;
}

function buildEnv(existing: string[], items: string[], failing: string[] = []) {
  const columnEl = document.createElement("div");
  document.body.appendChild(columnEl);
  const tabs: MockTabs = {
    children: [],
    currentTab: 0,
    selectTab(leaf) {
      this.currentTab = this.children.indexOf(leaf);
    },
  };
  const makeLeaf = (type: string): MockLeaf => {
    const containerEl = document.createElement("div");
    columnEl.appendChild(containerEl);
    const leaf: MockLeaf = {
      type,
      parent: tabs,
      containerEl,
      getViewState: () => ({ type: leaf.type }),
      setViewState: vi.fn(async ({ type: next }: { type: string }) => {
        if (failing.includes(next)) throw new Error("no such view");
        leaf.type = next;
      }),
    };
    return leaf;
  };
  existing.forEach((type) => tabs.children.push(makeLeaf(type)));

  const workspace = {
    // Like Obsidian, inserting a tab selects it.
    createLeafInParent: vi.fn((parent: MockTabs, index: number) => {
      const leaf = makeLeaf("empty");
      parent.children.splice(index, 0, leaf);
      parent.currentTab = index;
      return leaf;
    }),
    setActiveLeaf: vi.fn(),
    iterateAllLeaves: (_cb: (leaf: unknown) => void) => undefined,
  };
  const engine = {
    getColumnElement: () => columnEl,
    findLeafOfTypeInColumn: (_win: Window, _col: HTMLElement, type: string) =>
      tabs.children.find((leaf) => leaf.type === type) ?? null,
  };
  const manager = new PopoutActivityBarManager(
    {
      app: { workspace },
      settings: {
        activityBarDefaults: { left: true, right: true },
        activityBars: { left: items.map((viewType) => ({ viewType, side: "left" })), right: [] },
      },
    } as any,
    engine as any
  );
  vi.spyOn(manager as any, "updateActiveStates").mockImplementation(() => undefined);
  return { manager, tabs, workspace, teardown: () => columnEl.remove() };
}

describe("createAllSidebarViews", () => {
  test("adds the missing views in Activity Bar order and keeps the shown tab selected", async () => {
    const env = buildEnv(["file-explorer"], ["file-explorer", "search", "bookmarks"]);
    const created = await env.manager.createAllSidebarViews(window, "left");
    expect(created).toBe(2);
    expect(env.tabs.children.map((leaf) => leaf.type)).toEqual(["file-explorer", "search", "bookmarks"]);
    expect(env.tabs.children[env.tabs.currentTab].type).toBe("file-explorer");
    env.teardown();
  });

  test("slots views around ones that already exist and never duplicates them", async () => {
    const env = buildEnv(["search"], ["file-explorer", "search", "bookmarks"]);
    expect(await env.manager.createAllSidebarViews(window, "left")).toBe(2);
    expect(env.tabs.children.map((leaf) => leaf.type)).toEqual(["file-explorer", "search", "bookmarks"]);
    expect(env.tabs.children[env.tabs.currentTab].type).toBe("search");
    expect(await env.manager.createAllSidebarViews(window, "left")).toBe(0);
    expect(env.tabs.children).toHaveLength(3);
    env.teardown();
  });

  test("skips a view that fails to open and carries on", async () => {
    const env = buildEnv(["file-explorer"], ["file-explorer", "missing-plugin-view", "bookmarks"], ["missing-plugin-view"]);
    expect(await env.manager.createAllSidebarViews(window, "left")).toBe(1);
    expect(env.tabs.children.map((leaf) => leaf.type)).toContain("bookmarks");
    env.teardown();
  });

  test("starts a Web Viewer on the home page of the main window's site, not its page", async () => {
    const env = buildEnv(["file-explorer"], ["file-explorer", "webviewer"]);
    const leftSplit = {};
    const mainLeaves = [
      {
        getRoot: () => leftSplit,
        getViewState: () => ({ type: "webviewer", state: { url: "https://example.com/app/#/session-42", title: "Chat", mode: "webview" } }),
      },
      { getRoot: () => leftSplit, getViewState: () => ({ type: "file-explorer", state: { sort: "alphabetical" } }) },
    ];
    (env.workspace as any).leftSplit = leftSplit;
    (env.workspace as any).iterateAllLeaves = (cb: (leaf: unknown) => void) => mainLeaves.forEach(cb);
    await env.manager.createAllSidebarViews(window, "left");
    const webviewer = env.tabs.children.find((leaf) => leaf.type === "webviewer")!;
    expect(webviewer.setViewState).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "webviewer", state: { url: "https://example.com/", mode: "webview" } })
    );
    const explorer = env.tabs.children.find((leaf) => leaf.type === "file-explorer")!;
    expect(explorer.setViewState).not.toHaveBeenCalled();
    env.teardown();
  });

  test("the start-page setting overrides the main window's site", async () => {
    const env = buildEnv(["file-explorer"], ["file-explorer", "webviewer"]);
    (env.manager as any).settings.popoutWebViewerStartUrl = "https://example.com/app/?fresh=1#/";
    await env.manager.createAllSidebarViews(window, "left");
    const webviewer = env.tabs.children.find((leaf) => leaf.type === "webviewer")!;
    expect(webviewer.setViewState).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "webviewer", state: { url: "https://example.com/app/?fresh=1#/" } })
    );
    env.teardown();
  });

  test("freshSidebarViewState ignores non-web URLs and other views", () => {
    expect(freshSidebarViewState("webviewer", { url: "file:///etc/hosts" })).toBeNull();
    expect(freshSidebarViewState("webviewer", { url: "not a url" })).toBeNull();
    expect(freshSidebarViewState("backlink", { file: "a.md" })).toBeNull();
    expect(freshSidebarViewState("webviewer", { url: "http://localhost:9119/x?y=1" })).toEqual({ url: "http://localhost:9119/" });
  });

  test("does nothing when the side has no existing view to anchor on", async () => {
    const env = buildEnv([], ["file-explorer", "search"]);
    expect(await env.manager.createAllSidebarViews(window, "left")).toBe(0);
    expect(env.workspace.createLeafInParent).not.toHaveBeenCalled();
    env.teardown();
  });
});
