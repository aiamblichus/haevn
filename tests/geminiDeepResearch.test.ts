import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractGeminiMessages } from "../src/providers/gemini/extractor";
import { log } from "../src/utils/logger";

// HVN-205: Gemini Deep Research on the React/StyleX island UI uses [data-test-id="research-steps"]
// for the plan turn and mounts the side panel only after clicking
// button[data-test-id="canvas-artifact-card"] in the completion turn. Legacy
// <deep-research-immersive-panel> + .research-steps continues to work alongside it.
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

function islandPlanTurn(turnId: string, steps: string[]): string {
  const items = steps.map((step) => `<li><p>${step}</p></li>`).join("");
  return `
    <section data-test-id="model-response">
      <div data-model-response-turn-id="${turnId}">
        <section data-test-id="deep-research-confirmation">
          <div data-test-id="research-steps">
            <p>Research plan:</p>
            <ol>${items}</ol>
            <button data-test-id="toggle-description-expansion-button">Show more</button>
          </div>
          <div data-test-id="action-button-wrapper">
            <button>Edit plan</button>
            <button>Start research</button>
          </div>
        </section>
      </div>
    </section>
  `;
}

function islandCompletionTurn(turnId: string, summary: string, cardLabel = "Open report"): string {
  return `
    <section data-test-id="model-response">
      <div data-model-response-turn-id="${turnId}">
        <p>${summary}</p>
        <button data-test-id="canvas-artifact-card">${cardLabel}</button>
      </div>
    </section>
  `;
}

function islandReportPanelHtml(opts: {
  title?: string;
  bodyHtml: string;
  thoughtsHtml?: string;
  sourcesHtml?: string;
}): string {
  const titleEl = opts.title
    ? `<h1 data-testid="deep-research-report-title">${opts.title}</h1>`
    : "";
  const thoughtsEl = opts.thoughtsHtml
    ? `<div data-testid="thought-accordion"><div data-inline-copy-host="true">${opts.thoughtsHtml}</div></div>`
    : "";
  const sourcesEl = opts.sourcesHtml
    ? `<div id="research-im_synthetic123-sources"><div data-inline-copy-host="true">${opts.sourcesHtml}</div></div>`
    : "";
  return `
    <div data-testid="side-panel-deep-research-content">
      ${titleEl}
      ${thoughtsEl}
      <div data-inline-copy-host="true">${opts.bodyHtml}</div>
      ${sourcesEl}
    </div>
  `;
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

describe("Gemini Deep Research extraction (HVN-205)", () => {
  it("preserves legacy <deep-research-immersive-panel> and .research-steps extraction", async () => {
    const doc = domOf(`
      <body>
        <user-query>
          <div class="query-content"><p>Research solar storage trends.</p></div>
        </user-query>
        <model-response>
          <message-content class="model-response-text">
            <div class="markdown">
              <div class="research-steps">
                <p>1. Survey battery chemistries</p>
                <p>2. Compare grid deployment costs</p>
              </div>
            </div>
          </message-content>
        </model-response>
        <model-response>
          <message-content class="model-response-text">
            <div class="markdown"><p>Research complete.</p></div>
          </message-content>
        </model-response>
        <user-query>
          <div class="query-content"><p>Thanks!</p></div>
        </user-query>
        <model-response>
          <message-content class="model-response-text">
            <div class="markdown"><p>You are welcome.</p></div>
          </message-content>
        </model-response>
        <deep-research-immersive-panel>
          <structured-content-container>
            <message-content>
              <div class="markdown">
                <h2>Solar Storage Report</h2>
                <p>Iron-air and LFP lead utility deployments.</p>
                <button>Export to Docs</button>
                <mat-icon>open_in_new</mat-icon>
                <canvas-create-button-container><span>Create</span></canvas-create-button-container>
              </div>
            </message-content>
          </structured-content-container>
        </deep-research-immersive-panel>
      </body>
    `);

    const messages = await withPage(doc, () => extractGeminiMessages());

    expect(messages).toHaveLength(5);
    expect(messages[1].content).toContain("Survey battery chemistries");
    expect(messages[1].content).not.toContain("Solar Storage Report");
    expect(messages[2].content).toContain("Research complete.\n\n---\n\n");
    expect(messages[2].content).toContain("Solar Storage Report");
    expect(messages[2].content).toContain("Iron-air and LFP lead utility deployments.");
    expect(messages[2].content).not.toContain("Export to Docs");
    expect(messages[2].content).not.toContain("open_in_new");
    expect(messages[2].content).not.toContain("Create");
    // Follow-up assistant turn does not re-attach the report
    expect(messages[4].content).toBe("You are welcome.");
  });

  it("extracts island Deep Research when the side panel is already open and ignores thoughts/sources copy hosts", async () => {
    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout" data-panel-open="true">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div data-testid="user-prompt-content"><p>Research oceanic thermoclines.</p></div>
            </section>
            ${islandPlanTurn("plan-1", ["Inspect seasonal layers", "Review buoy telemetry"])}
            ${islandCompletionTurn("done-1", "Here is the completed report.")}
          </div>
          <div data-testid="chat-split-panel-column">
            ${islandReportPanelHtml({
              title: "Oceanic Thermoclines Overview",
              thoughtsHtml:
                "<p>Internal thought step that must not be extracted as report body.</p>",
              sourcesHtml: "<p>Source card list that must not be extracted as report body.</p>",
              bodyHtml: "<p>Seasonal mixing controls thermocline depth.</p>",
            })}
          </div>
        </div>
      </body>
    `);

    const card = doc.querySelector('[data-test-id="canvas-artifact-card"]') as HTMLElement;
    const clickSpy = vi.spyOn(card, "click");

    const messages = await withPage(doc, () => extractGeminiMessages());

    expect(clickSpy).not.toHaveBeenCalled();
    expect(messages).toHaveLength(3);
    expect(messages[1].content).toContain("Inspect seasonal layers");
    expect(messages[1].content).not.toContain("Edit plan");
    expect(messages[1].content).not.toContain("Start research");
    expect(messages[1].content).not.toContain("Show more");
    expect(messages[2].content).toContain(
      "---\n\n# Oceanic Thermoclines Overview\n\nSeasonal mixing controls thermocline depth.",
    );
    expect(messages[2].content).not.toContain("Internal thought step");
    expect(messages[2].content).not.toContain("Source card list");
  });

  it("does not duplicate the report title when the body already begins with the same heading", async () => {
    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout" data-panel-open="true">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div data-testid="user-prompt-content"><p>Research heading dedup.</p></div>
            </section>
            ${islandPlanTurn("plan-dup", ["Check headings"])}
            ${islandCompletionTurn("done-dup", "Done.")}
          </div>
          <div data-testid="chat-split-panel-column">
            ${islandReportPanelHtml({
              title: "Heading Dedup Report",
              bodyHtml: "<h1>Heading Dedup Report</h1><p>Body paragraph.</p>",
            })}
          </div>
        </div>
      </body>
    `);

    const messages = await withPage(doc, () => extractGeminiMessages());

    const occurrences = messages[2].content.match(/Heading Dedup Report/g) ?? [];
    expect(occurrences).toHaveLength(1);
    expect(messages[2].content).toContain("Body paragraph.");
  });

  it("auto-clicks canvas-artifact-card when panel starts closed and waits for async mount", async () => {
    vi.useFakeTimers();

    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout" data-panel-open="false">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div data-testid="user-prompt-content"><p>Research ceramic glazes.</p></div>
            </section>
            ${islandPlanTurn("plan-closed", ["Catalog oxides", "Compare firing cones"])}
            ${islandCompletionTurn("done-closed", "The report is ready.")}
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    const splitLayout = doc.querySelector('[data-testid="chat-split-layout"]') as HTMLElement;
    const panelColumn = doc.querySelector('[data-testid="chat-split-panel-column"]') as HTMLElement;
    const card = doc.querySelector('[data-test-id="canvas-artifact-card"]') as HTMLElement;
    let clicked = 0;

    card.addEventListener("click", () => {
      clicked++;
      // Simulate React mounting the report panel asynchronously after 250ms.
      setTimeout(() => {
        splitLayout.setAttribute("data-panel-open", "true");
        panelColumn.innerHTML = islandReportPanelHtml({
          title: "Ceramic Glaze Chemistry",
          bodyHtml: "<p>Silica and alumina govern melt viscosity.</p>",
        });
      }, 250);
    });

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(500);
    const messages = await extraction;

    expect(clicked).toBe(1);
    expect(messages).toHaveLength(3);
    expect(messages[2].content).toContain("The report is ready.");
    expect(messages[2].content).toContain(
      "---\n\n# Ceramic Glaze Chemistry\n\nSilica and alumina govern melt viscosity.",
    );
  });

  it("strips plan button chrome and report [data-hide-from-message-actions] while preserving fenced code blocks", async () => {
    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout" data-panel-open="true">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div data-testid="user-prompt-content"><p>Research parser combinators.</p></div>
            </section>
            ${islandPlanTurn("plan-chrome", ["Compare combinator libraries", "Benchmark throughput"])}
            ${islandCompletionTurn("done-chrome", "Completed analysis.")}
          </div>
          <div data-testid="chat-split-panel-column">
            ${islandReportPanelHtml({
              title: "Parser Combinators",
              bodyHtml: `
                <p>Combinators compose small parsers.<button data-hide-from-message-actions="true">1</button></p>
                <ol>
                  <li><span data-hide-from-message-actions="true">1.</span><p>Backtracking cost</p></li>
                  <li><span data-hide-from-message-actions="true">2.</span><p>Error recovery</p></li>
                </ol>
                <ul>
                  <li><span data-hide-from-message-actions="true">•</span><p>Streaming support</p></li>
                </ul>
                <table>
                  <thead>
                    <tr>
                      <th>Library<span data-hide-from-message-actions="true">|</span></th>
                      <th>Language</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>nom<span data-hide-from-message-actions="true">|</span></td>
                      <td>Rust</td>
                    </tr>
                  </tbody>
                </table>
                <div data-testid="code-block">
                  <div data-suppress-highlight-to-ask="true" data-hide-from-message-actions="true">
                    <span>rust</span>
                    <button data-hide-from-message-actions="true"><span>Copy</span></button>
                  </div>
                  <pre><code data-testid="code-content">fn parse(input: &amp;str) -&gt; &amp;str { input }\n</code></pre>
                </div>
                <span aria-hidden="true">Hidden icon text</span>
                <span class="cdk-visually-hidden">Screen reader only</span>
                <div role="button">Export</div>
                <canvas-create-button-container><span>Create</span></canvas-create-button-container>
              `,
            })}
          </div>
        </div>
      </body>
    `);

    const messages = await withPage(doc, () => extractGeminiMessages());

    const plan = messages[1].content;
    expect(plan).toContain("Compare combinator libraries");
    expect(plan).not.toContain("Edit plan");
    expect(plan).not.toContain("Start research");
    expect(plan).not.toContain("Show more");

    const completion = messages[2].content;
    expect(completion).toContain("# Parser Combinators");
    expect(completion).toContain("Combinators compose small parsers.");
    expect(completion).not.toContain("Combinators compose small parsers.1");
    expect(completion).not.toContain("1.Backtracking cost");
    expect(completion).not.toContain("•");
    expect(completion).toMatch(/1\.\s+Backtracking cost/);
    expect(completion).toMatch(/2\.\s+Error recovery/);
    expect(completion).toMatch(/\*\s+Streaming support/);
    expect(completion).toContain("| Library | Language |");
    expect(completion).toContain("| nom | Rust |");
    expect(completion).not.toContain("Library|");
    expect(completion).not.toContain("nom|");
    expect(completion).toContain("```rust\nfn parse(input: &str) -> &str { input }\n```");
    expect(completion).not.toContain("Copy");
    expect(completion).not.toContain("Hidden icon text");
    expect(completion).not.toContain("Screen reader only");
    expect(completion).not.toContain("Export");
    expect(completion).not.toContain("Create");
  });

  it("handles multiple Deep Research reports in one chat without re-attaching stale report content", async () => {
    vi.useFakeTimers();

    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout" data-panel-open="false">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div data-testid="user-prompt-content"><p>First research topic.</p></div>
            </section>
            ${islandPlanTurn("plan-a", ["Plan A"])}
            ${islandCompletionTurn("done-a", "Summary A.", "Open Report A")}
            <section data-test-id="user-query">
              <div data-testid="user-prompt-content"><p>Second research topic.</p></div>
            </section>
            ${islandPlanTurn("plan-b", ["Plan B"])}
            ${islandCompletionTurn("done-b", "Summary B.", "Open Report B")}
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    const panelColumn = doc.querySelector('[data-testid="chat-split-panel-column"]') as HTMLElement;
    const cards = Array.from(
      doc.querySelectorAll('[data-test-id="canvas-artifact-card"]'),
    ) as HTMLElement[];

    cards[0].addEventListener("click", () => {
      setTimeout(() => {
        panelColumn.innerHTML = islandReportPanelHtml({
          title: "Report Alpha",
          bodyHtml: "<p>Findings for Alpha.</p>",
        });
      }, 100);
    });

    cards[1].addEventListener("click", () => {
      setTimeout(() => {
        panelColumn.innerHTML = islandReportPanelHtml({
          title: "Report Beta",
          bodyHtml: "<p>Findings for Beta.</p>",
        });
      }, 150);
    });

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(1000);
    const messages = await extraction;

    expect(messages).toHaveLength(6);
    expect(messages[2].content).toContain("# Report Alpha\n\nFindings for Alpha.");
    expect(messages[2].content).not.toContain("Report Beta");
    expect(messages[5].content).toContain("# Report Beta\n\nFindings for Beta.");
    expect(messages[5].content).not.toContain("Report Alpha");
  });

  it("falls back cleanly without throwing when clicking canvas-artifact-card never mounts a panel", async () => {
    vi.useFakeTimers();

    const doc = domOf(`
      <body>
        <div data-testid="chat-split-layout" data-panel-open="false">
          <div data-chat-scrollport="true">
            <section data-test-id="user-query">
              <div data-testid="user-prompt-content"><p>Research stalled topic.</p></div>
            </section>
            ${islandPlanTurn("plan-timeout", ["Step 1"])}
            ${islandCompletionTurn("done-timeout", "Completion text preserved.")}
          </div>
          <div data-testid="chat-split-panel-column"></div>
        </div>
      </body>
    `);

    const extraction = withPage(doc, () => extractGeminiMessages());
    await vi.advanceTimersByTimeAsync(4500);
    const messages = await extraction;

    expect(messages).toHaveLength(3);
    expect(messages[2].content).toContain("Completion text preserved.");
    expect(messages[2].content).not.toContain("---");
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining("Deep research report panel did not mount within timeout"),
    );
  });
});
