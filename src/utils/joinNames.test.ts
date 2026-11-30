import { describe, expect, it } from "vitest";
import { joinNames } from "./joinNames";

describe("joinNames", () => {
  it("U-305 one name is returned as-is", () => {
    expect(joinNames(["Jordan T."])).toBe("Jordan T.");
  });

  it("U-306 two names join with and", () => {
    expect(joinNames(["Jordan T.", "Sam H."])).toBe("Jordan T. and Sam H.");
  });

  it("U-307 three names join with commas and a final and", () => {
    expect(joinNames(["Jordan T.", "Sam H.", "Ana P."])).toBe(
      "Jordan T., Sam H. and Ana P.",
    );
  });

  it("U-308 empty list is an empty string", () => {
    expect(joinNames([])).toBe("");
  });
});
