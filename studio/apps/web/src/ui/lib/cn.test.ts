import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn knows our tokens", () => {
  it("keeps both a named type style and a text colour", () => {
    const out = cn("text-title-03", "text-fg-secondary");
    expect(out).toContain("text-title-03");
    expect(out).toContain("text-fg-secondary");
  });
  it("lets a later padding override a named spacing token", () => {
    expect(cn("p-card-padding", "p-0")).toBe("p-0");
  });
  it("replaces one type style with another", () => {
    expect(cn("text-title-03", "text-body-02-regular")).toBe("text-body-02-regular");
  });
  it("replaces one shadow token with another", () => {
    expect(cn("shadow-card", "shadow-overlay")).toBe("shadow-overlay");
  });
});
