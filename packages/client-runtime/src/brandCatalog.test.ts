import { describe, expect, it } from "@effect/vitest";

import { brandCatalog, stableBrandCatalog } from "./brandCatalog.ts";

describe("branding catalog compatibility", () => {
  const source = "6f8d9c5af69c1421";
  const stable = "1c0b60942485e277";

  it("adds runtime aliases without changing stored keys or message trees", () => {
    const tree = ["TriCode ", ["name"]];
    const catalog = { [stable]: tree, unchanged: "Keep me" };
    const projected = brandCatalog(catalog);
    expect(projected).toEqual({ ...catalog, [source]: tree });
    expect(stableBrandCatalog({ [source]: tree, unchanged: "Keep me" })).toEqual(catalog);
    expect(catalog).toEqual({ [stable]: tree, unchanged: "Keep me" });
    expect(stableBrandCatalog({ ...catalog, [source]: ["TriCode ", ["name"]] })).toEqual(catalog);
  });

  it("preserves an explicit source entry when adding compatibility aliases", () => {
    const catalog = { [stable]: "Legacy", [source]: "Explicit" };
    expect(brandCatalog(catalog)).toEqual(catalog);
  });

  it("rejects colliding source keys instead of silently dropping a message", () => {
    expect(() => stableBrandCatalog({ [source]: "New", [stable]: "Existing" })).toThrow(
      /collision/i,
    );
  });
});
