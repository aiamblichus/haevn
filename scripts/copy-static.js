import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { basename } from "node:path";

mkdirSync("dist", { recursive: true });

// manifest
copyFileSync("src/manifest.json", "dist/manifest.json");

// SQLite's WebAssembly module, which the search worker loads from beside its own script
// (`locateFile` in `searchIndex.ts`). The manifest's content security policy lets pages compile it.
copyFileSync("node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm", "dist/sqlite3.wasm");

// fonts: the latin subset of the weights the popup, options and viewer CSS declare,
// from @fontsource (OFL). The CSS loads them from dist/fonts/, so no page fetches a font.
const fontFiles = [
  "jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2",
  "jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2",
  "jetbrains-mono/files/jetbrains-mono-latin-600-normal.woff2",
  "jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2",
  "crimson-text/files/crimson-text-latin-400-normal.woff2",
  "crimson-text/files/crimson-text-latin-400-italic.woff2",
  "crimson-text/files/crimson-text-latin-600-normal.woff2",
  "playfair-display/files/playfair-display-latin-400-normal.woff2",
  "playfair-display/files/playfair-display-latin-700-normal.woff2",
  "playfair-display/files/playfair-display-latin-900-normal.woff2",
];
mkdirSync("dist/fonts", { recursive: true });
for (const file of fontFiles) {
  copyFileSync(`node_modules/@fontsource/${file}`, `dist/fonts/${basename(file)}`);
}

// KaTeX, which typesets the viewer's equations: its stylesheet and the fonts it loads from fonts/.
copyFileSync("node_modules/katex/dist/katex.min.css", "dist/katex.min.css");
for (const file of readdirSync("node_modules/katex/dist/fonts")) {
  if (file.endsWith(".woff2")) {
    copyFileSync(`node_modules/katex/dist/fonts/${file}`, `dist/fonts/${file}`);
  }
}

// popup.html -> use the compiled popup.js + popup.css
// (Either change the source to point to popup.js, or do a tiny replace here.)
let html = await (
  await import("node:fs/promises")
).readFile("src/popup/popup.html", "utf8");
// ensure it loads dist artifacts
html = html
  .replace("popup.ts", "popup.js") // script
  .replace('href="popup.css"', 'href="popup.css"'); // keep as-is (we output dist/popup.css)
await (
  await import("node:fs/promises")
).writeFile("dist/popup.html", html, "utf8");

// options.html -> compiled options.js, reuse popup.css for Tailwind
if (existsSync("src/options/options.html")) {
  let optHtml = await (
    await import("node:fs/promises")
  ).readFile("src/options/options.html", "utf8");
  optHtml = optHtml
    .replace("options.ts", "options.js")
    .replace('href="popup.css"', 'href="popup.css"');
  await (
    await import("node:fs/promises")
  ).writeFile("dist/options.html", optHtml, "utf8");
}

// viewer.html -> compiled viewer.js, separate viewer.css
if (existsSync("src/viewer/viewer.html")) {
  let viewerHtml = await (
    await import("node:fs/promises")
  ).readFile("src/viewer/viewer.html", "utf8");
  viewerHtml = viewerHtml
    .replace("viewer.ts", "viewer.js")
    .replace('href="viewer.css"', 'href="viewer.css"');
  await (
    await import("node:fs/promises")
  ).writeFile("dist/viewer.html", viewerHtml, "utf8");
}

// offscreen.html -> compiled offscreen.js
if (existsSync("src/offscreen/offscreen.html")) {
  let offscreenHtml = await (
    await import("node:fs/promises")
  ).readFile("src/offscreen/offscreen.html", "utf8");
  offscreenHtml = offscreenHtml.replace("offscreen.ts", "offscreen.js");
  await (
    await import("node:fs/promises")
  ).writeFile("dist/offscreen.html", offscreenHtml, "utf8");
}

// logs.html -> compiled logs-viewer.js, separate logs-viewer.css
if (existsSync("src/logs/logs.html")) {
  let logsHtml = await (
    await import("node:fs/promises")
  ).readFile("src/logs/logs.html", "utf8");
  logsHtml = logsHtml
    .replace("logs-viewer.ts", "logs-viewer.js")
    .replace('href="logs-viewer.css"', 'href="logs-viewer.css"');
  await (
    await import("node:fs/promises")
  ).writeFile("dist/logs.html", logsHtml, "utf8");

  // Copy logs-viewer.css (plain CSS, no processing needed)
  if (existsSync("src/logs/logs-viewer.css")) {
    copyFileSync("src/logs/logs-viewer.css", "dist/logs-viewer.css");
  }
}

// icons (if present)
if (existsSync("src/icons")) {
  mkdirSync("dist/icons", { recursive: true });
  cpSync("src/icons", "dist/icons", { recursive: true });
}
