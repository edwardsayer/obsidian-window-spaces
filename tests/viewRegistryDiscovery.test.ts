import type { App } from "obsidian";
import { describe, expect, test, vi } from "vitest";
import { classifyAvailableViews, enumerateAvailableViews, resolveViewLabel } from "../src/popout/viewRegistry";

describe("community view discovery", () => {
  test("分類檔案類型、已在側欄的面板與未知 view", () => {
    const app = {
      viewRegistry: { typeByExtension: { base: "bases" } },
      workspace: {
        leftSplit: { children: [{ getViewState: () => ({ type: "community-panel" }) }] },
        rightSplit: { children: [] },
      },
    } as unknown as App;
    const groups = classifyAvailableViews(app, ["bases", "community-panel", "unknown-view", "search"]);
    expect(groups.known).toEqual(expect.arrayContaining(["community-panel", "search"]));
    expect(groups.unknown).toEqual(expect.arrayContaining(["bases", "unknown-view"]));
  });
  test.each([["mk-path-view", "Navigator"], ["custom-panel", "Custom panel"]])(
    "discovers the open %s view and its display name without constructing another instance",
    (type, label) => {
      const creator = vi.fn();
      const workspace = {
        iterateAllLeaves(callback: (leaf: unknown) => void) {
          expect(this).toBe(workspace);
          callback({ view: { getViewType: () => type, getDisplayText: () => label } });
          callback({ view: { getViewType: () => "markdown", getDisplayText: () => "A note" } });
        },
      };
      const app = { workspace, viewRegistry: { viewByType: { "another-view": creator } } } as unknown as App;

      const available = enumerateAvailableViews(app);

      expect(available.left.filter((view) => view.viewType === type)).toHaveLength(1);
      expect(available.left.some((view) => view.viewType === "markdown")).toBe(false);
      expect(resolveViewLabel(app, type)).toBe(label);
      expect(creator).not.toHaveBeenCalled();
    }
  );

  test("skips broken live metadata and preserves registered and other open views", () => {
    const app = {
      viewRegistry: { viewByType: { "registered-view": vi.fn() } },
      workspace: {
        iterateAllLeaves(callback: (leaf: unknown) => void) {
          callback({ view: { getViewType: () => { throw new Error("Not ready"); } } });
          callback({ view: { getViewType: () => "ready-view", getDisplayText: () => "Ready" } });
        },
      },
    } as unknown as App;

    const types = enumerateAvailableViews(app).left.map((view) => view.viewType);

    expect(types).toContain("registered-view");
    expect(types).toContain("ready-view");
    expect(resolveViewLabel(app, "ready-view")).toBe("Ready");
  });
});
