import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ChatMessage, UserContent } from "../src/model/haevn_model";

let Thread: typeof import("../src/viewer/viewer").Thread;
let resolveSafeBlobMimeType: typeof import("../src/viewer/viewer").resolveSafeBlobMimeType;
let attachmentLinkProps: typeof import("../src/viewer/viewer").attachmentLinkProps;

function renderUserAttachments(attachments: Exclude<UserContent, string>[]): string {
  const msg: ChatMessage = {
    id: "m1",
    childrenIds: [],
    message: [
      {
        kind: "request",
        parts: [
          {
            part_kind: "user-prompt",
            content: ["See attached.", ...attachments],
            timestamp: "2026-12-23T12:00:00.000Z",
          },
        ],
      },
    ],
    model: "gemini",
    done: true,
    timestamp: Date.UTC(2026, 11, 23, 12, 0),
    chatId: "chat-1",
  };

  return renderToStaticMarkup(
    <Thread
      start={msg}
      map={{ m1: msg }}
      visibleIndex={new Map()}
      setVisibleIndex={() => {}}
      markdownEnabled={false}
    />,
  );
}

describe("viewer non-image attachment cards (HVN-209)", () => {
  beforeAll(async () => {
    vi.stubGlobal("document", { getElementById: () => null });
    ({ Thread, resolveSafeBlobMimeType, attachmentLinkProps } = await import(
      "../src/viewer/viewer"
    ));
  });

  it("renders a clickable link for https DocumentUrl and prefers ?filename= over /download", () => {
    const url =
      "https://contribution.usercontent.google.com/download?c=synth&filename=paper%20v2.pdf";
    const markup = renderUserAttachments([{ kind: "document-url", url }]);

    expect(markup).toContain(
      `href="https://contribution.usercontent.google.com/download?c=synth&amp;filename=paper%20v2.pdf"`,
    );
    expect(markup).toContain('target="_blank"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(markup).toContain(">paper v2.pdf<");
    expect(markup).not.toContain(">download<");
  });

  it("renders a downloadable link for data: BinaryContent without double-escaping special characters", () => {
    const markup = renderUserAttachments([
      {
        kind: "binary",
        media_type: "application/pdf",
        data: "JVBERi0xLjQ=",
        identifier: "Q&A <draft>.pdf",
      },
    ]);

    expect(markup).toContain('href="data:application/pdf;base64,JVBERi0xLjQ="');
    expect(markup).toContain('download="Q&amp;A &lt;draft&gt;.pdf"');
    expect(markup).toContain(">Q&amp;A &lt;draft&gt;.pdf<");
    // Must not double-escape into &amp;amp;
    expect(markup).not.toContain("&amp;amp;");
  });

  it("does not render a clickable link for unsafe URL schemes", () => {
    const markup = renderUserAttachments([
      { kind: "document-url", url: "javascript:alert(1)" },
      { kind: "document-url", url: "file:///etc/passwd" },
    ]);

    expect(markup).not.toContain("<a ");
    expect(markup).not.toContain("javascript:");
    expect(markup).not.toContain("file:///etc/passwd");
  });

  it("downgrades active document MIME types to application/octet-stream when building same-origin Blobs", () => {
    expect(resolveSafeBlobMimeType("application/octet-stream", "text/html")).toBe(
      "application/octet-stream",
    );
    expect(resolveSafeBlobMimeType("application/octet-stream", "text/html; charset=utf-8")).toBe(
      "application/octet-stream",
    );
    expect(resolveSafeBlobMimeType("application/octet-stream", "application/xhtml+xml")).toBe(
      "application/octet-stream",
    );
    expect(resolveSafeBlobMimeType("application/octet-stream", "text/xml")).toBe(
      "application/octet-stream",
    );
    expect(
      resolveSafeBlobMimeType("application/octet-stream", "application/xml; charset=utf-8"),
    ).toBe("application/octet-stream");
    expect(resolveSafeBlobMimeType("image/svg+xml", "application/octet-stream", false)).toBe(
      "application/octet-stream",
    );
    expect(resolveSafeBlobMimeType("image/svg+xml", "image/svg+xml", false)).toBe(
      "application/octet-stream",
    );
    // SVG rendered inside <img> stays image/svg+xml
    expect(resolveSafeBlobMimeType("image/svg+xml", "image/svg+xml", true)).toBe("image/svg+xml");
  });

  it("preserves UTF-8 charset for text/plain Blobs when getMediaContent returns a bare MIME type", () => {
    expect(resolveSafeBlobMimeType("text/plain", "text/plain; charset=utf-8")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(resolveSafeBlobMimeType("text/plain", "text/plain")).toBe("text/plain; charset=utf-8");
    expect(resolveSafeBlobMimeType("text/plain", "text/plain; charset=iso-8859-1")).toBe(
      "text/plain; charset=iso-8859-1",
    );
    expect(resolveSafeBlobMimeType("application/pdf", "application/pdf")).toBe("application/pdf");
    expect(resolveSafeBlobMimeType("text/markdown", "text/markdown; charset=utf-8")).toBe(
      "text/markdown; charset=utf-8",
    );
  });

  it("opens blob: attachments inline only for passive preview allowlist and forces download={displayName} for all others", () => {
    const blobUrl = "blob:chrome-extension://synthetic-ext-id/00000000-0000-0000-0000-000000000001";

    for (const mime of [
      "application/pdf",
      "text/plain",
      "text/plain; charset=utf-8",
      "application/json",
    ]) {
      expect(attachmentLinkProps(blobUrl, mime, "sample.txt")).toEqual({
        href: blobUrl,
        target: "_blank",
        rel: "noopener noreferrer",
      });
    }

    for (const [mime, name] of [
      ["text/markdown; charset=utf-8", "notes.md"],
      ["text/html", "untrusted.html"],
      ["application/xml", "feed.xml"],
      ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "report.docx"],
      ["application/octet-stream", "archive.zip"],
    ] as const) {
      expect(attachmentLinkProps(blobUrl, mime, name)).toEqual({
        href: blobUrl,
        download: name,
      });
    }
  });
});
