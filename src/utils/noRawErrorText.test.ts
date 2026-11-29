import { describe, expect, it } from "vitest";

const files = {
  ...import.meta.glob("../pages/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob("../components/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
} as Record<string, string>;

const RAW_ERROR =
  /\b(?:error|err|e)\.(?:message|code)\b|\bas\s+\w+\)\s*\.(?:message|code)\b/;

describe("no raw error text in player-facing code", () => {
  it("U-300 no file in src/pages or src/components references error.message or error.code", () => {
    const offenders = Object.entries(files)
      .filter(([path]) => !/\.test\.tsx?$/.test(path))
      .filter(([, content]) => RAW_ERROR.test(content))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});
