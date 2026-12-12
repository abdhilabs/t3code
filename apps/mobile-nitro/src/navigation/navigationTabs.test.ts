import { describe, expect, it } from "@effect/vitest";

import {
  DEFAULT_NAVIGATION_TAB_CAPACITY,
  enabledNavigationTabs,
  moveNavigationTab,
  NAVIGATION_TAB_ORDER,
  overflowNavigationTabs,
  resolveHiddenNavigationTabs,
  resolveNavigationTabOrder,
  toggleNavigationTabVisibility,
  visibleNavigationTabs,
} from "./navigationTabs.ts";

describe("navigationTabs", () => {
  it("defaults to Chats, PRs and Usage in the bar", () => {
    expect(resolveNavigationTabOrder(undefined)).toEqual(NAVIGATION_TAB_ORDER);
    expect(visibleNavigationTabs(undefined, undefined, DEFAULT_NAVIGATION_TAB_CAPACITY)).toEqual([
      "threads",
      "pullRequests",
      "usage",
    ]);
    expect(overflowNavigationTabs(undefined, undefined, DEFAULT_NAVIGATION_TAB_CAPACITY)).toEqual(
      [],
    );
  });

  it("completes partial or unknown saved orders without duplicates", () => {
    expect(resolveNavigationTabOrder(["unknown", "threads", "threads"])).toEqual([
      "threads",
      "pullRequests",
      "usage",
    ]);
  });

  it("moves tabs within bounds", () => {
    expect(moveNavigationTab(NAVIGATION_TAB_ORDER, "usage", 1)).toEqual([
      "threads",
      "usage",
      "pullRequests",
    ]);
    expect(moveNavigationTab(NAVIGATION_TAB_ORDER, "threads", -5)).toEqual(NAVIGATION_TAB_ORDER);
    expect(moveNavigationTab(NAVIGATION_TAB_ORDER, "threads", 99)).toEqual([
      "pullRequests",
      "usage",
      "threads",
    ]);
  });

  it("toggles visibility and promotes overflow tabs into the bar", () => {
    const hidden = toggleNavigationTabVisibility([], "usage");
    expect(resolveHiddenNavigationTabs(hidden)).toEqual(["usage"]);
    expect(enabledNavigationTabs(NAVIGATION_TAB_ORDER, hidden)).toEqual([
      "threads",
      "pullRequests",
    ]);
    expect(visibleNavigationTabs(NAVIGATION_TAB_ORDER, hidden)).toEqual([
      "threads",
      "pullRequests",
    ]);
    expect(overflowNavigationTabs(NAVIGATION_TAB_ORDER, hidden)).toEqual([]);
    expect(toggleNavigationTabVisibility(hidden, "usage")).toEqual([]);
  });
});
