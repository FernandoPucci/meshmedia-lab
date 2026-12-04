import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_DEVICE_NAME_BYTES,
  DeviceNameValidationError,
  normalizeDeviceName,
} from "../src/device-name.js";

test("normalizes a valid Unicode device name", () => {
  assert.equal(normalizeDeviceName("  Rádio 😊  "), "Rádio 😊");
});

test("allows names up to the firmware UTF-8 byte limit", () => {
  const name = "a".repeat(MAX_DEVICE_NAME_BYTES);
  assert.equal(new TextEncoder().encode(normalizeDeviceName(name)).byteLength, 31);
});

test("rejects names above the firmware UTF-8 byte limit", () => {
  assert.throws(
    () => normalizeDeviceName("😀".repeat(8)),
    (error) =>
      error instanceof DeviceNameValidationError &&
      error.code === "invalid-device-name" &&
      /31 bytes UTF-8/.test(error.message),
  );
});

test("rejects firmware-forbidden characters and empty names", () => {
  assert.throws(() => normalizeDeviceName("Radio[1]"), /não é aceito/);
  assert.throws(() => normalizeDeviceName("   "), /Digite um nome/);
});
