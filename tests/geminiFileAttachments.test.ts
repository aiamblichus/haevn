import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractGeminiMessages } from "../src/providers/gemini/extractor";
import { log } from "../src/utils/logger";

// HVN-209: Gemini renders non-image user file uploads (PDF, Markdown, plain text, etc.) as
// <button> chips before [data-testid="user-prompt-bubble"] inside section[data-test-id="user-query"].
// Clicking a chip mounts [data-testid="immersive-sources-files-viewer"] with the full untruncated
// filename and an authenticated download URL at contribution.usercontent.google.com/download.
// All fixtures below are synthetic.

function domOf(html: string, url = "https://gemini.google.com/u/0/app/0123456789abcdef"): Document {
  const req = createRequire(createRequire(import.meta.url).resolve("turndown"));
  const win = req("@mixmark-io/domino").createWindow(html, url);
  const list = Object.getPrototypeOf(win.document.body.querySelectorAll("div"));
  list.forEach ??= Array.prototype.forEach;
  list[Symbol.iterator] ??= Array.prototype[Symbol.iterator];
  return win.document;
}

async function withPage<T>(doc: Document, run: () => Promise<T>): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const before = ["document", "window"].map((k) => [k, Object.getOwnPropertyDescriptor(g, k)]);
  const parsed = new URL(doc.URL);
  Object.defineProperty(g, "document", { value: doc, configurable: true, writable: true });
  Object.defineProperty(g, "window", {
    value: {
      location: {
        hostname: parsed.hostname,
        pathname: parsed.pathname,
        href: doc.URL,
      },
    },
    configurable: true,
    writable: true,
  });
  try {
    return await run();
  } finally {
    for (const [k, d] of before as [string, PropertyDescriptor | undefined][]) {
      if (d) Object.defineProperty(g, k, d);
      else delete g[k];
    }
  }
}

function fileChipHtml(opts: {
  id: string;
  badge: string;
  label: string;
  ariaLabel?: string;
}): string {
  return `
    <button
      id="${opts.id}"
      type="button"
      data-base-ui-tooltip-trigger="true"
      aria-label="${opts.ariaLabel ?? opts.label}"
    >
      <div data-trigger-disabled="true">
        <div><span>${opts.badge}</span></div>
        <span>${opts.label}</span>
      </div>
    </button>
  `;
}

function viewerPanelHtml(opts: { href: string; titleBdi?: string; asideLabel?: string }): string {
  const heading = opts.titleBdi ? `<h2><bdi>${opts.titleBdi}</bdi></h2>` : "";
  const asideAttr = opts.asideLabel ? ` aria-label="${opts.asideLabel}"` : "";
  return `
    <aside${asideAttr}>
      <div data-testid="immersive-sources-files-viewer">
        <div data-testid="sources-viewer-toolbar">
          ${heading}
          <a data-testid="sources-viewer-open-external" href="${opts.href}">Open external</a>
          <button type="button" data-testid="panel-fullscreen-toggle">Fullscreen</button>
          <button type="button" aria-label="Close">Close</button>
        </div>
      </div>
    </aside>
  `;
}

function mountViewer(
  panelColumn: HTMLElement,
  opts: { href: string; titleBdi?: string; asideLabel?: string },
  onClose?: () => void,
): void {
  panelColumn.innerHTML = viewerPanelHtml(opts);
  const fullscreenBtn = panelColumn.querySelector('button[data-testid="panel-fullscreen-toggle"]');
  const closeBtn = fullscreenBtn?.nextElementSibling as HTMLElement | null;
  closeBtn?.addEventListener("click", () => {
    panelColumn.innerHTML = "";
    onClose?.();
  });
}

beforeEach(() => {
  vi.spyOn(log, "info").mockImplementation(() => {});
  vi.spyOn(log, "warn").mockImplementation(() => {});
  vi.spyOn(log, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Gemini non-image user file attachments (HVN-209)", () => {
  it("clicks a single PDF chip, captures full filename + download URL + MIME type, and closes the viewer", async () => {
    vi.useFakeTimers();

    const downloadUrl =
      "https://contribution.usercontent.google.com/download?c=synth-pdf-1&filename=synthetic-paper.pdf";
    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div>
                <div>
                  ${fileChipHtml({ id: "chip-pdf", badge: "PDF", label: "synthetic-paper.pdf" })}
                </div>
                <div data-testid="user-prompt-bubble">
                  <button data-testid="user-prompt-collapse-toggle"><span>Show</span><span>more</span></button>
                  <div data-testid="user-prompt-content"><p>Summarize this PDF.</p></div>
                </div>
                <div data-testid="user-turn-actions">
                  <button><span>Copy</span><span>text</span></button>
                </div>
              </div>
            </section>
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    const panelColumn = doc.querySelector('[data-testid="chat-split-panel-column"]') as HTMLElement;
    const chip = doc.getElementById("chip-pdf") as HTMLElement;
    const collapseBtn = doc.querySelector(
      '[data-testid="user-prompt-collapse-toggle"]',
    ) as HTMLElement;
    const actionBtn = doc.querySelector('[data-testid="user-turn-actions"] button') as HTMLElement;

    const collapseClick = vi.spyOn(collapseBtn, "click");
    const actionClick = vi.spyOn(actionBtn, "click");
    let closedCount = 0;

    chip.addEventListener("click", () => {
      setTimeout(() => {
        mountViewer(panelColumn, { href: downloadUrl, titleBdi: "synthetic-paper.pdf" }, () => {
          closedCount++;
        });
      }, 150);
    });

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(500);
    const messages = await extraction;

    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe("user");
    expect(messages[0].content).toBe("Summarize this PDF.");
    expect(messages[0].files).toEqual([
      {
        url: downloadUrl,
        name: "synthetic-paper.pdf",
        type: "application/pdf",
      },
    ]);
    expect(closedCount).toBe(1);
    expect(doc.querySelector('[data-testid="immersive-sources-files-viewer"]')).toBeFalsy();
    expect(collapseClick).not.toHaveBeenCalled();
    expect(actionClick).not.toHaveBeenCalled();
  });

  it("reads the full untruncated filename from h2 > bdi for a truncated Markdown chip and falls back to aside[aria-label]", async () => {
    vi.useFakeTimers();

    const mdUrl =
      "https://contribution.usercontent.google.com/download?c=synth-md-1&filename=very-long-synthetic-notes.md";
    const asideUrl =
      "https://contribution.usercontent.google.com/download?c=synth-txt-2&filename=fallback-aside.txt";

    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div>
                <div>
                  ${fileChipHtml({ id: "chip-md", badge: "MD", label: "very-long…notes.md" })}
                </div>
                <div data-testid="user-prompt-bubble">
                  <div data-testid="user-prompt-content"><p>Review these notes.</p></div>
                </div>
              </div>
            </section>
            <section data-test-id="user-query">
              <div>
                <div>
                  ${fileChipHtml({ id: "chip-txt", badge: "TXT", label: "fallback…txt" })}
                </div>
                <div data-testid="user-prompt-bubble">
                  <div data-testid="user-prompt-content"><p>And this text file.</p></div>
                </div>
              </div>
            </section>
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    const panelColumn = doc.querySelector('[data-testid="chat-split-panel-column"]') as HTMLElement;
    (doc.getElementById("chip-md") as HTMLElement).addEventListener("click", () => {
      setTimeout(() => {
        mountViewer(panelColumn, {
          href: mdUrl,
          titleBdi: "very-long-synthetic-notes.md",
          asideLabel: "should-not-win.md",
        });
      }, 100);
    });
    (doc.getElementById("chip-txt") as HTMLElement).addEventListener("click", () => {
      setTimeout(() => {
        mountViewer(panelColumn, {
          href: asideUrl,
          asideLabel: "fallback-aside.txt",
        });
      }, 100);
    });

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(1000);
    const messages = await extraction;

    expect(messages).toHaveLength(2);
    expect(messages[0].files).toEqual([
      {
        url: mdUrl,
        name: "very-long-synthetic-notes.md",
        type: "text/markdown",
      },
    ]);
    expect(messages[1].files).toEqual([
      {
        url: asideUrl,
        name: "fallback-aside.txt",
        type: "text/plain",
      },
    ]);
  });

  it("waits for the download href to update in place across multiple chips on the same turn", async () => {
    vi.useFakeTimers();

    const firstUrl =
      "https://contribution.usercontent.google.com/download?c=multi-1&filename=alpha.pdf";
    const secondUrl =
      "https://contribution.usercontent.google.com/download?c=multi-2&filename=beta.md";

    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div>
                <div>
                  ${fileChipHtml({ id: "chip-1", badge: "PDF", label: "alpha.pdf" })}
                  ${fileChipHtml({ id: "chip-2", badge: "MD", label: "beta.md" })}
                </div>
                <div data-testid="user-prompt-bubble">
                  <div data-testid="user-prompt-content"><p>Compare both files.</p></div>
                </div>
              </div>
            </section>
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    const panelColumn = doc.querySelector('[data-testid="chat-split-panel-column"]') as HTMLElement;
    (doc.getElementById("chip-1") as HTMLElement).addEventListener("click", () => {
      setTimeout(() => {
        mountViewer(panelColumn, { href: firstUrl, titleBdi: "alpha.pdf" });
      }, 120);
    });
    (doc.getElementById("chip-2") as HTMLElement).addEventListener("click", () => {
      // Simulates Gemini updating href & title in place while viewer stays mounted (~700ms).
      setTimeout(() => {
        const link = panelColumn.querySelector('a[data-testid="sources-viewer-open-external"]');
        const bdi = panelColumn.querySelector('[data-testid="sources-viewer-toolbar"] h2 bdi');
        link?.setAttribute("href", secondUrl);
        if (bdi) bdi.textContent = "beta.md";
      }, 700);
    });

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(1500);
    const [user] = await extraction;

    expect(user.files).toEqual([
      { url: firstUrl, name: "alpha.pdf", type: "application/pdf" },
      { url: secondUrl, name: "beta.md", type: "text/markdown" },
    ]);
    expect(doc.querySelector('[data-testid="immersive-sources-files-viewer"]')).toBeFalsy();
  });

  it("keeps uploaded images before non-image file attachments so image OPFS indices stay stable", async () => {
    vi.useFakeTimers();

    const imageUrl = "https://lh3.googleusercontent.com/gg/SyntheticImg=s0";
    const pdfUrl =
      "https://contribution.usercontent.google.com/download?c=mixed-1&filename=diagram.pdf";

    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div>
                <div>
                  ${fileChipHtml({ id: "chip-pdf-first", badge: "PDF", label: "diagram.pdf" })}
                  <button type="button" data-base-ui-tooltip-trigger="true" aria-label="photo.png">
                    <img src="${imageUrl}" alt="photo.png">
                    <span>IMG</span>
                    <span>photo.png</span>
                  </button>
                </div>
                <div data-testid="user-prompt-bubble">
                  <div data-testid="user-prompt-content"><p>Check both attachments.</p></div>
                </div>
              </div>
            </section>
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    // Domino resolves img.src against document.URL; preserve attribute value as Chrome does.
    const img = doc.querySelector("img") as unknown as HTMLImageElement;
    Object.defineProperty(img, "src", { value: imageUrl });

    const panelColumn = doc.querySelector('[data-testid="chat-split-panel-column"]') as HTMLElement;
    const imgBtn = img.closest("button") as HTMLElement;
    const imgBtnClick = vi.spyOn(imgBtn, "click");

    (doc.getElementById("chip-pdf-first") as HTMLElement).addEventListener("click", () => {
      setTimeout(() => {
        mountViewer(panelColumn, { href: pdfUrl, titleBdi: "diagram.pdf" });
      }, 100);
    });

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(500);
    const [user] = await extraction;

    // Even when the PDF chip appears earlier in the DOM, the image keeps index 0 and the PDF gets index 1.
    expect(user.files).toEqual([
      { url: imageUrl, name: "photo.png", type: "image" },
      { url: pdfUrl, name: "diagram.pdf", type: "application/pdf" },
    ]);
    expect(imgBtnClick).not.toHaveBeenCalled();
  });

  it("closes the file viewer cleanly so a following Deep Research turn opens and extracts its report", async () => {
    vi.useFakeTimers();

    const pdfUrl =
      "https://contribution.usercontent.google.com/download?c=dr-seed&filename=seed-brief.pdf";

    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout" data-panel-open="false">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div>
                <div>
                  ${fileChipHtml({ id: "chip-seed", badge: "PDF", label: "seed-brief.pdf" })}
                </div>
                <div data-testid="user-prompt-bubble">
                  <div data-testid="user-prompt-content"><p>Research this brief in depth.</p></div>
                </div>
              </div>
            </section>
            <section data-test-id="model-response">
              <div data-model-response-turn-id="plan-1">
                <div data-test-id="research-steps"><p>1. Survey prior art</p></div>
              </div>
            </section>
            <section data-test-id="model-response">
              <div data-model-response-turn-id="done-1">
                <p>Report ready.</p>
                <button data-test-id="canvas-artifact-card">Open Report</button>
              </div>
            </section>
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    const panelColumn = doc.querySelector('[data-testid="chat-split-panel-column"]') as HTMLElement;
    let fileViewerOpenWhenCardClicked = false;

    (doc.getElementById("chip-seed") as HTMLElement).addEventListener("click", () => {
      setTimeout(() => {
        mountViewer(panelColumn, { href: pdfUrl, titleBdi: "seed-brief.pdf" });
      }, 100);
    });

    (doc.querySelector('[data-test-id="canvas-artifact-card"]') as HTMLElement).addEventListener(
      "click",
      () => {
        fileViewerOpenWhenCardClicked = Boolean(
          doc.querySelector('[data-testid="immersive-sources-files-viewer"]'),
        );
        setTimeout(() => {
          panelColumn.innerHTML = `
            <div data-testid="side-panel-deep-research-content">
              <h1 data-testid="deep-research-report-title">Seed Brief Deep Dive</h1>
              <div data-inline-copy-host="true"><p>Synthesized findings from the brief.</p></div>
            </div>
          `;
        }, 150);
      },
    );

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(1000);
    const messages = await extraction;

    expect(fileViewerOpenWhenCardClicked).toBe(false);
    expect(messages).toHaveLength(3);
    expect(messages[0].files).toEqual([
      { url: pdfUrl, name: "seed-brief.pdf", type: "application/pdf" },
    ]);
    expect(messages[2].content).toContain("Report ready.");
    expect(messages[2].content).toContain(
      "---\n\n# Seed Brief Deep Dive\n\nSynthesized findings from the brief.",
    );
  });

  it("times out gracefully without throwing when clicking a chip never exposes a download link", async () => {
    vi.useFakeTimers();

    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div>
                <div>
                  ${fileChipHtml({ id: "chip-unsupported", badge: "DOC", label: "drive-doc" })}
                </div>
                <div data-testid="user-prompt-bubble">
                  <div data-testid="user-prompt-content"><p>Prompt text stays intact.</p></div>
                </div>
              </div>
            </section>
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(4500);
    const messages = await extraction;

    expect(messages).toHaveLength(1);
    expect(messages[0].content).toBe("Prompt text stays intact.");
    expect(messages[0].files).toEqual([]);
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "File attachment viewer did not expose a download link within timeout",
      ),
    );
  });

  it("waits for an already-open viewer to unmount asynchronously before clicking chip #1", async () => {
    vi.useFakeTimers();

    const firstUrl =
      "https://contribution.usercontent.google.com/download?c=preopen-1&filename=already-open.pdf";
    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div>
                <div>
                  ${fileChipHtml({ id: "chip-preopen", badge: "PDF", label: "already-open.pdf" })}
                </div>
                <div data-testid="user-prompt-bubble">
                  <div data-testid="user-prompt-content"><p>Sync while panel is already open.</p></div>
                </div>
              </div>
            </section>
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    const panelColumn = doc.querySelector('[data-testid="chat-split-panel-column"]') as HTMLElement;
    const mountWithAsyncClose = () => {
      panelColumn.innerHTML = viewerPanelHtml({
        href: firstUrl,
        titleBdi: "already-open.pdf",
      });
      const fullscreenBtn = panelColumn.querySelector(
        'button[data-testid="panel-fullscreen-toggle"]',
      );
      const closeBtn = fullscreenBtn?.nextElementSibling as HTMLElement | null;
      closeBtn?.addEventListener("click", () => {
        // Simulate React/Base UI exit transition unmounting the panel after 180ms.
        setTimeout(() => {
          panelColumn.innerHTML = "";
        }, 180);
      });
    };

    // Panel starts already open on chip #1 before Sync runs.
    mountWithAsyncClose();

    (doc.getElementById("chip-preopen") as HTMLElement).addEventListener("click", () => {
      setTimeout(() => {
        mountWithAsyncClose();
      }, 120);
    });

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(1000);
    const [user] = await extraction;

    expect(user.files).toEqual([
      { url: firstUrl, name: "already-open.pdf", type: "application/pdf" },
    ]);
    expect(doc.querySelector('[data-testid="immersive-sources-files-viewer"]')).toBeFalsy();
  });

  it("keeps polling past non-https placeholder hrefs (e.g. href='#') until the https download URL appears", async () => {
    vi.useFakeTimers();

    const realUrl =
      "https://contribution.usercontent.google.com/download?c=delayed-1&filename=delayed.pdf";
    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div>
                <div>
                  ${fileChipHtml({ id: "chip-placeholder", badge: "PDF", label: "delayed.pdf" })}
                </div>
                <div data-testid="user-prompt-bubble">
                  <div data-testid="user-prompt-content"><p>Wait for real link.</p></div>
                </div>
              </div>
            </section>
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    const panelColumn = doc.querySelector('[data-testid="chat-split-panel-column"]') as HTMLElement;
    (doc.getElementById("chip-placeholder") as HTMLElement).addEventListener("click", () => {
      // Mount immediately with placeholder href="#", then populate data:/javascript: briefly, then real https URL.
      mountViewer(panelColumn, { href: "#", titleBdi: "delayed.pdf" });
      setTimeout(() => {
        const link = panelColumn.querySelector('a[data-testid="sources-viewer-open-external"]');
        link?.setAttribute("href", "data:application/pdf;base64,JVBERi0xLjQ=");
      }, 150);
      setTimeout(() => {
        const link = panelColumn.querySelector('a[data-testid="sources-viewer-open-external"]');
        link?.setAttribute("href", realUrl);
      }, 350);
    });

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(800);
    const [user] = await extraction;

    expect(user.files).toEqual([{ url: realUrl, name: "delayed.pdf", type: "application/pdf" }]);
  });
});
