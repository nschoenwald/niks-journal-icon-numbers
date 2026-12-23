import { disk, reset, settings, uploads, user } from "./foundry-stub.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { MissingFolderError, clearFileCache, ensureIcon, normalizeFolder } from "../scripts/icon-files.js";
import { buildSVG, joinColor, normalizeStyle, splitColor } from "../scripts/icon-svg.js";

beforeEach(() => {
  reset();
  clearFileCache();
});

/** Google Fonts as a browser sees it: errors have no CORS header, so fetch rejects. */
function mockGoogle(t, {online=true}={}) {
  t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({apis: ["Date"], now: mockGoogle.now = (mockGoogle.now ?? 1e12) + 60_000});
  t.mock.method(globalThis, "fetch", async url => {
    const exists = url.includes("Roboto") || (url.includes("Lobster") && !url.includes("wght@700"));
    if ( !online || !exists ) throw new TypeError("Failed to fetch");
    return {ok: true, text: async () => "@font-face{}"};
  });
}

test("a font without a bold style falls back to its regular style", async t => {
  mockGoogle(t);
  const {svg, fontFound} = await buildSVG({fontFamily: "Lobster", fontBold: true}, "1");
  assert.ok(fontFound);
  assert.match(svg, /'Lobster'|&apos;Lobster&apos;/);
  assert.match(svg, /font-weight="400"/);
});

test("a misspelled font is missing, not unreachable", async t => {
  mockGoogle(t);
  const result = await buildSVG({fontFamily: "Typo Font"}, "2");
  assert.deepEqual([result.fontFound, result.fontUnavailable], [false, false]);
});

test("without a connection the font is unavailable, and is tried again later", async t => {
  mockGoogle(t, {online: false});
  assert.ok((await buildSVG({fontFamily: "Lobster"}, "3")).fontUnavailable);
  t.mock.reset();
  mockGoogle(t);
  assert.ok((await buildSVG({fontFamily: "Lobster"}, "3")).fontFound);
});

test("text and font names are escaped", async () => {
  assert.match((await buildSVG({}, "<&>")).svg, /&lt;&amp;&gt;/);
});

test("cleared and broken values use the default style", () => {
  const style = normalizeStyle({iconFontSize: null, strokeWidth: "", iconType: "toString", foreColor: "red"});
  assert.deepEqual([style.iconFontSize, style.strokeWidth, style.iconType, style.foreColor], [200, 10, "circle", "#000000ff"]);
  assert.equal(normalizeStyle({strokeWidth: 0}).strokeWidth, 0);
});

test("colors survive splitting and joining", () => {
  for ( let a = 0; a < 256; a++ ) {
    const color = `#123456${a.toString(16).padStart(2, "0")}`;
    const {rgb, alpha} = splitColor(color);
    assert.equal(joinColor(rgb, String(alpha)), color);
  }
});

for ( const folder of ["assets/icons", "assets/my%20icons", "/assets/Gewölbe/"] ) {
  test(`an existing icon in "${folder}" isn't uploaded again`, async () => {
    settings.uploadPath = folder;
    const first = await ensureIcon({}, "12");
    clearFileCache();
    assert.equal(await ensureIcon({}, "12"), first);
    assert.equal(uploads.length, 1);
  });
}

test("a stray percent sign in a folder name is kept", () => assert.equal(normalizeFolder("a/50% off"), "a/50% off"));

test("text that only differs in case gets its own file", async () => {
  await ensureIcon({}, "1a");
  await ensureIcon({}, "1A");
  assert.equal(new Set([...disk].map(f => f.toLowerCase())).size, 2);
});

test("a player leaves a missing folder to the GM", async () => {
  user.isGM = false;
  await assert.rejects(ensureIcon({}, "12"), MissingFolderError);
});
