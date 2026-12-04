import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const colorPattern = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/;

function applicationFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? applicationFiles(path) : [path];
  });
}

describe("application colour tokens", () => {
  it("keeps literal colours and palette utilities in the CSS token block only (AC-2)", () => {
    const violations: string[] = [];
    for (const path of applicationFiles("src/app")) {
      let inTokens = false;
      readFileSync(path, "utf8").split("\n").forEach((line, index) => {
        if (path === "src/app/globals.css" && line === "@theme {") inTokens = true;
        if (colorPattern.test(line) && !(inTokens && /^\s+--[\w-]+:/.test(line))) {
          violations.push(`${path}:${index + 1}`);
        }
        if (line === "}") inTokens = false;
      });
    }
    expect(violations).toEqual([]);
  });
});
