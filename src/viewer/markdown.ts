/**
 * Markdown to HTML for a message's text. Pure, so the suite can test it (it has no DOM): the
 * viewer passes the result through DOMPurify before it is shown.
 *
 * - Chat text is not HTML: a tag in it is shown as written (HVN-199). The exceptions are a few
 *   formatting tags that models write inside Markdown, without attributes.
 * - TeX between math delimiters is typeset with KaTeX (HVN-200). It is taken out before Markdown
 *   reads the text, so `_`, `*` and `\\` in an equation stay TeX.
 */

import katex from "katex";
import { Marked, type TokenizerAndRendererExtension, type Tokens } from "marked";
import { escapeHtml } from "../utils/html";
import { TAG_OR_COMMENT } from "./messageHtml";

const FORMATTING_TAG = /^<\/?(?:br|sub|sup|kbd)\s*\/?>/i;

interface MathToken extends Tokens.Generic {
  tex: string;
  display: boolean;
}

// What a pair of delimiters may hold: anything but the closing delimiter and a blank line.
const until = (close: string) => `((?:(?!${close}|\\n[ \\t]*\\n)[\\s\\S])+?)${close}`;

const DOLLARS = until("\\$\\$");
const BRACKETS = until("\\\\\\]");
const PARENS = until("\\\\\\)");
// A single `$` is also money and a shell variable. As in Pandoc: no space inside the delimiters,
// one line, and the closing `$` does not run into a word or a number ("$5 and $10", "$A:$B").
const SINGLE = "\\$(?![\\s$])((?:\\\\.|[^\\\\$\\n])+?)(?<![\\s\\\\])\\$(?![\\w$])";

const BLOCK_MATH = new RegExp(`^ {0,3}(?:\\$\\$${DOLLARS}|\\\\\\[${BRACKETS})[ \\t]*(?=\\n|$)`);
const INLINE_DOLLARS = new RegExp(`^\\$\\$${DOLLARS}`);
const INLINE_PARENS = new RegExp(`^\\\\\\(${PARENS}`);
const INLINE_SINGLE = new RegExp(`^${SINGLE}`);
const ANY_INLINE_MATH = new RegExp(
  `\\$\\$${DOLLARS}|\\\\\\(${PARENS}|(?<![\\\\\\w$])${SINGLE}`,
  "g",
);

// The equations of the text being parsed (parsing is synchronous). Each stands in the HTML as one
// private-use character, which no search term matches, until it is typeset.
let found: MathToken[] = [];
const PLACEHOLDER_BASE = 0x100000;
const PLACEHOLDER = /[\u{100000}-\u{10FFFD}]/gu;

function placeholder(token: Tokens.Generic): string {
  found.push(token as MathToken);
  return String.fromCodePoint(PLACEHOLDER_BASE + found.length - 1);
}

const blockMath: TokenizerAndRendererExtension = {
  name: "blockMath",
  level: "block",
  start(src) {
    const at = src.search(/\n {0,3}(?:\$\$|\\\[)/);
    return at < 0 ? undefined : at + 1;
  },
  tokenizer(src) {
    const match = BLOCK_MATH.exec(src);
    if (!match) return undefined;
    return { type: "blockMath", raw: match[0], tex: match[1] ?? match[2], display: true };
  },
  renderer: (token) => `<p>${placeholder(token)}</p>\n`,
};

const inlineMath: TokenizerAndRendererExtension = {
  name: "inlineMath",
  level: "inline",
  start(src) {
    const at = src.search(/(?<!\\)\$|\\\(/);
    return at < 0 ? undefined : at;
  },
  tokenizer(src, tokens) {
    const double = INLINE_DOLLARS.exec(src);
    let match = double ?? INLINE_PARENS.exec(src);
    // "US$5": a single `$` that follows a word opens nothing.
    if (!match && !/[\w$]$/.test(tokens[tokens.length - 1]?.raw ?? ""))
      match = INLINE_SINGLE.exec(src);
    if (!match) return undefined;
    return { type: "inlineMath", raw: match[0], tex: match[1], display: Boolean(double) };
  },
  renderer: placeholder,
};

const marked = new Marked({
  breaks: true, // Convert line breaks to <br>
  gfm: true, // GitHub Flavored Markdown
  extensions: [blockMath, inlineMath],
  hooks: {
    // An emphasis mark must not pair with a `*` or `_` inside an equation.
    emStrongMask: (src) => src.replace(ANY_INLINE_MATH, (math) => "a".repeat(math.length)),
  },
  tokenizer: {
    // No HTML blocks and no tags: `<` is then ordinary text, and the Markdown around it still works.
    html: () => undefined,
    tag(src) {
      const match = FORMATTING_TAG.exec(src);
      if (!match) return undefined;
      return {
        type: "html",
        raw: match[0],
        text: match[0],
        inLink: false,
        inRawBlock: false,
        block: false,
      };
    },
  },
});

function typeset({ tex, display, raw }: MathToken): string {
  try {
    return katex.renderToString(tex, {
      displayMode: display,
      throwOnError: true,
      strict: "ignore",
      maxSize: 20, // em: an equation from a chat cannot draw a box over the page
    });
  } catch {
    return escapeHtml(raw.trim()); // what is not TeX is shown as it was written
  }
}

/** `decorate` sees the HTML before the equations are in it, so it cannot cut into one. */
export function markdownToHtml(
  text: string,
  decorate: (html: string) => string = (h) => h,
): string {
  found = [];
  const html = decorate(marked.parse(text, { async: false }));
  return html
    .split(TAG_OR_COMMENT)
    .map((part, i) =>
      part.replace(PLACEHOLDER, (char) => {
        const token = found[(char.codePointAt(0) as number) - PLACEHOLDER_BASE];
        if (!token) return char;
        // Inside a tag (an image's alt text) there is room for the source only.
        return i % 2 === 1 ? escapeHtml(token.raw.trim()) : typeset(token);
      }),
    )
    .join("");
}
