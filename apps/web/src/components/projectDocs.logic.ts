import type { ProjectDocsFile } from "@t3tools/contracts";

type Doc = Pick<ProjectDocsFile, "path" | "state">;
export function docsBadge(state: ProjectDocsFile["state"]) {
  return {
    label: state,
    className:
      state === "dirty"
        ? "text-warning"
        : state === "new"
          ? "text-primary"
          : "text-muted-foreground",
  };
}
export function visibleDocs<A extends { path: string }>(files: readonly A[]): A[] {
  return files.filter((file) => !file.path.endsWith("/.gitkeep"));
}
export function docsTree<A extends Doc>(files: readonly A[]) {
  const rows: Array<{ path: string; state: Doc["state"]; children: A[] }> = [];
  for (const file of files) {
    const slash = file.path.indexOf("/");
    const path = slash < 0 ? file.path : file.path.slice(0, slash + 1);
    let row = rows.find((item) => item.path === path);
    if (!row) {
      row = { path, state: "synced", children: [] };
      rows.push(row);
    }
    if (!file.path.endsWith("/.gitkeep")) {
      if (slash >= 0) row.children.push(file);
      if (file.state === "dirty" || (file.state === "new" && row.state !== "dirty"))
        row.state = file.state;
    }
  }
  return rows;
}
