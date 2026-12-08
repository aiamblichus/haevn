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
import {
  Marked,
  Renderer,
  Tokenizer,
  type TokenizerAndRendererExtension,
  type Tokens,
} from "marked";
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
// `$` and `$$` are also money and shell. As in Pandoc, only stricter: no space inside a single
// `$`, which holds one line and no backtick, and a closing delimiter does not run into what
// follows ("$5 and $10", "$A:$B", "${HOME}:${PATH}", "$.get or $.post", "$$HOME and $$PATH").
const DOUBLE = `\\$\\$${DOLLARS}(?![\\w$])`;
const SINGLE = "\\$(?![\\s$])((?:\\\\.|[^\\\\$`\\n])+?)(?<![\\s\\\\])\\$(?![\\w$({]|\\.\\w)";

const BLOCK_MATH = new RegExp(`^ {0,3}(?:\\$\\$${DOLLARS}|\\\\\\[${BRACKETS})[ \\t]*(?=\\n|$)`);
const INLINE_DOUBLE = new RegExp(`^${DOUBLE}`);
const INLINE_PARENS = new RegExp(`^\\\\\\(${PARENS}`);
const INLINE_SINGLE = new RegExp(`^${SINGLE}`);
const DOLLAR_MATH = new RegExp(`${DOUBLE}|(?<![\\\\\\w$])${SINGLE}`, "g");
const PARENS_MATH = new RegExp(`\\\\\\(${PARENS}`, "g");
// `\[…\]` is also how some sources escape plain brackets (Gemini pages are stored so: "\[Your
// Name\]"). It is an equation when it opens its own line or holds something only TeX would.
const LOOKS_LIKE_TEX = /^[ \t]*\n|\\[a-zA-Z]|[=^+<>]|_\{/;

const filler = (math: string) => "a".repeat(math.length);

// The equations of the text being parsed (parsing is synchronous). Each stands in the HTML as one
// private-use character, which no search term matches, until it is typeset.
let found: MathToken[] = [];
const PLACEHOLDER_BASE = 0x100000;
const PLACEHOLDER_LAST = 0x10fffd;
const PLACEHOLDER = /[\u{100000}-\u{10FFFD}]/gu;

function placeholder(token: Tokens.Generic): string {
  const code = PLACEHOLDER_BASE + found.length;
  if (code > PLACEHOLDER_LAST) return escapeHtml(token.raw);
  found.push(token as MathToken);
  return String.fromCodePoint(code);
}

function matchBlock(src: string): MathToken | undefined {
  const match = BLOCK_MATH.exec(src);
  if (!match) return undefined;
  const [raw, dollars, brackets] = match;
  if (brackets !== undefined && !LOOKS_LIKE_TEX.test(brackets)) return undefined;
  return { type: "blockMath", raw, tex: dollars ?? brackets, display: true };
}

const blockMath: TokenizerAndRendererExtension = {
  name: "blockMath",
  level: "block",
  // Where an equation interrupts a paragraph. Only a real one: each answer cuts the paragraph.
  start(src) {
    const blank = src.search(/\n[ \t]*\n/);
    const paragraph = blank < 0 ? src : src.slice(0, blank);
    for (const line of paragraph.matchAll(/\n(?= {0,3}(?:\$\$|\\\[))/g)) {
      if (matchBlock(src.slice(line.index + 1))) return line.index + 1;
    }
    return undefined;
  },
  tokenizer: matchBlock,
  renderer: (token) => `<p>${placeholder(token)}</p>\n`,
};

const inlineMath: TokenizerAndRendererExtension = {
  name: "inlineMath",
  level: "inline",
  // marked's own text rule stops before a `\` but not before a `$`. Asked at every token, so it
  // must be cheap: a regular expression here was quadratic over a long message.
  start(src) {
    const at = src.indexOf("$");
    return at < 0 ? undefined : at;
  },
  tokenizer(src, tokens) {
    const double = INLINE_DOUBLE.exec(src);
    let match = double ?? INLINE_PARENS.exec(src);
    // "US$5": a single `$` that follows a word opens nothing.
    if (!match && !/[\w$]$/.test(tokens[tokens.length - 1]?.raw ?? "")) {
      match = INLINE_SINGLE.exec(src);
    }
    if (!match) return undefined;
    return { type: "inlineMath", raw: match[0], tex: match[1], display: Boolean(double) };
  },
  renderer: placeholder,
};

const marked = new Marked({
  breaks: true, // Convert line breaks to <br>
  gfm: true, // GitHub Flavored Markdown
  extensions: [blockMath, inlineMath],
  // An emphasis mark must not pair with a `*` or `_` inside an equation: here for `$`, and in the
  // `emStrong` tokenizer for `\(`, which marked has rewritten by the time this hook runs.
  hooks: { emStrongMask: (src) => src.replace(DOLLAR_MATH, filler) },
  tokenizer: {
    emStrong(src, maskedSrc, prevChar) {
      let masked = maskedSrc;
      if (/^[*_]/.test(src) && src.includes("\\(")) {
        const offset = masked.length - src.length;
        for (const math of src.matchAll(PARENS_MATH)) {
          const from = offset + math.index;
          masked = masked.slice(0, from) + filler(math[0]) + masked.slice(from + math[0].length);
        }
      }
      return Tokenizer.prototype.emStrong.call(this, src, masked, prevChar);
    },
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
  renderer: {
    // marked 17 writes an image's alt text into the attribute unescaped, so a `"` in it would end
    // the attribute and what follows would become elements.
    image(token) {
      const alt = token.tokens
        ? this.parser.parseInline(token.tokens, this.parser.textRenderer)
        : token.text;
      const text = alt.replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const escaped = { ...token, tokens: undefined, text } as unknown as Tokens.Image;
      return Renderer.prototype.image.call(this, escaped);
    },
  },
});

/** The equation as KaTeX draws it, or nothing when it cannot be drawn whole. */
function typeset({ tex, display }: MathToken): string | undefined {
  try {
    return katex.renderToString(tex, {
      displayMode: display,
      throwOnError: true,
      // A `%` with no line end after it would silently drop the rest of the equation.
      strict: (code: string) => (code === "commentAtEnd" ? "error" : "ignore"),
      // `\href`, `\includegraphics` and the like: refused whole, not drawn without their target.
      trust: () => {
        throw new Error("untrusted TeX command");
      },
      maxSize: 20, // em: an equation from a chat cannot draw a box over the page
    });
  } catch {
    return undefined;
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
        const source = escapeHtml(token.raw.trim());
        // Inside a tag (an image's alt text) there is room for the source only.
        if (i % 2 === 1) return source;
        // What cannot be typeset is shown as it was written, and is searched like any text.
        return typeset(token) ?? decorate(source).replace(/\n/g, "<br>");
      }),
    )
    .join("");
}
