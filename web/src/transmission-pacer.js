export const PACER_STRATEGIES = Object.freeze({
  FIXED: "FIXED",
  JITTER: "JITTER",
  ADAPTIVE: "ADAPTIVE",
});

export const DEFAULT_PACER_CONFIG = Object.freeze({
  initialDelayMs: 2_000,
  minDelayMs: 1_000,
  maxDelayMs: 10_000,
  jitterPercent: 20,
  backoffFactor: 1.5,
  recoveryFactor: 0.9,
  stableWindow: 5,
  maxConsecutiveErrors: 5,
});

const MAX_CONFIG_DELAY_MS = 60_000;

function assertFiniteNumber(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} deve ser um número finito.`);
  }
}

function assertInteger(value, name) {
  assertFiniteNumber(value, name);
  if (!Number.isInteger(value)) {
    throw new RangeError(`${name} deve ser inteiro.`);
  }
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function classifyTransmissionSignal(error) {
  if (error?.code === "timeout") {
    return "timeout";
  }
  if (error?.code === "companion-error") {
    return "companion-unclassified";
  }
  if (error?.code === "drain-failed") {
    return "drain-failed";
  }
  return "permanent";
}

export class TransmissionPacer {
  constructor({
    strategy = PACER_STRATEGIES.FIXED,
    random = Math.random,
    ...config
  } = {}) {
    if (!Object.values(PACER_STRATEGIES).includes(strategy)) {
      throw new RangeError(`Estratégia de pacing inválida: ${strategy}.`);
    }
    if (typeof random !== "function") {
      throw new TypeError("random deve ser uma função.");
    }

    this.strategy = strategy;
    this.random = random;
    this.config = this.validateConfig({ ...DEFAULT_PACER_CONFIG, ...config });
    this.reset();
  }

  validateConfig(config) {
    const integerFields = [
      "initialDelayMs",
      "minDelayMs",
      "maxDelayMs",
      "stableWindow",
      "maxConsecutiveErrors",
    ];
    for (const field of integerFields) {
      assertInteger(config[field], field);
    }
    for (const field of ["initialDelayMs", "minDelayMs", "maxDelayMs"]) {
      if (config[field] < 0 || config[field] > MAX_CONFIG_DELAY_MS) {
        throw new RangeError(`${field} está fora dos limites permitidos.`);
      }
    }
    if (config.minDelayMs > config.maxDelayMs
      || config.initialDelayMs < config.minDelayMs
      || config.initialDelayMs > config.maxDelayMs) {
      throw new RangeError("Os intervalos inicial, mínimo e máximo são inconsistentes.");
    }
    assertFiniteNumber(config.jitterPercent, "jitterPercent");
    if (config.jitterPercent < 0 || config.jitterPercent > 100) {
      throw new RangeError("jitterPercent deve estar entre 0 e 100.");
    }
    assertFiniteNumber(config.backoffFactor, "backoffFactor");
    if (config.backoffFactor < 1 || config.backoffFactor > 10) {
      throw new RangeError("backoffFactor deve estar entre 1 e 10.");
    }
    assertFiniteNumber(config.recoveryFactor, "recoveryFactor");
    if (config.recoveryFactor <= 0 || config.recoveryFactor >= 1) {
      throw new RangeError("recoveryFactor deve estar entre 0 e 1 (exclusivo).");
    }
    if (config.stableWindow < 1 || config.stableWindow > 1_000) {
      throw new RangeError("stableWindow está fora dos limites permitidos.");
    }
    if (config.maxConsecutiveErrors < 1 || config.maxConsecutiveErrors > 1_000) {
      throw new RangeError("maxConsecutiveErrors está fora dos limites permitidos.");
    }
    return Object.freeze({ ...config });
  }

  reset() {
    this.currentDelayMs = this.config.initialDelayMs;
    this.consecutiveErrors = 0;
    this.stableCount = 0;
    this.stable = false;
    this.lastAppliedDelayMs = null;
    this.lastChangeReason = "reset";
    return this.getDiagnostics();
  }

  getDelay() {
    const base = this.currentDelayMs;
    let delay = base;
    if (this.strategy === PACER_STRATEGIES.JITTER
      || this.strategy === PACER_STRATEGIES.ADAPTIVE) {
      const spread = base * (this.config.jitterPercent / 100);
      delay = base - spread + (this.random() * spread * 2);
    }
    this.lastAppliedDelayMs = Math.round(clamp(
      delay,
      this.config.minDelayMs,
      this.config.maxDelayMs,
    ));
    return this.lastAppliedDelayMs;
  }

  nextDelay() {
    return this.getDelay();
  }

  recordSuccess() {
    this.consecutiveErrors = 0;
    this.stable = false;
    if (this.strategy !== PACER_STRATEGIES.ADAPTIVE) {
      this.lastChangeReason = "success-no-adaptation";
      return this.getDiagnostics();
    }
    this.stableCount += 1;
    if (this.stableCount >= this.config.stableWindow) {
      const previous = this.currentDelayMs;
      this.currentDelayMs = Math.max(
        this.config.minDelayMs,
        Math.round(previous * this.config.recoveryFactor),
      );
      this.stableCount = 0;
      this.stable = true;
      this.lastChangeReason = this.currentDelayMs < previous
        ? "stable-recovery"
        : "stable-at-minimum";
    } else {
      this.lastChangeReason = "stable-window-progress";
    }
    return this.getDiagnostics();
  }

  recordError(signal = "permanent") {
    if (this.strategy !== PACER_STRATEGIES.ADAPTIVE
      || !["timeout", "drain-failed"].includes(signal)) {
      this.lastChangeReason = `ignored-error:${signal}`;
      return this.getDiagnostics();
    }
    if (this.consecutiveErrors >= this.config.maxConsecutiveErrors) {
      this.lastChangeReason = `error-limit-reached:${signal}`;
      return this.getDiagnostics();
    }
    this.consecutiveErrors = Math.min(
      this.config.maxConsecutiveErrors,
      this.consecutiveErrors + 1,
    );
    this.stableCount = 0;
    this.stable = false;
    const previous = this.currentDelayMs;
    this.currentDelayMs = Math.min(
      this.config.maxDelayMs,
      Math.round(previous * this.config.backoffFactor),
    );
    this.lastChangeReason = this.currentDelayMs > previous
      ? `backoff:${signal}`
      : `backoff-at-maximum:${signal}`;
    return this.getDiagnostics();
  }

  getDiagnostics() {
    return {
      strategy: this.strategy,
      currentDelayMs: this.currentDelayMs,
      appliedDelayMs: this.lastAppliedDelayMs,
      lastChangeReason: this.lastChangeReason,
      consecutiveErrors: this.consecutiveErrors,
      stableCount: this.stableCount,
      stable: this.stable,
    };
  }
}
