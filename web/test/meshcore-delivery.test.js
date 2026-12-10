import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DELIVERY_STATES,
  decodeReceivedPath,
  deliveryAckUnavailable,
} from "../src/meshcore-delivery.js";

test("decodifica a quantidade codificada de hashes de caminho", () => {
  assert.deepEqual(decodeReceivedPath(0x82), {
    route: "flood",
    pathHashCount: 2,
    pathHashSize: 3,
    hops: 2,
    reliable: true,
    reason: "quantidade codificada de hashes do caminho; os hashes não são expostos",
  });
});

test("não inventa saltos para rota direta ou pathLen inválido", () => {
  assert.equal(decodeReceivedPath(0xff).hops, null);
  assert.equal(decodeReceivedPath(0xff).reliable, false);
  assert.equal(decodeReceivedPath(0xc1).hops, null);
  assert.equal(decodeReceivedPath(null).hops, null);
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
