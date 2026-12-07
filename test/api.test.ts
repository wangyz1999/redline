import { describe, expect, it } from "vitest";
import { crossSite } from "../src/server/api.js";

describe("api", () => {
  it("refuses requests other sites send through the browser", () => {
    expect(crossSite({})).toBe(false); // the CLI
    expect(crossSite({ origin: "http://localhost:4747" })).toBe(false);
    expect(crossSite({ origin: "http://127.0.0.1:5174", "sec-fetch-site": "same-origin" })).toBe(false);
    expect(crossSite({ origin: "https://example.com" })).toBe(true);
    expect(crossSite({ origin: "null" })).toBe(true);
    expect(crossSite({ origin: "http://localhost.example.com" })).toBe(true);
    expect(crossSite({ "sec-fetch-site": "cross-site" })).toBe(true);
  });
});
