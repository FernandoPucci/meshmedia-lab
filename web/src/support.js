export function detectWebSerialSupport(runtime = globalThis) {
  const secureContext = runtime.isSecureContext === true;
  const webSerial =
    typeof runtime.navigator?.serial?.requestPort === "function";

  let message = "Web Serial disponível. Você pode selecionar uma porta USB.";
  if (!secureContext) {
    message = "Abra esta página em um contexto seguro HTTPS para usar Web Serial.";
  } else if (!webSerial) {
    message = "Este navegador não oferece Web Serial. Use Chrome ou Edge desktop.";
  }

  return {
    secureContext,
    webSerial,
    supported: secureContext && webSerial,
    message,
  };
}

export function detectWebBluetoothSupport(runtime = globalThis) {
  const secureContext = runtime.isSecureContext === true;
  const webBluetooth =
    typeof runtime.navigator?.bluetooth?.requestDevice === "function";

  let message = "Web Bluetooth disponível. Você pode selecionar um Companion BLE.";
  if (!secureContext) {
    message = "Abra esta página em um contexto seguro HTTPS para usar Web Bluetooth.";
  } else if (!webBluetooth) {
    message = "Este navegador não oferece Web Bluetooth. Use Chrome Android ou Chromium compatível.";
  }

  return {
    secureContext,
    webBluetooth,
    supported: secureContext && webBluetooth,
    message,
  };
}

export function detectWebConnectionSupport(runtime = globalThis) {
  const serial = detectWebSerialSupport(runtime);
  const bluetooth = detectWebBluetoothSupport(runtime);
  const supported = serial.secureContext && (serial.webSerial || bluetooth.webBluetooth);
  let message;

  if (!serial.secureContext) {
    message = "Abra esta página em HTTPS para usar Bluetooth ou USB/Serial.";
  } else if (serial.webSerial && bluetooth.webBluetooth) {
    message = "Bluetooth e USB/Serial disponíveis. Escolha o transporte abaixo.";
  } else if (bluetooth.webBluetooth) {
    message = "Web Bluetooth disponível. Use um Companion com firmware BLE.";
  } else if (serial.webSerial) {
    message = "Web Serial disponível. Você pode selecionar uma porta USB.";
  } else {
    message = "Este navegador não oferece Web Bluetooth nem Web Serial compatíveis.";
  }

  return {
    secureContext: serial.secureContext,
    webSerial: serial.webSerial,
    webBluetooth: bluetooth.webBluetooth,
    supported,
    message,
  };
}

export function formatConnectionError(error, transport = "serial") {
  const bluetooth = transport === "bluetooth";
  if (error?.code === "cancelled" || error?.name === "AbortError") {
    return bluetooth
      ? "Seleção do dispositivo Bluetooth cancelada."
      : "Seleção da porta USB cancelada.";
  }
  if (error?.name === "NotFoundError") {
    return bluetooth
      ? "Nenhum Companion BLE foi selecionado."
      : "Nenhuma porta USB do Companion foi selecionada.";
  }
  if (error?.name === "SecurityError" || error?.name === "NotAllowedError") {
    return bluetooth
      ? "O navegador bloqueou a permissão Bluetooth neste contexto."
      : "O navegador bloqueou a permissão da porta serial neste contexto.";
  }
  if (error?.name === "NetworkError") {
    return bluetooth
      ? "Não foi possível abrir ou manter a conexão Bluetooth/GATT."
      : "Não foi possível abrir ou manter a conexão USB/serial.";
  }
  if (error?.name === "InvalidStateError") {
    return bluetooth
      ? "O dispositivo Bluetooth não está em um estado conectável."
      : "A porta USB já está conectada ou em uso por outra aplicação.";
  }
  if (error?.message) {
    return error.message;
  }
  return "Falha desconhecida na comunicação com o Companion.";
}
