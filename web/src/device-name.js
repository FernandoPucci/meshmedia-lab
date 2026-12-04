export const MAX_DEVICE_NAME_BYTES = 31;

const FORBIDDEN_DEVICE_NAME_CHARACTERS = new Set([
  "[",
  "]",
  "\\",
  ":",
  ",",
  "?",
  "*",
]);

export class DeviceNameValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "DeviceNameValidationError";
    this.code = "invalid-device-name";
  }
}

export function normalizeDeviceName(value) {
  if (typeof value !== "string") {
    throw new DeviceNameValidationError("Digite um nome válido para o aparelho.");
  }

  const name = value.trim();
  if (!name) {
    throw new DeviceNameValidationError("Digite um nome antes de clicar em OK.");
  }

  const forbiddenCharacter = [...name].find((character) =>
    FORBIDDEN_DEVICE_NAME_CHARACTERS.has(character),
  );
  if (forbiddenCharacter) {
    throw new DeviceNameValidationError(
      `O caractere "${forbiddenCharacter}" não é aceito pelo firmware.`,
    );
  }

  const byteLength = new TextEncoder().encode(name).byteLength;
  if (byteLength > MAX_DEVICE_NAME_BYTES) {
    throw new DeviceNameValidationError(
      `O nome usa ${byteLength} bytes; o limite do firmware é ${MAX_DEVICE_NAME_BYTES} bytes UTF-8.`,
    );
  }

  return name;
}
