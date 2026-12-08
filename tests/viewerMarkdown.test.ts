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

  it("keeps the bare formatting tags models write", () => {
    const html = markdownToHtml("| a |\n| - |\n| one<br>H<sub>2</sub>O <kbd>q</kbd> |");

    expect(html).toContain("one<br>H<sub>2</sub>O <kbd>q</kbd>");
  });

  it("still links a bracketed URL", () => {
    expect(markdownToHtml("<https://example.com/>")).toContain('<a href="https://example.com/">');
  });
});
