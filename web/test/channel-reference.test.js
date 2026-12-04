import test from "node:test";
import assert from "node:assert/strict";

import {
  findChannelByIndex,
  normalizeChannelIndex,
} from "../src/channel-reference.js";

test("normalizes the current select value to a numeric channel index", () => {
  assert.equal(normalizeChannelIndex("0"), 0);
  assert.equal(normalizeChannelIndex("7"), 7);
  assert.equal(normalizeChannelIndex(3), 3);
});

test("rejects empty, fractional and out-of-range channel references", () => {
  for (const value of ["", "  ", 1.5, -1, 256, null, undefined]) {
    assert.equal(normalizeChannelIndex(value), null);
  }
});

test("finds the channel represented by the selected option value", () => {
  const channels = [
    { channelIdx: 0, name: "Public" },
    { channelIdx: 3, name: "Privado" },
  ];

  assert.deepEqual(findChannelByIndex(channels, "3"), channels[1]);
  assert.deepEqual(findChannelByIndex(channels, 0), channels[0]);
  assert.equal(findChannelByIndex(channels, "2"), null);
});
