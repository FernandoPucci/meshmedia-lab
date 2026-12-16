import test from "node:test";
import assert from "node:assert/strict";

import {
  AVIF_MIME_TYPE,
  AVIF_WASM_ENCODER_URL,
  isAvifBytes,
  probeAvifEncoding,
} from "../src/avif-browser.js";
import { PYTHON_FILES } from "../src/pyodide-codec.js";

test("inclui todos os módulos do pipeline AVIF Tiled no runtime Pyodide", () => {
  assert.ok(PYTHON_FILES.includes("application/avif_tiled.py"));
  assert.ok(PYTHON_FILES.includes("application/render.py"));
});

test("reconhece um contêiner AVIF pelo box ftyp", () => {
  const bytes = new Uint8Array([
    0, 0, 0, 32,
    0x66, 0x74, 0x79, 0x70,
    0x61, 0x76, 0x69, 0x66,
    0, 0, 0, 0,
    0x61, 0x76, 0x69, 0x66,
  ]);

  assert.equal(isAvifBytes(bytes), true);
  assert.equal(AVIF_MIME_TYPE, "image/avif");
  assert.match(AVIF_WASM_ENCODER_URL, /@jsquash\/avif@2\.1\.1\/encode\.js$/);
});

test("não aceita bytes com extensão/conteúdo de outro formato", () => {
  assert.equal(isAvifBytes(new TextEncoder().encode("not-an-avif")), false);
  assert.equal(
    isAvifBytes(new Uint8Array([
      0, 0, 0, 16,
      0x66, 0x74, 0x79, 0x70,
      0x70, 0x6e, 0x67, 0x20,
    ])),
    false,
  );
});

test("reporta indisponibilidade sem Canvas em Node/headless", async () => {
  const result = await probeAvifEncoding();

  assert.equal(result.supported, false);
  assert.match(result.reason, /Canvas|navegador/i);
});
