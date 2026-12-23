import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addPendingHandoff,
  getPendingHandoffs,
  settlePendingHandoff,
} from "../src/background/bulkSync/pendingHandoffs";
import type { Chat, UserContent } from "../src/model/haevn_model";
import type { GeminiConversationData, GeminiFileInfo } from "../src/providers/gemini/model";
import { transformGeminiToHaevn } from "../src/providers/gemini/transformer";
import { log } from "../src/utils/logger";
import {
  countUnstoredMedia,
  processExternalAssets,
  unstoredMediaCodes,
} from "../src/utils/media_utils";
import { FakeOpfs } from "./helpers/fakeOpfs";

// HVN-159: a download route does the same thing in every context a transform runs in. Gemini's
// uploaded images (lh3.googleusercontent.com/gg/…) were fetched through a helper tab, which the
// bulk-sync Web Worker cannot open: the chat saved, the image stayed a link that answers 403.
// Now the extension fetches it with the Google cookies, in either context, and an image that
// could not be stored is marked on its part and counted.

const UPLOAD = "https://lh3.googleusercontent.com/gg/AbC_dEf-123";
const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

function conversation(files: GeminiFileInfo[]): GeminiConversationData {
  return {
    platform: "gemini",
    url: "https://gemini.google.com/app/abc",
    conversationId: "conv-1",
    title: "Pictures",
    messageCount: 2,
    extractedAt: "2024-06-01T10:00:00.000Z",
    messages: [
      {
        index: 1,
        content: "What is this?",
        timestamp: "2024-06-01T09:59:00.000Z",
        localTime: "x",
        role: "user",
        files,
      },
      {
        index: 2,
        content: "A picture.",
        timestamp: "2024-06-01T10:00:00.000Z",
        localTime: "x",
        role: "assistant",
        files: [],
      },
    ],
  };
}

/** The files of the chat's first message, as the parts the transform made of them. */
function userFiles(chat: Chat): UserContent[] {
  const first = Object.values(chat.messages).find((m) => m.message[0].kind === "request");
  const request = first?.message[0];
  if (request?.kind !== "request") throw new Error("expected a request");
  const part = request.parts[0];
  if (part.part_kind !== "user-prompt" || typeof part.content === "string") {
    throw new Error("expected a prompt with files");
  }
  return part.content.filter((c) => typeof c !== "string");
}

function respondWith(status: number, contentType = "image/jpeg") {
  return vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(status === 200 ? JPEG_BYTES : "no", {
        status,
        headers: { "content-type": contentType },
      }),
  );
}

let fs: FakeOpfs;

beforeEach(() => {
  fs = new FakeOpfs();
  fs.install();
  vi.spyOn(log, "info").mockImplementation(() => {});
  vi.spyOn(log, "warn").mockImplementation(() => {});
  vi.spyOn(log, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a Gemini upload in the bulk-sync worker (a tab id, no chrome.tabs)", () => {
  it("is stored by the extension's own fetch, with the cookies and the full size, and opens nothing", async () => {
    const fetchSpy = respondWith(200);
    vi.stubGlobal("fetch", fetchSpy);
    const postMessage = vi.fn();
    vi.stubGlobal("self", { postMessage });
    vi.stubGlobal("chrome", { runtime: { lastError: null } });
    expect((globalThis.chrome as { tabs?: unknown }).tabs).toBeUndefined();

    const chat = await transformGeminiToHaevn(
      conversation([{ url: UPLOAD, name: "photo.jpg", type: "image/jpeg" }]),
      7,
    );

    const [part] = userFiles(chat);
    expect(part).toMatchObject({ kind: "binary", media_type: "image/jpeg" });
    expect((part as { data: string }).data).toMatch(/^media\/conv-1\/.+_0\.jpg$/);
    expect(fs.size((part as { data: string }).data)).toBe(JPEG_BYTES.length);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe(`${UPLOAD}=s0`);
    expect(fetchSpy.mock.calls[0][1]?.credentials).toBe("include");
    expect(postMessage).not.toHaveBeenCalled();
    expect(countUnstoredMedia(chat)).toBe(0);
  });
});

describe("a Gemini upload in the service worker (chrome.tabs present)", () => {
  it("is stored the same way, and no tab is created or messaged", async () => {
    const fetchSpy = respondWith(200);
    vi.stubGlobal("fetch", fetchSpy);
    const create = vi.fn();
    const sendMessage = vi.fn();
    vi.stubGlobal("chrome", {
      runtime: { lastError: null },
      tabs: { create, sendMessage, remove: vi.fn() },
      scripting: { executeScript: vi.fn() },
    });

    const chat = await transformGeminiToHaevn(
      conversation([{ url: UPLOAD, name: "photo.jpg", type: "image/jpeg" }]),
      7,
    );

    const [part] = userFiles(chat);
    expect(part).toMatchObject({ kind: "binary", media_type: "image/jpeg" });
    expect(fs.files()).toHaveLength(1);
    expect(fetchSpy.mock.calls[0][0]).toBe(`${UPLOAD}=s0`);
    expect(fetchSpy.mock.calls[0][1]?.credentials).toBe("include");
    expect(create).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe("the size a Gemini upload is stored at", () => {
  it("asks for =s0 only on a /gg/ link that names no size (lh3.googleusercontent.com and lh3.google.com)", async () => {
    const fetchSpy = respondWith(200);
    vi.stubGlobal("fetch", fetchSpy);
    const sized = `${UPLOAD}=w512`;
    const queried = `${UPLOAD}?authuser=0`;
    const elsewhere = "https://lh3.googleusercontent.com/a/AvatarId";
    const islandGenBare = "https://lh3.google.com/gg/IslandBare_123";
    const islandGenSized = "https://lh3.google.com/gg/IslandSized_123=s1152-rw";
    const islandGenQueried = "https://lh3.google.com/gg/IslandQueried_123?authuser=0";

    const chat = await transformGeminiToHaevn(
      conversation([
        { url: UPLOAD },
        { url: sized },
        { url: queried },
        { url: elsewhere },
        { url: islandGenBare },
        { url: islandGenSized },
        { url: islandGenQueried },
      ]),
    );

    expect(fetchSpy.mock.calls.map(([url]) => url).sort()).toEqual(
      [
        `${UPLOAD}=s0`,
        sized,
        queried,
        elsewhere,
        `${islandGenBare}=s0`,
        islandGenSized,
        islandGenQueried,
      ].sort(),
    );
    expect(fetchSpy.mock.calls.every(([, init]) => init?.credentials === "include")).toBe(true);
    expect(countUnstoredMedia(chat)).toBe(0);
  });
});

describe("an image that could not be stored", () => {
  const SECRET_URL = "https://lh3.googleusercontent.com/gg/PathId?k=SECRETQUERY#SECRETFRAGMENT";

  function logged(): string {
    return [log.info, log.warn, log.error]
      .flatMap((spy) => vi.mocked(spy).mock.calls.flat())
      .map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack}` : JSON.stringify(arg)))
      .join("\n");
  }

  it("stays a link, marked with why, and is counted", async () => {
    vi.stubGlobal("fetch", respondWith(403));

    const chat = await transformGeminiToHaevn(
      conversation([{ url: SECRET_URL, name: "photo.jpg", type: "image/jpeg" }]),
    );

    const [part] = userFiles(chat);
    expect(part).toEqual({
      kind: "image-url",
      url: SECRET_URL,
      vendor_metadata: { unstored: "http_403" },
    });
    expect(countUnstoredMedia(chat)).toBe(1);
    expect(unstoredMediaCodes(chat)).toEqual(["http_403"]);
    expect(fs.files()).toEqual([]);
  });

  it("logs the address as origin and path, never its query or fragment", async () => {
    vi.stubGlobal("fetch", respondWith(403));

    await transformGeminiToHaevn(conversation([{ url: SECRET_URL, type: "image/jpeg" }]));

    const text = logged();
    // the capture is not empty: the failure was logged, with the path every media line carries
    expect(text).toContain("lh3.googleusercontent.com/gg/PathId");
    expect(text).not.toContain("SECRETQUERY");
    expect(text).not.toContain("SECRETFRAGMENT");
  });

  it("carries a code for each way a download ends", async () => {
    const run = async (setup: () => void, extra: Record<string, unknown> = {}) => {
      setup();
      const [part] = await processExternalAssets([{ url: UPLOAD, type: "image/jpeg" }], {
        chatId: "c",
        messageId: "m",
        retries: 0,
        logPrefix: "[test]",
        ...extra,
      });
      return part;
    };
    const code = (part: UserContent) => (part as { vendor_metadata?: unknown }).vendor_metadata;

    expect(code(await run(() => vi.stubGlobal("fetch", respondWith(404))))).toEqual({
      unstored: "http_404",
    });
    expect(
      code(
        await run(() =>
          vi.stubGlobal(
            "fetch",
            vi.fn(async () => {
              throw new TypeError("Failed to fetch");
            }),
          ),
        ),
      ),
    ).toEqual({ unstored: "fetch_failed" });
    expect(
      code(
        await run(
          () =>
            vi.stubGlobal(
              "fetch",
              vi.fn(() => new Promise(() => {})),
            ),
          {
            overallTimeoutMs: 20,
          },
        ),
      ),
    ).toEqual({ unstored: "timeout" });
    expect(
      code(
        await run(() => {
          vi.stubGlobal("fetch", respondWith(200));
          fs.failures.writableWriteThrows = true;
          fs.failures.syncWriteThrows = true;
        }),
      ),
    ).toEqual({ unstored: "save_failed" });
  });

  it("writes no file for a download that loses the timeout race, and counts its link once (HVN-160)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        // the download outlives the overall timeout, and cannot be cancelled
        await new Promise((resolve) => setTimeout(resolve, 60));
        return new Response(JPEG_BYTES, { status: 200, headers: { "content-type": "image/jpeg" } });
      }),
    );

    const [part] = await processExternalAssets([{ url: UPLOAD, type: "image/jpeg" }], {
      chatId: "c",
      messageId: "m",
      retries: 0,
      overallTimeoutMs: 20,
      logPrefix: "[test]",
    });
    expect(part).toEqual({
      kind: "image-url",
      url: UPLOAD,
      vendor_metadata: { unstored: "timeout" },
    });
    expect(countUnstoredMedia({ parts: [part] })).toBe(1);

    // past the end of the download: it has finished, and would have written its file by now
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(fs.files()).toEqual([]);
  });

  it("marks a page's blob: link without fetching it: the extension cannot reach it", async () => {
    const fetchSpy = respondWith(200);
    vi.stubGlobal("fetch", fetchSpy);

    const chat = await transformGeminiToHaevn(
      conversation([{ url: "blob:https://gemini.google.com/0000", type: "image/png" }]),
    );

    expect(userFiles(chat)[0]).toMatchObject({
      kind: "image-url",
      vendor_metadata: { unstored: "fetch_failed" },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("is not marked when the caller reads only (media: skip), and writes nothing", async () => {
    const fetchSpy = respondWith(403);
    vi.stubGlobal("fetch", fetchSpy);

    const [part] = await processExternalAssets([{ url: UPLOAD, type: "image/jpeg" }], {
      chatId: "c",
      messageId: "m",
      media: "skip",
    });

    expect(part).toEqual({ kind: "image-url", url: UPLOAD });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("is not marked when an earlier sync's file is kept instead", async () => {
    const options = { chatId: "c", messageId: "m", retries: 0, logPrefix: "[test]" };
    vi.stubGlobal("fetch", respondWith(200));
    await processExternalAssets([{ url: UPLOAD, type: "image/jpeg" }], options);

    vi.stubGlobal("fetch", respondWith(403));
    const [part] = await processExternalAssets([{ url: UPLOAD, type: "image/jpeg" }], options);

    expect(part).toMatchObject({ kind: "binary" });
    expect(unstoredMediaCodes(part)).toEqual([]);
  });
});

describe("a link kept on purpose (linkOnly)", () => {
  it("is not fetched, marked or counted, and the other files keep their place", async () => {
    const fetchSpy = respondWith(200);
    vi.stubGlobal("fetch", fetchSpy);

    const chat = await transformGeminiToHaevn(
      conversation([
        { url: "https://encrypted-tbn0.gstatic.com/images?q=tbn:SECRET", type: "image/jpeg" },
        { url: UPLOAD, type: "image/jpeg" },
        { url: "https://i.ytimg.com/vi/x/hq.jpg", type: "image/jpeg" },
      ]),
    );

    const parts = userFiles(chat);
    expect(parts[0]).toEqual({
      kind: "image-url",
      url: "https://encrypted-tbn0.gstatic.com/images?q=tbn:SECRET",
    });
    expect(parts[2]).toEqual({ kind: "image-url", url: "https://i.ytimg.com/vi/x/hq.jpg" });
    // the upload is the second file, so it is stored at index 1, as it was before linkOnly
    expect(parts[1]).toMatchObject({ kind: "binary" });
    expect((parts[1] as { data: string }).data).toMatch(/_1\.jpg$/);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe(`${UPLOAD}=s0`);
    expect(countUnstoredMedia(chat)).toBe(0);
  });

  it("never sends credentials to a host that only looks like Google's", async () => {
    const fetchSpy = respondWith(200);
    vi.stubGlobal("fetch", fetchSpy);
    const lookalikes = [
      "https://lh3.googleusercontent.com.evil.test/gg/abc",
      "https://lh3.googleusercontent.com@evil.test/gg/abc",
      "https://evil.test/lh3.googleusercontent.com/gg/abc",
      "https://evil-googleusercontent.com/gg/abc",
      "https://lh3.google.com.evil.test/gg/abc",
      "https://lh3.google.com@evil.test/gg/abc",
      "https://evil.test/lh3.google.com/gg/abc",
      "https://contribution.usercontent.google.com.evil.test/download?c=x",
      "https://contribution.usercontent.google.com@evil.test/download?c=x",
      "https://evil.test/contribution.usercontent.google.com/download?c=x",
    ];

    const chat = await transformGeminiToHaevn(
      conversation(lookalikes.map((url) => ({ url, type: "image/jpeg" }))),
    );

    expect(userFiles(chat)).toEqual(lookalikes.map((url) => ({ kind: "image-url", url })));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fetches only https://lh3.googleusercontent.com and https://lh3.google.com/gg/: every other route and http: stays a link (HVN-160, HVN-206)", async () => {
    const fetchSpy = respondWith(200);
    vi.stubGlobal("fetch", fetchSpy);
    const links = [
      // a real Google host, but not an allowed image host
      "https://drive-thirdparty.googleusercontent.com/gg/AbC",
      "https://lh4.googleusercontent.com/gg/AbC",
      "https://googleusercontent.com/gg/AbC",
      // the redirect hop, named as a file: its cookies are for the chain, not for a file
      "https://lh3.google.com/rd-gg/AbC",
      // avatars and non-/gg/ paths on lh3.google.com stay linkOnly
      "https://lh3.google.com/u/0/AbC",
      "https://lh3.google.com/a/AvatarId",
      "https://lh3.google.com/gg",
      "https://lh3.google.com/gg-other/AbC",
      // path traversal out of /gg/ is normalized by URL parsing and rejected
      "https://lh3.google.com/gg/../rd-gg/AbC",
      "https://lh3.google.com/gg/%2e%2e/rd-gg/AbC",
      // the right hosts over the wrong scheme
      "http://lh3.googleusercontent.com/gg/AbC",
      "http://lh3.google.com/gg/AbC",
      // no scheme and no host: nothing the extension can fetch
      "lh3.googleusercontent.com/gg/AbC",
      "lh3.google.com/gg/AbC",
    ];

    const chat = await transformGeminiToHaevn(
      conversation(links.map((url) => ({ url, type: "image/jpeg" }))),
    );

    expect(userFiles(chat)).toEqual(links.map((url) => ({ kind: "image-url", url })));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(countUnstoredMedia(chat)).toBe(0);
  });

  it("logs the host, and not the path or query, when a non-/gg/ link on lh3.google.com is kept (HVN-206)", async () => {
    const fetchSpy = respondWith(200);
    vi.stubGlobal("fetch", fetchSpy);
    const redirectHop = "https://lh3.google.com/rd-gg/AbC_REDIRECT?token=SECRETQUERY#SECRETFRAG";

    await transformGeminiToHaevn(conversation([{ url: redirectHop, type: "image/jpeg" }]));

    const infoLines = vi
      .mocked(log.info)
      .mock.calls.flat()
      .map((arg) => String(arg));
    const hostLines = infoLines.filter((line) => line.includes("lh3.google.com"));
    expect(hostLines).toHaveLength(1);
    expect(hostLines[0]).not.toContain("/rd-gg/");
    const everything = [log.info, log.warn, log.error]
      .flatMap((spy) => vi.mocked(spy).mock.calls.flat())
      .map((arg) => String(arg))
      .join("\n");
    expect(everything).not.toContain("AbC_REDIRECT");
    expect(everything).not.toContain("SECRET");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("logs the host, and not the address, of a link kept on another Google host (HVN-169)", async () => {
    const fetchSpy = respondWith(200);
    vi.stubGlobal("fetch", fetchSpy);
    const signed =
      "https://drive-thirdparty.googleusercontent.com/gg/AbC_SIGNED?token=SECRETQUERY#SECRETFRAGMENT";

    await transformGeminiToHaevn(
      conversation([
        { url: signed, type: "image/jpeg" },
        { url: UPLOAD, type: "image/jpeg" },
      ]),
    );

    // one line names the kept link's host, and it names no path and no query
    const infoLines = vi
      .mocked(log.info)
      .mock.calls.flat()
      .map((arg) => String(arg));
    const hostLines = infoLines.filter((line) => line.includes("drive-thirdparty"));
    expect(hostLines).toHaveLength(1);
    expect(hostLines[0]).toContain("drive-thirdparty.googleusercontent.com");
    expect(hostLines[0]).not.toContain("/gg/");
    // and no line of any level carries the address's path or query, the upload's own lines included
    const everything = [log.info, log.warn, log.error]
      .flatMap((spy) => vi.mocked(spy).mock.calls.flat())
      .map((arg) => String(arg))
      .join("\n");
    expect(everything).not.toContain("AbC_SIGNED");
    expect(everything).not.toContain("SECRET");
    // the upload on lh3 is still fetched: the new line is for the other host only
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("downloads Gemini uploaded files from https://contribution.usercontent.google.com/download to OPFS as BinaryContent (HVN-209)", async () => {
    const pdfBytes = new TextEncoder().encode("%PDF-1.4 synthetic pdf");
    const mdBytes = new TextEncoder().encode("# Synthetic Notes\n\nBody text.\n");
    const pdfUrl =
      "https://contribution.usercontent.google.com/download?c=synth1&filename=paper.pdf";
    const mdUrl = "https://contribution.usercontent.google.com/download?c=synth2&filename=notes.md";

    const fetchSpy = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === pdfUrl) {
        return new Response(pdfBytes, {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      return new Response(mdBytes, {
        status: 200,
        headers: { "content-type": "text/markdown; charset=utf-8" },
      });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const chat = await transformGeminiToHaevn(
      conversation([
        { url: pdfUrl, name: "paper.pdf", type: "application/pdf" },
        { url: mdUrl, name: "notes.md", type: "text/markdown" },
      ]),
    );

    const [pdfPart, mdPart] = userFiles(chat);
    expect(pdfPart).toMatchObject({
      kind: "binary",
      media_type: "application/pdf",
      identifier: "paper.pdf",
    });
    expect((pdfPart as { data: string }).data).toMatch(/^media\/conv-1\/.+_0\.pdf$/);
    expect(fs.size((pdfPart as { data: string }).data)).toBe(pdfBytes.length);

    expect(mdPart).toMatchObject({
      kind: "binary",
      media_type: "text/markdown; charset=utf-8",
      identifier: "notes.md",
    });
    expect((mdPart as { data: string }).data).toMatch(/^media\/conv-1\/.+_1\.md$/);
    expect(fs.size((mdPart as { data: string }).data)).toBe(mdBytes.length);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls.every(([, init]) => init?.credentials === "include")).toBe(true);
    expect(countUnstoredMedia(chat)).toBe(0);
  });

  it("falls back to DocumentUrl on failed PDF download and keeps assistant messages image-only (HVN-209)", async () => {
    const pdfUrl = "https://contribution.usercontent.google.com/download?c=fail&filename=paper.pdf";
    vi.stubGlobal("fetch", respondWith(403, "application/pdf"));

    const data = conversation([{ url: pdfUrl, name: "paper.pdf", type: "application/pdf" }]);
    data.messages[1].files = [{ url: pdfUrl, name: "paper.pdf", type: "application/pdf" }];
    const chat = await transformGeminiToHaevn(data);

    const [part] = userFiles(chat);
    expect(part).toEqual({
      kind: "document-url",
      url: pdfUrl,
      vendor_metadata: { unstored: "http_403" },
    });

    const assistantMsg = Object.values(chat.messages).find((m) => m.message[0].kind === "response");
    const response = assistantMsg?.message[0];
    if (response?.kind !== "response") throw new Error("expected a response");
    expect(response.parts.every((p) => p.part_kind === "text")).toBe(true);
  });

  it("rejects non-/download paths, traversal, and http: on contribution.usercontent.google.com without fetching (HVN-209)", async () => {
    const fetchSpy = respondWith(200, "application/pdf");
    vi.stubGlobal("fetch", fetchSpy);
    const rejected = [
      "https://contribution.usercontent.google.com/other",
      "https://contribution.usercontent.google.com/download/extra",
      "https://contribution.usercontent.google.com/download%2fextra",
      "https://contribution.usercontent.google.com/download/",
      "https://contribution.usercontent.google.com/download/../other",
      "https://contribution.usercontent.google.com/download/%2e%2e/other",
      "http://contribution.usercontent.google.com/download?c=x",
    ];

    const chat = await transformGeminiToHaevn(
      conversation(rejected.map((url) => ({ url, name: "paper.pdf", type: "application/pdf" }))),
    );

    expect(userFiles(chat)).toEqual(rejected.map((url) => ({ kind: "document-url", url })));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(countUnstoredMedia(chat)).toBe(0);
  });

  it("logs hostname only when a non-/download link on contribution.usercontent.google.com is kept (HVN-209)", async () => {
    const fetchSpy = respondWith(200, "application/pdf");
    vi.stubGlobal("fetch", fetchSpy);
    const rejectedUrl =
      "https://contribution.usercontent.google.com/other/PRIVATE_PATH?token=SECRETQUERY#SECRETFRAG";

    await transformGeminiToHaevn(
      conversation([{ url: rejectedUrl, name: "paper.pdf", type: "application/pdf" }]),
    );

    const infoLines = vi
      .mocked(log.info)
      .mock.calls.flat()
      .map((arg) => String(arg));
    const hostLines = infoLines.filter((line) =>
      line.includes("contribution.usercontent.google.com"),
    );
    expect(hostLines).toHaveLength(1);
    expect(hostLines[0]).not.toContain("/other/");
    const everything = [log.info, log.warn, log.error]
      .flatMap((spy) => vi.mocked(spy).mock.calls.flat())
      .map((arg) => String(arg))
      .join("\n");
    expect(everything).not.toContain("PRIVATE_PATH");
    expect(everything).not.toContain("SECRET");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("is not fetched, marked or counted by the generic caller either", async () => {
    const fetchSpy = respondWith(200);
    vi.stubGlobal("fetch", fetchSpy);

    const parts = await processExternalAssets(
      [{ url: "https://example.test/a.png", type: "image/png", linkOnly: true }],
      { chatId: "c", messageId: "m" },
    );

    expect(parts).toEqual([{ kind: "image-url", url: "https://example.test/a.png" }]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fs.files()).toEqual([]);
  });
});

describe("the manifest", () => {
  it("lets the extension reach Gemini's image and file download hosts, and no wildcard googleusercontent host (HVN-160, HVN-209)", () => {
    const manifest = JSON.parse(readFileSync("src/manifest.json", "utf8"));

    expect(manifest.host_permissions).toEqual(
      expect.arrayContaining([
        "*://lh3.googleusercontent.com/*",
        "*://lh3.google.com/*",
        "*://contribution.usercontent.google.com/*",
      ]),
    );
    // the wide pattern granted every googleusercontent subdomain to the extension's fetches
    expect(manifest.host_permissions).not.toContain("*://*.googleusercontent.com/*");
  });
});

describe("the run's count of media not stored", () => {
  it("adds up two reports settled at the same moment", async () => {
    await Promise.all([settlePendingHandoff("c1", 2), settlePendingHandoff("c2", 3)]);

    expect((await getPendingHandoffs()).unstoredMedia).toBe(5);
  });

  it("survives the hand-off of the next chat, which the tick makes while reports come in", async () => {
    await addPendingHandoff("c1");
    await settlePendingHandoff("c1", 2);
    await addPendingHandoff("c2");
    await settlePendingHandoff("c2", 1);

    expect((await getPendingHandoffs()).unstoredMedia).toBe(3);
  });

  it("is not changed by a report that has none", async () => {
    await settlePendingHandoff("c1", 4);
    await settlePendingHandoff("c2");

    expect((await getPendingHandoffs()).unstoredMedia).toBe(4);
  });
});
