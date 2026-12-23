import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  extractGeminiConversationData,
  extractGeminiMessages,
} from "../src/providers/gemini/extractor";
import { log } from "../src/utils/logger";
import { markdownToHtml } from "../src/viewer/markdown";

// HVN-204: Gemini migrated from Angular custom elements (<user-query>, <model-response>) to a
// React/StyleX island DOM using standard HTML elements (<section>, <div>, <a>) with mixed
// `data-test-id` (hyphenated) and `data-testid` (unhyphenated) attributes and
// `content-visibility: auto` on off-screen turns. All fixtures below are synthetic.

function domOf(html: string, url = "https://gemini.google.com/u/1/app/0123456789abcdef"): Document {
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

beforeEach(() => {
  vi.spyOn(log, "info").mockImplementation(() => {});
  vi.spyOn(log, "warn").mockImplementation(() => {});
  vi.spyOn(log, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Gemini island DOM extraction (HVN-204)", () => {
  it("extracts full multi-turn conversations from section[data-test-id] elements without legacy tags", async () => {
    const doc = domOf(`
      <html>
        <head><title>Synthetic Island Chat - Google Gemini</title></head>
        <body>
          <main class="chat-app">
            <div data-chat-scrollport="true">
              <section data-test-id="user-query">
                <div data-testid="user-prompt-bubble">
                  <button data-testid="user-prompt-collapse-toggle" aria-expanded="false">Expand</button>
                  <div data-testid="user-prompt-content">
                    <p>First line of prompt</p>
                    <p>Second line kept in DOM while collapsed</p>
                  </div>
                </div>
              </section>
              <section data-test-id="model-response">
                <div data-model-response-turn-id="turn-1">
                  <p>First answer.</p>
                </div>
                <div data-testid="chat-response-action-bar">
                  <button>Copy</button>
                  <button>Good response</button>
                </div>
              </section>
              <section data-test-id="user-query">
                <div data-testid="user-prompt-bubble">
                  <div data-testid="user-prompt-content"><p>Follow-up question</p></div>
                </div>
              </section>
              <section data-test-id="model-response">
                <div data-model-response-turn-id="turn-2">
                  <p>Second answer.</p>
                </div>
                <div data-testid="chat-response-action-bar">
                  <button>Share</button>
                </div>
              </section>
            </div>
          </main>
        </body>
      </html>
    `);

    const data = await withPage(doc, () => extractGeminiConversationData());

    expect(data.conversationId).toBe("0123456789abcdef");
    expect(data.title).toBe("Synthetic Island Chat");
    expect(data.messageCount).toBe(4);
    expect(
      data.messages.map((m) => ({ role: m.role, index: m.index, content: m.content })),
    ).toEqual([
      {
        role: "user",
        index: 1,
        content: "First line of prompt\n\nSecond line kept in DOM while collapsed",
      },
      { role: "assistant", index: 1, content: "First answer." },
      { role: "user", index: 2, content: "Follow-up question" },
      { role: "assistant", index: 2, content: "Second answer." },
    ]);
  });

  it("strips [data-hide-from-message-actions] chrome and [data-testid='chat-response-action-bar']", async () => {
    const doc = domOf(`
      <body>
        <section data-test-id="model-response">
          <div data-model-response-turn-id="turn-chrome">
            <p>A verified statement.<button data-hide-from-message-actions="true">1</button></p>
            <ol>
              <li><span data-hide-from-message-actions="true">1.</span><p>Step one</p></li>
              <li><span data-hide-from-message-actions="true">2.</span><p>Step two</p></li>
            </ol>
            <ul>
              <li><span data-hide-from-message-actions="true"><svg><circle r="2"></circle></svg>•</span><p>Bullet A</p></li>
              <li><span data-hide-from-message-actions="true">•</span><p>Bullet B</p></li>
            </ul>
            <div data-testid="chat-response-action-bar">
              <button>Copy response</button>
              <button>Regenerate</button>
            </div>
          </div>
        </section>
      </body>
    `);

    const [assistant] = await withPage(doc, () => extractGeminiMessages());

    expect(assistant.role).toBe("assistant");
    expect(assistant.content).toContain("A verified statement.");
    expect(assistant.content).not.toContain("A verified statement.1");
    expect(assistant.content).not.toContain("1.Step one");
    expect(assistant.content).not.toContain("2.Step two");
    expect(assistant.content).not.toContain("•");
    expect(assistant.content).not.toContain("Copy response");
    expect(assistant.content).not.toContain("Regenerate");
    expect(assistant.content).toMatch(/1\.\s+Step one/);
    expect(assistant.content).toMatch(/2\.\s+Step two/);
    expect(assistant.content).toMatch(/\*\s+Bullet A/);
    expect(assistant.content).toMatch(/\*\s+Bullet B/);
  });

  it("converts div[data-testid='code-block'] to fenced Markdown without leaking header chrome", async () => {
    const doc = domOf(`
      <body>
        <section data-test-id="model-response">
          <div data-model-response-turn-id="turn-code">
            <p>Intro text.</p>
            <div data-testid="code-block">
              <div data-suppress-highlight-to-ask="true">
                <span>typescript</span>
                <div>
                  <button aria-label="Copy code"><span>Copy</span></button>
                  <button aria-label="Download code"><span>Download</span></button>
                </div>
              </div>
              <pre><code data-testid="code-content"><span class="tok">const</span> value = 42;\nconsole.log(value);\n</code></pre>
            </div>
            <div data-testid="code-block">
              <div data-suppress-highlight-to-ask="true" data-hide-from-message-actions="true">
                <span>markdown</span>
                <button data-hide-from-message-actions="true"><span>Copy</span></button>
              </div>
              <pre><code data-testid="code-content">\`\`\`bash\necho hi\n\`\`\`\n</code></pre>
            </div>
            <div data-testid="code-block">
              <div data-suppress-highlight-to-ask="true">
                <span>Code snippet</span>
                <button><span>Copy</span></button>
              </div>
              <pre><code data-testid="code-content" class="language-python">print("ok")</code></pre>
            </div>
            <p>Outro text.</p>
          </div>
        </section>
      </body>
    `);

    const [assistant] = await withPage(doc, () => extractGeminiMessages());

    expect(assistant.content).toBe(
      [
        "Intro text.",
        "",
        "```typescript",
        "const value = 42;",
        "console.log(value);",
        "```",
        "",
        "````markdown",
        "```bash",
        "echo hi",
        "```",
        "````",
        "",
        "```python",
        'print("ok")',
        "```",
        "",
        "Outro text.",
      ].join("\n"),
    );
    expect(assistant.content).not.toContain("Copy");
    expect(assistant.content).not.toContain("Download");
    expect(assistant.content).not.toContain("Code snippet");
  });

  it("preserves legacy Turndown behaviour for plain <pre><code> outside code-block", async () => {
    const doc = domOf(`
      <body>
        <model-response>
          <message-content class="model-response-text">
            <div class="markdown">
              <p>Legacy:</p>
              <pre><code>plain_call()</code></pre>
            </div>
          </message-content>
        </model-response>
      </body>
    `);

    const [assistant] = await withPage(doc, () => extractGeminiMessages());

    expect(assistant.content).toBe("Legacy:\n\n    plain_call()");
  });

  it("reads off-screen turns with content-visibility: auto where innerText returns empty string", async () => {
    const doc = domOf(`
      <body>
        <section data-test-id="user-query" data-turn-content-visibility="auto">
          <div data-testid="user-prompt-bubble">
            <div data-testid="user-prompt-content"><p>Off-screen prompt</p></div>
          </div>
        </section>
        <section data-test-id="model-response" data-turn-content-visibility="auto">
          <div data-model-response-turn-id="turn-offscreen">
            <p>Off-screen island response.</p>
          </div>
        </section>
        <model-response>
          <message-content><p>Short</p></message-content>
          <message-content><p>Much longer fallback response hidden off-screen.</p></message-content>
        </model-response>
      </body>
    `);

    // Simulate Chromium's `content-visibility: auto` on off-screen subtrees: `innerText` returns ""
    // while `textContent` and DOM cloning still see the full DOM.
    for (const el of Array.from(doc.querySelectorAll("*"))) {
      Object.defineProperty(el, "innerText", { get: () => "", configurable: true });
    }

    const messages = await withPage(doc, () => extractGeminiMessages());

    expect(messages.map((m) => ({ role: m.role, content: m.content }))).toEqual([
      { role: "user", content: "Off-screen prompt" },
      { role: "assistant", content: "Off-screen island response." },
      { role: "assistant", content: "Much longer fallback response hidden off-screen." },
    ]);
  });

  it("strips [data-testid='image-media-container'] and its edit button from assistant markdown while keeping the image file (HVN-206)", async () => {
    const generatedUrl = "https://lh3.google.com/gg/IslandSyntheticImg=s1152-rw";
    const doc = domOf(`
      <body>
        <section data-test-id="model-response">
          <div data-model-response-turn-id="turn-island-image">
            <p>Generated illustration:</p>
            <div data-testid="image-media-container">
              <img src="${generatedUrl}" alt="Synthetic illustration">
              <button data-test-id="edit-image-button">Edit</button>
            </div>
          </div>
        </section>
      </body>
    `);

    const [assistant] = await withPage(doc, () => extractGeminiMessages());

    expect(assistant.content).toBe("Generated illustration:");
    expect(assistant.files).toEqual([
      { url: generatedUrl, name: "Synthetic illustration", type: "image" },
    ]);
  });

  it("converts span.math-inline[data-math] and div.math-block[data-math] to TeX delimiters without MathML duplication and renders in the viewer (HVN-208)", async () => {
    const doc = domOf(`
      <body>
        <section data-test-id="model-response">
          <div data-model-response-turn-id="turn-math">
            <p>
              Formula
              (<span class="math-inline" data-math="f(x) = 2\\alpha \\sin(\\omega x)"><span class="katex"><span class="katex-mathml"><math><semantics><mrow>f(x)=2αsin(ωx)</mrow><annotation encoding="application/x-tex">f(x) = 2\\alpha \\sin(\\omega x)</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">visual</span></span></span>)
              for
              <span class="math-inline" data-math="\\mu_0 &gt; 0"><span class="katex"><span class="katex-mathml"><math><semantics><mrow>μ0&gt;0</mrow><annotation encoding="application/x-tex">\\mu_0 &gt; 0</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">visual</span></span></span>.
            </p>
            <div class="math-block" data-math="\\int_0^1 h_k(t)\\,dt = c_k\n\n+ d_k">
              <span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics><mrow>∫h(t)dt</mrow><annotation encoding="application/x-tex">\\int_0^1 h_k(t)\\,dt = c_k + d_k</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">visual</span></span></span>
            </div>
            <p>
              Fallback from annotation:
              <span class="math-inline"><span class="katex"><span class="katex-mathml"><math><semantics><mrow>g(t)</mrow><annotation encoding="application/x-tex">g(t)</annotation></semantics></math></span></span></span>
              and tricky inline
              <span class="math-inline" data-math="a + \`b\`"><span>ignored</span></span>.
            </p>
          </div>
        </section>
      </body>
    `);

    const [assistant] = await withPage(doc, () => extractGeminiMessages());

    expect(assistant.content).toContain("($f(x) = 2\\alpha \\sin(\\omega x)$)");
    expect(assistant.content).toContain("$\\mu_0 > 0$.");
    expect(assistant.content).toContain("$$\n\\int_0^1 h_k(t)\\,dt = c_k\n+ d_k\n$$");
    expect(assistant.content).toContain("$g(t)$");
    expect(assistant.content).toContain("\\(a + `b`\\)");
    // Must not contain duplicated MathML Unicode text alongside TeX.
    expect(assistant.content).not.toContain("f(x)=2αsin(ωx)");
    expect(assistant.content).not.toContain("μ0>0");
    expect(assistant.content).not.toContain("∫h(t)dt");

    // Round-trip through the viewer's KaTeX markdown renderer.
    const rendered = markdownToHtml(assistant.content);
    expect(rendered).toContain('class="katex"');
    expect(rendered).toContain('class="katex-display"');
    expect(rendered).not.toContain("$f(x)");
    expect(rendered).not.toContain("$$");
  });
});
