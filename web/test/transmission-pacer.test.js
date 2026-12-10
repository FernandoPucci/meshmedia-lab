import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_PACER_CONFIG,
  PACER_STRATEGIES,
  TransmissionPacer,
  classifyTransmissionSignal,
} from "../src/transmission-pacer.js";

test("classifica Companion ambiguo como não classificado e preserva o erro", () => {
  const error = { code: "companion-error", companionCode: 3 };
  assert.equal(classifyTransmissionSignal(error), "companion-unclassified");
  assert.equal(error.companionCode, 3);
  assert.equal(classifyTransmissionSignal({ code: "unknown" }), "permanent");
});

test("erros não classificados não alteram o intervalo adaptativo", () => {
  const pacer = new TransmissionPacer({
    strategy: PACER_STRATEGIES.ADAPTIVE,
    initialDelayMs: 2_000,
    minDelayMs: 1_000,
    maxDelayMs: 4_000,
    jitterPercent: 0,
  });
  pacer.recordError("companion-unclassified");
  pacer.recordError("permanent");
  assert.equal(pacer.getDiagnostics().currentDelayMs, 2_000);
  assert.equal(pacer.getDiagnostics().consecutiveErrors, 0);
});

test("usa os defaults experimentais", () => {
  const pacer = new TransmissionPacer();
  assert.deepEqual(pacer.config, DEFAULT_PACER_CONFIG);
  assert.equal(pacer.getDelay(), 2_000);
});

test("valida configuração e aceita valores customizados", () => {
  const pacer = new TransmissionPacer({
    strategy: PACER_STRATEGIES.ADAPTIVE,
    initialDelayMs: 3_000,
    minDelayMs: 500,
    maxDelayMs: 8_000,
    jitterPercent: 10,
    backoffFactor: 1.25,
    recoveryFactor: 0.95,
    stableWindow: 3,
    maxConsecutiveErrors: 2,
  });
  assert.equal(pacer.getDiagnostics().currentDelayMs, 3_000);
  for (const config of [
    { initialDelayMs: -1 },
    { jitterPercent: "20" },
    { minDelayMs: 3_000, maxDelayMs: 2_000 },
    { jitterPercent: 101 },
    { backoffFactor: 0.9 },
    { recoveryFactor: 1 },
  ]) {
    assert.throws(() => new TransmissionPacer(config));
  }
});

test("FIXED mantém intervalo e permite reset", () => {
  const pacer = new TransmissionPacer({
    strategy: PACER_STRATEGIES.FIXED,
    initialDelayMs: 2_000,
    minDelayMs: 1_000,
    maxDelayMs: 2_500,
  });
  assert.deepEqual([pacer.getDelay(), pacer.getDelay()], [2_000, 2_000]);
  pacer.recordError("timeout");
  assert.equal(pacer.getDelay(), 2_000);
  pacer.reset();
  assert.equal(pacer.getDiagnostics().lastChangeReason, "reset");
});

test("JITTER é determinístico, limitado e nunca negativo", () => {
  const pacer = new TransmissionPacer({
    strategy: PACER_STRATEGIES.JITTER,
    initialDelayMs: 1_000,
    minDelayMs: 0,
    maxDelayMs: 2_000,
    jitterPercent: 20,
    random: () => 0,
  });
  assert.equal(pacer.getDelay(), 800);
  const upper = new TransmissionPacer({
    strategy: PACER_STRATEGIES.JITTER,
    initialDelayMs: 1_000,
    minDelayMs: 0,
    maxDelayMs: 1_050,
    jitterPercent: 20,
    random: () => 1,
  });
  assert.equal(upper.getDelay(), 1_050);
});

test("ADAPTIVE aplica backoff até o limite e recuperação gradual", () => {
  const pacer = new TransmissionPacer({
    strategy: PACER_STRATEGIES.ADAPTIVE,
    initialDelayMs: 2_000,
    minDelayMs: 1_000,
    maxDelayMs: 4_000,
    jitterPercent: 0,
    backoffFactor: 1.5,
    recoveryFactor: 0.9,
    stableWindow: 2,
    maxConsecutiveErrors: 2,
  });
  pacer.recordError("timeout");
  assert.equal(pacer.getDiagnostics().currentDelayMs, 3_000);
  pacer.recordError("drain-failed");
  assert.equal(pacer.getDiagnostics().currentDelayMs, 4_000);
  pacer.recordError("timeout");
  assert.equal(pacer.getDiagnostics().consecutiveErrors, 2);
  assert.equal(pacer.getDiagnostics().currentDelayMs, 4_000);
  pacer.recordError("timeout");
  assert.equal(pacer.getDiagnostics().consecutiveErrors, 2);
  assert.equal(pacer.getDiagnostics().currentDelayMs, 4_000);
  pacer.recordSuccess();
  assert.equal(pacer.getDiagnostics().currentDelayMs, 4_000);
  pacer.recordSuccess();
  assert.equal(pacer.getDiagnostics().currentDelayMs, 3_600);
  pacer.recordError("permanent");
  assert.equal(pacer.getDiagnostics().currentDelayMs, 3_600);
  pacer.reset();
  assert.equal(pacer.getDiagnostics().currentDelayMs, 2_000);
});
