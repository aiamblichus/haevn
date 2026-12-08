import { describe, expect, it } from "vitest";
import { markdownToHtml } from "../src/viewer/markdown";
import { highlightTerms } from "../src/viewer/messageHtml";

/** The TeX of every equation in the HTML, as KaTeX records it. */
const equations = (html: string) =>
  [...html.matchAll(/<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>/g)].map(
    (m) => m[1],
  );

describe("equations in a message (HVN-200)", () => {
  it("typesets a $$ equation whose underscores Markdown would read as italics", () => {
    const tex =
      "\\mathbf{a} = \\bar{\\mathbf{h}}_{\\text{neutral}} + \\alpha(\\bar{\\mathbf{h}}_{\\text{happy}})";
    const html = markdownToHtml(`So they introduce:\n\n$$${tex}$$\n\nThey staple it.`);

    expect(equations(html)).toEqual([tex]);
    expect(html).toContain("katex-display");
    expect(html).not.toContain("<em>");
  });

  it("reads each pair of delimiters", () => {
    expect(equations(markdownToHtml("Let $x_1$ and \\(y_2\\) and $$z_3$$ be."))).toEqual([
      "x_1",
      "y_2",
      "z_3",
    ]);
    expect(equations(markdownToHtml("\\[\na + b\n\\]"))).toEqual(["\na + b\n"]);
  });

  it("keeps a display equation over several lines whole, right after a line of text", () => {
    const html = markdownToHtml("Thus:\n$$\na\n= b\n- c\n$$\nDone.");

    expect(equations(html)).toEqual(["\na\n= b\n- c\n"]);
    expect(html).not.toMatch(/<h[12]|<ul/);
  });

  it("does not let emphasis pair with a mark inside an equation", () => {
    const html = markdownToHtml("*note $a * b$ here");

    expect(equations(html)).toEqual(["a * b"]);
    expect(html).not.toContain("<em>");
  });

  it.each([
    "It costs $5 and $10.",
    "Between $5/$10 a month, or US$7$.",
    "Set $HOME and $PATH, then echo $A:$B.",
    "A price of \\$x$ stays.",
    "Run `echo $x$` first.",
    "```\n$$a$$\n```",
    "From $$ (moderate) to $$$$ (dear).",
    "Use $$HOME and $$PATH.",
    "PATH=${HOME}/bin:${PATH}",
    "Name it $(date)/$(whoami).",
    "Call $.get/$.post.",
    "It is $5, see `price$` below.",
    "\\[Your Name\\]\n\\[Your Title\\]",
    "Regards,\n\\[END OF REPORT\\]",
  ])("leaves %j as text", (text) => {
    expect(markdownToHtml(text)).not.toContain("katex");
  });

  it("does not show the backslash of an escaped dollar", () => {
    expect(markdownToHtml("cost \\$5")).toContain("cost $5");
  });

  it("shows TeX that does not parse as it was written", () => {
    const html = markdownToHtml("Bad: $\\frac{1}{$ here");

    expect(html).not.toContain("katex");
    expect(html).toContain("$\\frac{1}{$");
  });

  it("does not make a link or a script out of TeX", () => {
    const html = markdownToHtml("$\\href{javascript:alert(1)}{x}$");

    expect(html).not.toContain("<a ");
    expect(html).not.toContain('href="javascript');
  });

  it("keeps markup out of an image's alt text", () => {
    expect(markdownToHtml("![the $x$ axis](a.png)")).toContain('alt="the $x$ axis"');
  });

  it("highlights the text around an equation and leaves the equation whole", () => {
    const html = markdownToHtml("x marks $x + 1$", (h) => highlightTerms(h, "x 1"));

    expect(html).toContain('<span class="highlight">x</span> marks');
    expect(equations(html)).toEqual(["x + 1"]);
  });
});

describe("equations at the edges (HVN-200)", () => {
  it("does not let emphasis pair with a mark inside \\(…\\)", () => {
    const html = markdownToHtml("*the value \\(V^*\\) is optimal*");

    expect(equations(html)).toEqual(["V^*"]);
    expect(html).toMatch(/^<p><em>the value [\s\S]* is optimal<\/em><\/p>/);
  });

  it.each(["$95%$", "$a % b$", "$\\href{https://a.test/}{label}$", "$\\url{https://a.test/}$"])(
    "shows %j as written rather than a part of it",
    (text) => {
      const html = markdownToHtml(text);

      expect(html).not.toContain("katex");
      expect(html).toContain(text);
    },
  );

  it("highlights a search term in TeX it could not typeset", () => {
    const html = markdownToHtml("$95% sure$", (h) => highlightTerms(h, "sure"));

    expect(html).toContain('<span class="highlight">sure</span>');
  });

  it("reads a long run of escaped brackets in reasonable time", () => {
    const log = Array.from({ length: 8000 }, (_, i) => `\\[INFO\\] line ${i}`).join("\n");
    const started = performance.now();

    expect(markdownToHtml(log)).not.toContain("katex");
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe("tags in a message (HVN-199)", () => {
  it("shows them as written, and keeps the Markdown around them", () => {
    const html = markdownToHtml("[[<START> protocol]]\n\n<rules>\n- **one**\n</rules>");

    expect(html).toContain("[[&lt;START&gt; protocol]]");
    expect(html).toContain("&lt;rules&gt;");
    expect(html).toContain("<li><strong>one</strong>");
    expect(html).toContain("&lt;/rules&gt;");
  });

  it("makes no element out of hostile markup", () => {
    const html = markdownToHtml(
      '<img src=x onerror=alert(1)>\n\n<script>alert(1)</script> <sub onclick="go()">a</sub>\n\n<!-- c -->',
    );

    expect(html).not.toMatch(/<(img|script|!--|sub)/);
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it.each([
    '![`"><div style=position:fixed>`](x.png)',
    '![say "><a href=https://a.test/>x</a>](x.png)',
    '![$x$ "><svg>](x.png)',
  ])("lets no element out of an image's alt text: %j", (text) => {
    const html = markdownToHtml(text);

    expect(html.match(/<[a-z]+/g)).toEqual(["<p", "<img"]);
    expect(html).toMatch(/<img src="x\.png" alt="[^"<>]*">/);
  });

  it("keeps the bare formatting tags models write", () => {
    const html = markdownToHtml("| a |\n| - |\n| one<br>H<sub>2</sub>O <kbd>q</kbd> |");

    expect(html).toContain("one<br>H<sub>2</sub>O <kbd>q</kbd>");
  });

  it("still links a bracketed URL", () => {
    expect(markdownToHtml("<https://example.com/>")).toContain('<a href="https://example.com/">');
  });
});
