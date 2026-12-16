import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("usa AVIF e Legacy como seleções padrão", () => {
  assert.match(html, /<option value="avif" selected>AVIF<\/option>/);
  assert.match(html, /<option value="legacy" selected>Legacy<\/option>/);
  assert.doesNotMatch(html, /<option value="avif-tiled" selected>/);
  assert.doesNotMatch(html, /AVIF \(experimental\)/);
});

test("expõe resolução padrão 128x128 e limite de 256x256", () => {
  assert.match(html, /id="image-width"[\s\S]*?max="256"[\s\S]*?value="128"/);
  assert.match(html, /id="image-height"[\s\S]*?max="256"[\s\S]*?value="128"/);
});
