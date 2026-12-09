import { describe, expect, it, vi } from "vitest";
import {
  computeFrameCornerRadiusPx,
  detectOsCornerDip,
  subscribeDisplayChanges,
} from "../src/popout/displayMetrics";

describe("displayMetrics (OS corner radius & display hotplug)", () => {
  it("detects OS-appropriate corner DIPs across Windows 11/10, macOS, Linux, and native frames", () => {
    expect(detectOsCornerDip("win32", "10.0.22631", "hidden")).toBe(8);
    expect(detectOsCornerDip("win32", "10.0.22000", "obsidian")).toBe(8);
    expect(detectOsCornerDip("win32", "10.0.22631", "native")).toBe(0);
    expect(detectOsCornerDip("win32", "10.0.19045", "hidden")).toBe(0);
    expect(detectOsCornerDip("darwin", "24.1.0", "hidden")).toBe(10);
    expect(detectOsCornerDip("darwin", "24.1.0", "native")).toBe(10);
    expect(detectOsCornerDip("linux", "6.8.0", "hidden")).toBe(0);
    expect(detectOsCornerDip("linux", "6.8.0", "native")).toBe(0);
  });

  it("compensates corner CSS radius for zoom factor and hotplugged monitor DPI mismatch", () => {
    expect(computeFrameCornerRadiusPx(8, 1.75, 1.75)).toBe(8);
    expect(computeFrameCornerRadiusPx(8, 1.75, 2.1875)).toBe(6.4);
    expect(computeFrameCornerRadiusPx(8, 1.0, 1.75)).toBe(4.57);
    expect(computeFrameCornerRadiusPx(8, 1.5, 1.0)).toBe(12);
    expect(computeFrameCornerRadiusPx(0, 1.5, 1.0)).toBe(0);
  });

  it("debounces display hotplug events and unsubscribes all listeners cleanly", () => {
    vi.useFakeTimers();
    try {
      const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
      const fakeScreen = {
        getPrimaryDisplay: () => ({ id: 1, scaleFactor: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
        getAllDisplays: () => [],
        on: vi.fn((ev: string, fn: (...args: unknown[]) => void) => {
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev)!.add(fn);
        }),
        removeListener: vi.fn((ev: string, fn: (...args: unknown[]) => void) => {
          listeners.get(ev)?.delete(fn);
        }),
      };

      const cb = vi.fn();
      const dispose = subscribeDisplayChanges(cb, 200, fakeScreen);
      expect(fakeScreen.on).toHaveBeenCalledTimes(3);

      for (const fn of listeners.get("display-added") ?? []) fn();
      for (const fn of listeners.get("display-metrics-changed") ?? []) fn();
      vi.advanceTimersByTime(199);
      expect(cb).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(cb).toHaveBeenCalledTimes(1);

      for (const fn of listeners.get("display-removed") ?? []) fn();
      dispose();
      vi.advanceTimersByTime(300);
      expect(cb).toHaveBeenCalledTimes(1);
      expect(fakeScreen.removeListener).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
