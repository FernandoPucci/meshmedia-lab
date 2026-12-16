import test from "node:test";
import assert from "node:assert/strict";

import {
  createIncomingImageSession,
  getIncomingImagePackets,
  getMissingIncomingImageFragments,
  recordIncomingImagePacket,
} from "../src/incoming-image-session.js";

const metadata = {
  version: 1,
  media_type: 1,
  codec: 1,
  width: 128,
  height: 64,
  levels: 16,
};

function inspection(fragmentNumber, totalFragments = 3) {
  return {
    image_id: 42,
    fragment_number: fragmentNumber,
    total_fragments: totalFragments,
    flags: 0,
    payload_length: 64,
    metadata,
  };
}

test("keeps first-packet metadata and counts unique fragments", () => {
  const firstReceivedAt = new Date("2026-12-08T12:00:00.000Z");
  const session = createIncomingImageSession({
    channelIdx: 4,
    inspection: inspection(1),
    receivedAt: firstReceivedAt,
    dataType: 0xffff,
    pathLen: 0xff,
    snr: 8.25,
  });

  const secondReceivedAt = new Date("2026-12-08T12:00:02.000Z");
  assert.deepEqual(recordIncomingImagePacket(session, {
    rawPacket: [1],
    inspection: inspection(1),
    receivedAt: secondReceivedAt,
  }), {
    duplicate: false,
    complete: false,
  });
  assert.deepEqual(recordIncomingImagePacket(session, {
    rawPacket: [1],
    inspection: inspection(1),
    receivedAt: secondReceivedAt,
  }), {
    duplicate: true,
    complete: false,
  });

  assert.equal(session.imageId, 42);
  assert.deepEqual(session.metadata, metadata);
  assert.equal(session.channelIdx, 4);
  assert.equal(session.dataType, 0xffff);
  assert.equal(session.pathLen, 0xff);
  assert.equal(session.pathInfo.reliable, false);
  assert.equal(session.pathInfo.route, "direct");
  assert.equal(session.snr, 8.25);
  assert.equal(session.lastReceivedAt, secondReceivedAt);
  assert.deepEqual(getMissingIncomingImageFragments(session), [0, 2]);
});

test("completes only after every fragment number is present", () => {
  const session = createIncomingImageSession({
    channelIdx: 0,
    inspection: inspection(2),
    receivedAt: new Date(),
  });

  recordIncomingImagePacket(session, {
    rawPacket: [2],
    inspection: inspection(2),
    receivedAt: new Date(),
  });
  recordIncomingImagePacket(session, {
    rawPacket: [0],
    inspection: inspection(0),
    receivedAt: new Date(),
  });
  const result = recordIncomingImagePacket(session, {
    rawPacket: [1],
    inspection: inspection(1),
    receivedAt: new Date(),
  });

  assert.equal(result.complete, true);
  assert.deepEqual(getMissingIncomingImageFragments(session), []);
  assert.deepEqual(getIncomingImagePackets(session), [[2], [0], [1]]);
  assert.equal(session.firstFragmentReceivedAt instanceof Date, true);
});

test("rejects inconsistent metadata from a packet in the same image", () => {
  const session = createIncomingImageSession({
    channelIdx: 0,
    inspection: inspection(0),
    receivedAt: new Date(),
  });
  const inconsistent = {
    ...inspection(1),
    metadata: { ...metadata, width: 64 },
  };

  assert.throws(
    () => recordIncomingImagePacket(session, {
      rawPacket: [1],
      inspection: inconsistent,
      receivedAt: new Date(),
    }),
    /metadados de imagem diferentes/,
  );
});

test("rejects a conflicting duplicate instead of mixing bytes", () => {
  const session = createIncomingImageSession({
    channelIdx: 0,
    inspection: inspection(0),
    receivedAt: new Date(),
  });
  recordIncomingImagePacket(session, {
    rawPacket: [1, 2],
    inspection: inspection(0),
    receivedAt: new Date(),
  });

  assert.throws(
    () => recordIncomingImagePacket(session, {
      rawPacket: [1, 3],
      inspection: inspection(0),
      receivedAt: new Date(),
    }),
    /Duplicata conflitante/,
  );
});

test("keeps an expired image session in quarantine", () => {
  const session = createIncomingImageSession({
    channelIdx: 0,
    inspection: inspection(0),
    receivedAt: new Date(),
  });
  session.quarantined = true;

  assert.throws(
    () => recordIncomingImagePacket(session, {
      rawPacket: [1],
      inspection: inspection(1),
      receivedAt: new Date(),
    }),
    /quarentena/,
  );
});

test("invalidates hop information when fragments report different paths", () => {
  const session = createIncomingImageSession({
    channelIdx: 0,
    inspection: inspection(0),
    receivedAt: new Date(),
    pathLen: 0x01,
  });

  recordIncomingImagePacket(session, {
    rawPacket: [1],
    inspection: inspection(1),
    receivedAt: new Date(),
    pathLen: 0x02,
  });

  assert.equal(session.pathInfo.reliable, false);
  assert.equal(session.pathInfo.pathHashCount, null);
});
