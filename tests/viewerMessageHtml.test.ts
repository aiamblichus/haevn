import { describe, expect, it } from "vitest";
import { FOLD_LINES, highlightTerms, wrapCodeBlocks } from "../src/viewer/messageHtml";

describe("highlightTerms (HVN-59)", () => {
  it("marks no word of a model: or a tag: part, which is not looked for in the text (HVN-164)", () => {
    expect(highlightTerms("<p>a model of the tag poetry</p>", "model:gpt-4o tag:poetry")).toBe(
      "<p>a model of the tag poetry</p>",
    );
    expect(highlightTerms("<p>a model of the tag poetry</p>", "model:gpt-4o tag")).toBe(
      '<p>a model of the <span class="highlight">tag</span> poetry</p>',
    );
  });

  it("leaves a link intact when the query matches its URL text", () => {
    expect(highlightTerms('<a href="https://a.test/x">https://a.test/x</a>', "https")).toBe(
      '<a href="https://a.test/x"><span class="highlight">https</span>://a.test/x</a>',
    );
  });

  it("does not match a tag or attribute name", () => {
    expect(highlightTerms('<a href="/a" class="x">href</a>', "href")).toBe(
      '<a href="/a" class="x"><span class="highlight">href</span></a>',
    );
    expect(highlightTerms('<span class="highlight">x</span>', "span")).toBe(
      '<span class="highlight">x</span>',
    );
  });

  it("does not match inside an entity", () => {
    expect(highlightTerms("Tom &amp; Jerry &lt;3", "amp lt")).toBe("Tom &amp; Jerry &lt;3");
    expect(highlightTerms("Tom &amp; Jerry", "tom amp")).toBe(
      '<span class="highlight">Tom</span> &amp; Jerry',
    );
  });

  it("matches a quoted phrase, ignoring case, and drops the operators", () => {
    expect(highlightTerms("say Pineapple juice", '"pineapple juice"')).toBe(
      'say <span class="highlight">Pineapple juice</span>',
    );
    expect(highlightTerms("pine apple", "+pine -mango")).toBe(
      '<span class="highlight">pine</span> apple',
    );
  });

  it("folds as the index does: the accents of Latin letters do not matter, in either direction", () => {
    expect(highlightTerms("a Café in Paris", "cafe")).toBe(
      'a <span class="highlight">Café</span> in Paris',
    );
    expect(highlightTerms("a cafe in Paris", "CAFÉ")).toBe(
      'a <span class="highlight">cafe</span> in Paris',
    );
    expect(highlightTerms("a cafe\u0301 in Paris", "cafe")).toBe(
      'a <span class="highlight">cafe\u0301</span> in Paris',
    );
  });

  it("marks İstanbul for istanbul, over the whole of the letter", () => {
    expect(highlightTerms("<p>İstanbul and Izmir</p>", "istanbul")).toBe(
      '<p><span class="highlight">İstanbul</span> and Izmir</p>',
    );
    expect(highlightTerms("x İİİ y", "iii")).toBe('x <span class="highlight">İİİ</span> y');
  });

  it("keeps й and ё apart from и and е, and finds Cyrillic and CJK", () => {
    expect(highlightTerms("ёж и ежи", "еж")).toBe('ёж и <span class="highlight">еж</span>и');
    expect(highlightTerms("日本語のテキスト", "日本語")).toBe(
      '<span class="highlight">日本語</span>のテキスト',
    );
  });

  it("takes the fuzzy and boost suffixes off a word, as the search does", () => {
    expect(highlightTerms("kubernetes api", "kubernetes~2 api^5")).toBe(
      '<span class="highlight">kubernetes</span> <span class="highlight">api</span>',
    );
  });

  it("returns the HTML unchanged for a blank query", () => {
    expect(highlightTerms("<p>x</p>", "  ")).toBe("<p>x</p>");
  });

  it("leaves a comment alone", () => {
    expect(highlightTerms("<!-- https --> https", "https")).toBe(
      '<!-- https --> <span class="highlight">https</span>',
    );
  });
});

describe("wrapCodeBlocks", () => {
  const block = (lines: number, inner = "x") =>
    `<pre><code>${Array.from({ length: lines }, () => inner).join("\n")}\n</code></pre>`;

  it("gives a short block a copy button and no fold", () => {
    const out = wrapCodeBlocks(`<p>a</p>${block(3)}`);
    expect(out).toContain('<div class="code-block"><button type="button" class="code-copy"');
    expect(out).not.toContain("code-fold");
    expect(out).toContain("<p>a</p>");
  });

  it("folds a block of more than FOLD_LINES lines, and says how many", () => {
    expect(wrapCodeBlocks(block(FOLD_LINES))).not.toContain("is-folded");
    const out = wrapCodeBlocks(block(FOLD_LINES + 1));
    expect(out).toContain('class="code-block is-folded"');
    expect(out).toContain(`SHOW ALL ${FOLD_LINES + 1} LINES`);
  });

  it("opens a long block that holds a search hit", () => {
    const out = wrapCodeBlocks(block(40, '<span class="highlight">x</span>'));
    expect(out).not.toContain("is-folded");
    expect(out).toContain('aria-expanded="true"');
  });

  it("wraps each of several blocks", () => {
    expect(wrapCodeBlocks(block(2) + block(2)).match(/class="code-copy"/g)).toHaveLength(2);
  });
});
