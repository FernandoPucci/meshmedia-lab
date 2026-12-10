import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DELIVERY_STATES,
  decodeReceivedPath,
  deliveryAckUnavailable,
} from "../src/meshcore-delivery.js";

test("respeita as transições de tamanho e os limites de hashes", () => {
  for (const [pathLen, pathHashSize, pathHashCount] of [
    [0x00, 1, 0],
    [0x3f, 1, 63],
    [0x40, 2, 0],
    [0x7f, 2, 63],
    [0x80, 3, 0],
    [0xbf, 3, 63],
  ]) {
    const result = decodeReceivedPath(pathLen);
    assert.equal(result.route, "flood");
    assert.equal(result.pathHashSize, pathHashSize);
    assert.equal(result.pathHashCount, pathHashCount);
    assert.equal(result.reliable, true);
  }
});

test("não inventa hashes para rota direta, reservado ou entrada inválida", () => {
  for (const pathLen of [0xff, 0xc0, 0xc1, null, undefined, -1, 256, "0x01", NaN]) {
    const result = decodeReceivedPath(pathLen);
    assert.equal(result.pathHashCount, null);
    assert.equal(result.pathHashSize, null);
    assert.equal(result.reliable, false);
  }
});

test("ACK de imagem permanece explicitamente indisponível", () => {
  assert.deepEqual(deliveryAckUnavailable(), {
    state: DELIVERY_STATES.NOT_CONFIRMED,
    destinationAck: false,
    ackAvailable: false,
    ackReceivedAt: null,
    ackElapsedMs: null,
    reason: "GRP_DATA não fornece ACK de aplicação associável à imagem",
  });
});
