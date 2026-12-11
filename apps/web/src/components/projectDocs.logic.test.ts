import { describe, expect, it } from "vite-plus/test";
import { docsBadge, docsTree, visibleDocs } from "./projectDocs.logic";

describe("project docs panel mapping", () => {
  it("maps per-file states rather than the remote sync state", () => {
    expect(docsBadge("dirty")).toEqual({ label: "dirty", className: "text-warning" });
    expect(docsBadge("new")).toEqual({ label: "new", className: "text-primary" });
    expect(docsBadge("synced")).toEqual({ label: "synced", className: "text-muted-foreground" });
  });
  it("hides seed placeholders and groups nested documents with the most urgent badge", () => {
    const files = [
      { path: "AGENTS.md", state: "synced" as const },
      { path: "decisions/a.md", state: "synced" as const },
      { path: "decisions/b.md", state: "dirty" as const },
      { path: "memory/.gitkeep", state: "synced" as const },
    ];
    expect(visibleDocs(files).map((f) => f.path)).toEqual([
      "AGENTS.md",
      "decisions/a.md",
      "decisions/b.md",
    ]);
    expect(docsTree(files).map((f) => [f.path, f.state, f.children.length])).toEqual([
      ["AGENTS.md", "synced", 0],
      ["decisions/", "dirty", 2],
      ["memory/", "synced", 0],
    ]);
  });
});
