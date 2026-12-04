import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

describe("next-fix product decisions", () => {
  it("records next-fix selection, non-colour label, and focus/scroll navigation (AC-12)", () => {
    const document = readFileSync("docs/product-decisions.md", "utf8");
    const nextFix = document.split("### Next fix\n")[1]?.split("\n## ")[0];
    expect(nextFix).toBeDefined();
    expect(nextFix).toContain("At most one row");
    expect(nextFix).toContain("the next Save applies to");
    expect(nextFix).toContain("None is marked when no fix can be saved");
    expect(nextFix).toContain("written label");
    expect(nextFix).toContain("never colour alone");
    expect(nextFix).toContain("scrolls that fix into view and moves focus");
    expect(nextFix).toContain("hidden when no fix is next");
    expect(nextFix).toContain("sticky current-fix bar");
  });
});
