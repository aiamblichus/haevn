import { describe, expect, it } from "vitest";
import { getExtensionFromMimeType } from "../src/services/mediaStorage";

describe("getExtensionFromMimeType", () => {
  it("strips MIME parameters such as charset before resolving extensions (HVN-209)", () => {
    expect(getExtensionFromMimeType("text/markdown; charset=utf-8")).toBe("md");
    expect(getExtensionFromMimeType("text/plain; charset=utf-8")).toBe("txt");
    expect(getExtensionFromMimeType("APPLICATION/JSON; charset=UTF-8")).toBe("json");
    expect(getExtensionFromMimeType("application/pdf")).toBe("pdf");
    expect(getExtensionFromMimeType("application/octet-stream")).toBe("bin");
  });
});
