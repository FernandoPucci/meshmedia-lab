import { SerialOperationQueue } from "./serial-operation-queue.js";
import { normalizeDeviceName } from "./device-name.js";
import { normalizeChannelIndex } from "./channel-reference.js";
import {
  PACER_STRATEGIES,
  TransmissionPacer,
  classifyTransmissionSignal,
} from "./transmission-pacer.js";

const MESHCORE_JS_VERSION = "1.15.1";
const MESHCORE_MODULE_URL =
  "https://cdn.jsdelivr.net/npm/@liamcottle/meshcore.js@1.15.1/src/index.js";
const CONNECT_TIMEOUT_MS = 15_000;
const OPERATION_TIMEOUT_MS = 12_000;
const FLOOD_PATH_LENGTH = 0xff;
const BLE_SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const CONNECTION_TRANSPORTS = Object.freeze({
  BLUETOOTH: "bluetooth",
  SERIAL: "serial",
});
export const BLE_MAX_MM1_PACKET_BYTES = 164;
export const BLE_MAX_MM1_PAYLOAD_BYTES = 143;
export const MESHCORE_DATA_TYPE_DEV = 0xffff;
export const IMAGE_PACKET_DELAY_MS = 2_000;

let meshCoreModulePromise = null;

async function loadMeshCoreModule() {
  if (!meshCoreModulePromise) {
    meshCoreModulePromise = import(MESHCORE_MODULE_URL).catch((error) => {
      meshCoreModulePromise = null;
      throw error;
    });
  }
  return meshCoreModulePromise;
}

export {
  CONNECTION_TRANSPORTS,
  MESHCORE_JS_VERSION,
  MESHCORE_MODULE_URL,
  loadMeshCoreModule as preloadMeshCoreModule,
};

export class MeshCoreAdapterError extends Error {
  constructor(message, code = "adapter-error", details = {}) {
    super(message);
    this.name = "MeshCoreAdapterError";
    this.code = code;
    Object.assign(this, details);
  }
}

async function withTimeout(operation, timeoutMs, timeoutMessage) {
  let timer;
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new MeshCoreAdapterError(timeoutMessage, "timeout"));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function wait(milliseconds, signal) {
  if (signal?.aborted) {
    return Promise.reject(
      new MeshCoreAdapterError("A transmissão foi cancelada.", "cancelled"),
    );
  }

  return new Promise((resolve, reject) => {
    let timer;
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new MeshCoreAdapterError("A transmissão foi cancelada.", "cancelled"));
    };

    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function waitForConnected(connection, transport) {
  const transportLabel = transport === CONNECTION_TRANSPORTS.BLUETOOTH
    ? "Bluetooth"
    : "USB/serial";
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      finish(
        new MeshCoreAdapterError(
          `O Companion não concluiu a inicialização ${transportLabel} no tempo esperado.`,
          "connect-timeout",
        ),
      );
    }, CONNECT_TIMEOUT_MS);

    const cleanup = () => {
      clearTimeout(timer);
      connection.off("connected", onConnected);
      connection.off("disconnected", onDisconnected);
    };

    const finish = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };

    const onConnected = () => finish();
    const onDisconnected = () =>
      finish(new MeshCoreAdapterError("O Companion desconectou durante a inicialização.", "disconnected"));

    connection.on("connected", onConnected);
    connection.on("disconnected", onDisconnected);
  });
}

async function requestBluetoothDevice() {
  if (typeof globalThis.navigator?.bluetooth?.requestDevice !== "function") {
    throw new MeshCoreAdapterError(
      "Web Bluetooth não está disponível neste navegador.",
      "unsupported-transport",
    );
  }

  // Keep requestDevice() directly in the click-driven connection flow so
  // Chrome can associate it with the user's gesture on Android.
  const device = await globalThis.navigator.bluetooth.requestDevice({
    filters: [{ services: [BLE_SERVICE_UUID] }],
  });
  if (!device) {
    throw new MeshCoreAdapterError(
      "A seleção do Companion Bluetooth foi cancelada.",
      "cancelled",
    );
  }
  return device;
}

async function openConnection(meshCoreModule, transport, bluetoothDevice = null) {
  if (transport === CONNECTION_TRANSPORTS.BLUETOOTH) {
    if (typeof meshCoreModule.WebBleConnection !== "function") {
      throw new MeshCoreAdapterError(
        "Esta versão de meshcore.js não oferece Web Bluetooth.",
        "unsupported-transport",
      );
    }
    return new meshCoreModule.WebBleConnection(bluetoothDevice);
  }

  if (transport === CONNECTION_TRANSPORTS.SERIAL) {
    if (typeof meshCoreModule.WebSerialConnection !== "function") {
      throw new MeshCoreAdapterError(
        "Esta versão de meshcore.js não oferece Web Serial.",
        "unsupported-transport",
      );
    }
    return meshCoreModule.WebSerialConnection.open();
  }

  throw new MeshCoreAdapterError(
    "Transporte de conexão inválido.",
    "invalid-transport",
  );
}

export class MeshCoreAdapter {
  constructor({
    onMessage = () => {},
    onChannelData = () => {},
    onStateChange = () => {},
    onError = () => {},
    connection = null,
    constants = null,
    operationTimeoutMs = OPERATION_TIMEOUT_MS,
    transmissionPacer = null,
    transport = CONNECTION_TRANSPORTS.SERIAL,
  } = {}) {
    this.connection = connection;
    this.constants = constants;
    this.operationTimeoutMs = operationTimeoutMs;
    this.transmissionPacer = transmissionPacer;
    this.transport = transport;
    this.channels = [];
    this.operations = new SerialOperationQueue();
    this.messageDrainPromise = null;
    this.messageDrainRequested = false;
    this.connectionGeneration = 0;
    this.connectionClosingPromise = null;
    this.activeTransmission = null;
    this.onMessage = onMessage;
    this.onChannelData = onChannelData;
    this.onStateChange = onStateChange;
    this.onError = onError;
    this.handleDisconnected = () => this.handleConnectionDisconnected();
    this.handleMessageWaiting = () => {
      this.requestMessageDrain();
    };
  }

  get isConnected() {
    return this.connection !== null;
  }

  requestMessageDrain() {
    if (!this.connection) {
      return Promise.resolve([]);
    }

    this.messageDrainRequested = true;
    if (!this.messageDrainPromise) {
      const connection = this.connection;
      const generation = this.connectionGeneration;
      let drainPromise;
      drainPromise = this.drainRequestedMessages(connection, generation)
        .catch((error) => this.handleOperationError(
          error,
          connection,
          generation,
          "drain-failed",
        ))
        .finally(() => {
          if (this.messageDrainPromise !== drainPromise) {
            return;
          }
          this.messageDrainPromise = null;
          if (this.messageDrainRequested
            && this.connection === connection
            && this.connectionGeneration === generation) {
            this.requestMessageDrain();
          }
        });
      this.messageDrainPromise = drainPromise;
    }
    return this.messageDrainPromise;
  }

  async drainRequestedMessages(connection, generation) {
    while (this.connection === connection
      && this.connectionGeneration === generation
      && this.messageDrainRequested) {
      this.messageDrainRequested = false;
      await this.readMessagesForConnection(connection, generation);
    }
  }

  async connect(transport = this.transport) {
    if (this.connection) {
      return this.connectionDetails();
    }

    if (!Object.values(CONNECTION_TRANSPORTS).includes(transport)) {
      throw new MeshCoreAdapterError(
        "Transporte de conexão inválido.",
        "invalid-transport",
      );
    }
    this.transport = transport;

    if (this.connectionClosingPromise) {
      await this.connectionClosingPromise;
    }

    this.emitState("connecting");
    let connection = null;
    try {
      const bluetoothDevice = transport === CONNECTION_TRANSPORTS.BLUETOOTH
        ? await requestBluetoothDevice()
        : null;
      const meshCoreModule = await loadMeshCoreModule();
      this.constants = meshCoreModule.Constants;
      connection = await openConnection(meshCoreModule, transport, bluetoothDevice);
      if (!connection) {
        throw new MeshCoreAdapterError(
          transport === CONNECTION_TRANSPORTS.BLUETOOTH
            ? "A seleção do Companion Bluetooth foi cancelada."
            : "A seleção da porta USB foi cancelada.",
          "cancelled",
        );
      }

      this.connection = connection;
      this.connectionGeneration += 1;
      connection.on("disconnected", this.handleDisconnected);
      await waitForConnected(connection, transport);
      connection.on(this.constants.PushCodes.MsgWaiting, this.handleMessageWaiting);
      this.emitState("connected");
      return this.connectionDetails();
    } catch (error) {
      if (connection) {
        connection.off("disconnected", this.handleDisconnected);
        if (this.constants?.PushCodes?.MsgWaiting !== undefined) {
          connection.off(this.constants.PushCodes.MsgWaiting, this.handleMessageWaiting);
        }
        try {
          await this.closeConnection(connection);
        } catch {
          // A failed initialization may not have a closable serial port.
        }
      }
      this.connection = null;
      this.channels = [];
      this.connectionGeneration += 1;
      this.operations.close(new MeshCoreAdapterError(
        "A conexão do Companion foi encerrada.",
        "disconnected",
      ));
      this.operations = new SerialOperationQueue();
      this.messageDrainRequested = false;
      this.messageDrainPromise = null;
      this.emitState("error", { error });
      throw error;
    }
  }

  async disconnect() {
    const connection = this.connection;
    if (!connection) {
      this.emitState("disconnected");
      return;
    }

    const transmission = this.activeTransmission;
    transmission?.controller.abort();
    if (this.activeTransmission === transmission) {
      this.activeTransmission = null;
    }
    const oldOperations = this.operations;
    this.connection = null;
    this.channels = [];
    this.connectionGeneration += 1;
    oldOperations.close(new MeshCoreAdapterError(
      "A conexão do Companion foi encerrada.",
      "disconnected",
    ));
    this.operations = new SerialOperationQueue();
    this.messageDrainRequested = false;
    this.messageDrainPromise = null;
    connection.off("disconnected", this.handleDisconnected);
    connection.off(this.constants.PushCodes.MsgWaiting, this.handleMessageWaiting);
    await this.closeConnection(connection);
    this.emitState("disconnected");
  }

  async listChannels() {
    return this.runConnectionOperation(async (connection) => {
      const channels = await withTimeout(
        connection.getChannels(),
        this.operationTimeoutMs,
        "A leitura dos canais demorou mais que o esperado.",
      );

      // Keep only public channel metadata. In particular, do not retain channel secrets.
      this.channels = channels.map((channel) => {
        const channelIdx = normalizeChannelIndex(channel.channelIdx);
        if (channelIdx === null) {
          throw new MeshCoreAdapterError(
            "O Companion retornou um índice de canal inválido.",
            "invalid-channel-response",
          );
        }
        return {
          channelIdx,
          name: channel.name || `Canal ${channelIdx}`,
        };
      });
      return [...this.channels];
    });
  }

  async sendText(channelIdx, text) {
    const normalizedChannelIdx = normalizeChannelIndex(channelIdx);
    if (normalizedChannelIdx === null) {
      throw new MeshCoreAdapterError("Índice de canal inválido.", "invalid-channel");
    }
    if (typeof text !== "string" || text.trim().length === 0) {
      throw new MeshCoreAdapterError("Digite uma mensagem antes de enviar.", "empty-message");
    }

    return this.runConnectionOperation(async (connection) => {
      await withTimeout(
        connection.sendChannelTextMessage(normalizedChannelIdx, text.trim()),
        this.operationTimeoutMs,
        "O Companion não confirmou o envio da mensagem.",
      );
    });
  }

  async setDeviceName(name) {
    let normalizedName;
    try {
      normalizedName = normalizeDeviceName(name);
    } catch (error) {
      throw new MeshCoreAdapterError(error.message, error.code);
    }

    return this.runConnectionOperation(async (connection) => {
      if (typeof connection.setAdvertName !== "function") {
        throw new MeshCoreAdapterError(
          "Esta versão do Companion não oferece alteração do nome.",
          "unsupported-command",
        );
      }
      await withTimeout(
        connection.setAdvertName(normalizedName),
        this.operationTimeoutMs,
        "O Companion não confirmou a alteração do nome.",
      );
      return normalizedName;
    });
  }

  async getFirmwareName() {
    return this.runConnectionOperation(async (connection) => {
      if (typeof connection.getSelfInfo !== "function") {
        throw new MeshCoreAdapterError(
          "Esta versão do Companion não permite ler o nome do aparelho.",
          "unsupported-command",
        );
      }
      const selfInfo = await withTimeout(
        connection.getSelfInfo(),
        this.operationTimeoutMs,
        "A leitura do nome do aparelho demorou mais que o esperado.",
      );
      return typeof selfInfo?.name === "string" ? selfInfo.name.trim() : "";
    });
  }

  async sendBinaryPackets(channelIdx, packets, {
    dataType = MESHCORE_DATA_TYPE_DEV,
    onProgress = () => {},
    onTransmissionState = () => {},
    interPacketDelayMs = IMAGE_PACKET_DELAY_MS,
    pacingStrategy = PACER_STRATEGIES.FIXED,
    pacingConfig = {},
    random = Math.random,
    pacer = null,
    signal = null,
  } = {}) {
    const normalizedChannelIdx = normalizeChannelIndex(channelIdx);
    if (normalizedChannelIdx === null) {
      throw new MeshCoreAdapterError("Índice de canal inválido.", "invalid-channel");
    }
    if (!Number.isInteger(dataType) || dataType < 0 || dataType > 0xffff) {
      throw new MeshCoreAdapterError("Tipo de dados inválido.", "invalid-data-type");
    }
    if (!Array.isArray(packets) || packets.length === 0) {
      throw new MeshCoreAdapterError("Nenhum pacote de imagem foi preparado.", "empty-image");
    }
    if (!Number.isInteger(interPacketDelayMs) || interPacketDelayMs < 0) {
      throw new MeshCoreAdapterError(
        "Intervalo entre pacotes inválido.",
        "invalid-packet-delay",
      );
    }
    const transmissionPacer = pacer || this.transmissionPacer || new TransmissionPacer({
      strategy: pacingStrategy,
      initialDelayMs: interPacketDelayMs,
      minDelayMs: pacingConfig.minDelayMs ?? Math.min(1_000, interPacketDelayMs),
      maxDelayMs: pacingConfig.maxDelayMs ?? Math.max(10_000, interPacketDelayMs),
      ...pacingConfig,
      random,
    });
    const maxPacketBytes = this.transport === CONNECTION_TRANSPORTS.BLUETOOTH
      ? BLE_MAX_MM1_PACKET_BYTES
      : 165;
    if (packets.some((packet) => packet.length > maxPacketBytes)) {
      throw new MeshCoreAdapterError(
        this.transport === CONNECTION_TRANSPORTS.BLUETOOTH
          ? `Um pacote excede o limite de ${BLE_MAX_MM1_PACKET_BYTES} bytes do `
            + `transporte BLE (payload MM1 máximo: ${BLE_MAX_MM1_PAYLOAD_BYTES} bytes).`
          : "Um pacote excede o limite de 165 bytes do MeshCore.",
        "payload-too-large",
      );
    }

    const connection = this.requireConnection();
    if (typeof connection.sendChannelData !== "function") {
      throw new MeshCoreAdapterError(
        "Esta versão do Companion não oferece dados binários de canal.",
        "unsupported-command",
      );
    }

    if (this.activeTransmission) {
      throw new MeshCoreAdapterError(
        "Já existe uma transmissão de imagem em andamento.",
        "transmission-busy",
      );
    }

    const controller = new AbortController();
    const abortExternalSignal = () => controller.abort();
    signal?.addEventListener("abort", abortExternalSignal, { once: true });
    if (signal?.aborted) {
      controller.abort();
    }
    const transmission = {
      controller,
      connection,
      generation: this.connectionGeneration,
      queue: this.operations,
      queued: 0,
      accepted: 0,
      submitted: 0,
      startedAt: Date.now(),
      pacer: transmissionPacer,
    };
    this.activeTransmission = transmission;

    try {
      this.notifyTransmissionCallback(onTransmissionState, {
        state: "submitting",
        queued: 0,
        submitted: 0,
        accepted: 0,
        total: packets.length,
        pacing: transmissionPacer.getDiagnostics(),
      }, "onTransmissionState");

      for (let index = 0; index < packets.length; index += 1) {
        this.assertTransmissionActive(transmission);
        transmission.queued += 1;

        // Only the command occupies the serial queue. The pacing interval is
        // deliberately outside the queue so message drains can run between
        // image packets.
        await transmission.queue.run(async () => {
          this.assertTransmissionActive(transmission);
          transmission.submitted += 1;
          try {
            await this.sendChannelDataCommand(
              connection,
              normalizedChannelIdx,
              dataType,
              packets[index],
            );
          } catch (error) {
            transmissionPacer.recordError(classifyTransmissionSignal(error));
            this.closeQueueOnTimeout(transmission.queue, error);
            throw error;
          }
        });

        transmission.accepted += 1;
        this.notifyTransmissionCallback(onProgress, {
          sent: transmission.accepted,
          queued: transmission.queued,
          submitted: transmission.submitted,
          accepted: transmission.accepted,
          total: packets.length,
        }, "onProgress");
        this.notifyTransmissionCallback(onTransmissionState, {
          state: "accepted-local",
          queued: transmission.queued,
          submitted: transmission.submitted,
          accepted: transmission.accepted,
          total: packets.length,
          fragment: index,
          pacing: transmissionPacer.getDiagnostics(),
        }, "onTransmissionState");

        if (index < packets.length - 1) {
          transmissionPacer.recordSuccess();
          const appliedDelayMs = transmissionPacer.getDelay();
          await wait(appliedDelayMs, controller.signal);
          // Give a pending MsgWaiting drain a chance to enter the queue before
          // submitting the next fragment.
          await Promise.resolve();
          if (this.messageDrainPromise) {
            await this.messageDrainPromise;
          }
        }
      }

      const result = {
        state: "not-confirmed",
        deliveryConfirmed: false,
        queued: transmission.queued,
        submitted: transmission.submitted,
        accepted: transmission.accepted,
        total: packets.length,
        startedAt: transmission.startedAt,
        completedAt: Date.now(),
        pacing: transmissionPacer.getDiagnostics(),
      };
      this.notifyTransmissionCallback(onTransmissionState, result, "onTransmissionState");
      return result;
    } catch (error) {
      let transmissionError = error;
      if (!(error instanceof MeshCoreAdapterError)) {
        transmissionError = new MeshCoreAdapterError(
          "Falha ao transmitir pacote pelo Companion.",
          "transmission-error",
          { cause: error },
        );
      }

      if (transmissionError.code === "timeout") {
        await this.invalidateConnection(connection, transmission.generation);
      }

      if (this.connection !== connection && transmissionError.code === "cancelled") {
        transmissionError = new MeshCoreAdapterError(
          "A conexão do Companion foi encerrada durante a transmissão.",
          "disconnected",
          { cause: transmissionError },
        );
      }
      const state = transmissionError.code === "timeout"
        ? "timeout"
        : this.connection !== connection
          ? "disconnected"
          : transmissionError.code === "cancelled"
            ? "cancelled"
            : "failed";
        this.notifyTransmissionCallback(onTransmissionState, {
          state,
        deliveryConfirmed: false,
        queued: transmission.queued,
        submitted: transmission.submitted,
        accepted: transmission.accepted,
          total: packets.length,
          error: transmissionError,
        }, "onTransmissionState");
      throw transmissionError;
    } finally {
      signal?.removeEventListener("abort", abortExternalSignal);
      if (this.activeTransmission === transmission) {
        this.activeTransmission = null;
      }
    }
  }

  notifyTransmissionCallback(callback, payload, callbackName) {
    try {
      callback(payload);
    } catch (error) {
      this.notifyObserver(
        this.onError,
        new MeshCoreAdapterError(
          `O callback ${callbackName} lançou uma exceção.`,
          "callback-error",
          { callbackName, cause: error },
        ),
        "onError",
      );
    }
  }

  notifyObserver(callback, payload, callbackName) {
    try {
      callback(payload);
    } catch {
      // Observability callbacks must not corrupt the serial transport.
    }
  }

  runConnectionOperation(operation) {
    const connection = this.requireConnection();
    const generation = this.connectionGeneration;
    const queue = this.operations;
    return queue.run(async () => {
      this.assertConnectionActive(connection, generation);
      try {
        return await operation(connection);
      } catch (error) {
        await this.handleSerialOperationError(error, connection, generation, queue);
        throw error;
      }
    });
  }

  async handleSerialOperationError(error, connection, generation, queue) {
    if (error?.code !== "timeout") {
      return;
    }
    queue.close(error);
    await this.invalidateConnection(connection, generation);
  }

  closeQueueOnTimeout(queue, error) {
    if (error?.code === "timeout") {
      queue.close(error);
    }
  }

  assertConnectionActive(connection, generation) {
    if (this.connection !== connection || this.connectionGeneration !== generation) {
      throw new MeshCoreAdapterError(
        "A operação pertence a uma conexão anterior.",
        "disconnected",
      );
    }
  }

  async sendChannelDataCommand(connection, channelIdx, dataType, packet) {
    let companionCode = null;
    const onCompanionError = ({ errCode }) => {
      companionCode = Number.isInteger(errCode) ? errCode : null;
    };
    connection.on(this.constants.ResponseCodes.Err, onCompanionError);

    try {
      await withTimeout(
        connection.sendChannelData(
          channelIdx,
          FLOOD_PATH_LENGTH,
          new Uint8Array(),
          dataType,
          new Uint8Array(packet),
        ),
        this.operationTimeoutMs,
        "O Companion não confirmou a aceitação do pacote de imagem.",
      );
    } catch (error) {
      if (companionCode !== null) {
        throw new MeshCoreAdapterError(
          `O Companion rejeitou o pacote de imagem (código ${companionCode}).`,
          "companion-error",
          { companionCode, cause: error },
        );
      }
      throw error;
    } finally {
      connection.off(this.constants.ResponseCodes.Err, onCompanionError);
    }
  }

  assertTransmissionActive(transmission) {
    if (this.connection !== transmission.connection
      || this.connectionGeneration !== transmission.generation) {
      throw new MeshCoreAdapterError(
        "A conexão do Companion foi encerrada durante a transmissão.",
        "disconnected",
      );
    }
    if (transmission.controller.signal.aborted) {
      throw new MeshCoreAdapterError("A transmissão foi cancelada.", "cancelled");
    }
  }

  cancelTransmission() {
    if (!this.activeTransmission) {
      return false;
    }
    this.activeTransmission.controller.abort();
    return true;
  }

  async invalidateConnection(connection, generation = this.connectionGeneration) {
    if (this.connection !== connection || this.connectionGeneration !== generation) {
      return;
    }
    const transmission = this.activeTransmission;
    transmission?.controller.abort();
    if (this.activeTransmission === transmission) {
      this.activeTransmission = null;
    }
    const oldOperations = this.operations;
    this.connection = null;
    this.channels = [];
    this.connectionGeneration += 1;
    oldOperations.close(new MeshCoreAdapterError(
      "A conexão do Companion expirou.",
      "timeout",
    ));
    this.operations = new SerialOperationQueue();
    this.messageDrainRequested = false;
    this.messageDrainPromise = null;
    connection.off("disconnected", this.handleDisconnected);
    connection.off(this.constants.PushCodes.MsgWaiting, this.handleMessageWaiting);
    await this.closeConnection(connection);
    this.emitState("error");
  }

  async closeConnection(connection) {
    const closePromise = Promise.resolve()
      .then(() => connection.close())
      .catch(() => {
        // The connection is already considered unusable after close was tried.
      });
    this.connectionClosingPromise = closePromise;
    try {
      await closePromise;
    } finally {
      if (this.connectionClosingPromise === closePromise) {
        this.connectionClosingPromise = null;
      }
    }
  }

  async readMessages() {
    const connection = this.requireConnection();
    const generation = this.connectionGeneration;
    return this.readMessagesForConnection(connection, generation);
  }

  async readMessagesForConnection(connection, generation) {
    const queue = this.operations;
    return queue.run(async () => {
      this.assertConnectionActive(connection, generation);
      let waitingMessages;
      try {
        waitingMessages = await withTimeout(
          connection.getWaitingMessages(),
          this.operationTimeoutMs,
          "A leitura das mensagens pendentes demorou mais que o esperado.",
        );
      } catch (error) {
        await this.handleSerialOperationError(error, connection, generation, queue);
        throw error;
      }
      const channelMessages = [];
      for (const waitingMessage of waitingMessages) {
        if (waitingMessage?.channelData) {
          const channelData = waitingMessage.channelData;
          this.notifyObserver(this.onChannelData, {
            channelIdx: normalizeChannelIndex(channelData.channelIdx),
            dataType: channelData.dataType,
            data: new Uint8Array(channelData.data),
            pathLen: channelData.pathLen,
            snr: channelData.snr,
          }, "onChannelData");
          continue;
        }
        if (!waitingMessage?.channelMessage) {
          continue;
        }
        const message = {
          channelIdx: waitingMessage.channelMessage.channelIdx,
          text: waitingMessage.channelMessage.text,
          senderTimestamp: waitingMessage.channelMessage.senderTimestamp,
          snr: waitingMessage.channelMessage.snr,
          pathLen: waitingMessage.channelMessage.pathLen,
        };
        channelMessages.push(message);
        this.notifyObserver(this.onMessage, message, "onMessage");
      }
      return channelMessages;
    });
  }

  connectionDetails() {
    if (this.transport === CONNECTION_TRANSPORTS.BLUETOOTH) {
      return {
        deviceName: this.connection?.bleDevice?.name
          ? `Companion Bluetooth (${this.connection.bleDevice.name})`
          : "Companion Bluetooth",
        transport: CONNECTION_TRANSPORTS.BLUETOOTH,
        libraryVersion: MESHCORE_JS_VERSION,
      };
    }

    const info = this.connection?.serialPort?.getInfo?.() || {};
    const identifiers = [];
    if (Number.isInteger(info.usbVendorId)) {
      identifiers.push(`VID 0x${info.usbVendorId.toString(16).padStart(4, "0")}`);
    }
    if (Number.isInteger(info.usbProductId)) {
      identifiers.push(`PID 0x${info.usbProductId.toString(16).padStart(4, "0")}`);
    }
    return {
      deviceName: identifiers.length
        ? `Companion USB/Serial (${identifiers.join(", ")})`
        : "Companion USB/Serial",
      transport: CONNECTION_TRANSPORTS.SERIAL,
      libraryVersion: MESHCORE_JS_VERSION,
    };
  }

  requireConnection() {
    if (!this.connection) {
      throw new MeshCoreAdapterError("Conecte um Companion antes de continuar.", "not-connected");
    }
    return this.connection;
  }

  handleConnectionDisconnected() {
    if (!this.connection) {
      return;
    }
    const transmission = this.activeTransmission;
    transmission?.controller.abort();
    if (this.activeTransmission === transmission) {
      this.activeTransmission = null;
    }
    const oldOperations = this.operations;
    this.connection = null;
    this.channels = [];
    this.connectionGeneration += 1;
    oldOperations.close(new MeshCoreAdapterError(
      "A conexão do Companion foi encerrada.",
      "disconnected",
    ));
    this.operations = new SerialOperationQueue();
    this.messageDrainRequested = false;
    this.messageDrainPromise = null;
    this.emitState("disconnected");
  }

  handleOperationError(
    error,
    connection = this.connection,
    generation = this.connectionGeneration,
    signal = null,
  ) {
    this.notifyObserver(this.onError, error, "onError");
    if (this.activeTransmission?.connection === connection
      && this.activeTransmission.generation === generation) {
      this.activeTransmission.pacer.recordError(signal || classifyTransmissionSignal(error));
    }
    if (error?.code === "timeout"
      && this.connection === connection
      && this.connectionGeneration === generation) {
      void this.invalidateConnection(connection, generation);
    }
  }

  emitState(status, extra = {}) {
    this.notifyObserver(this.onStateChange, {
      status,
      deviceName: this.connectionDetails().deviceName,
      ...extra,
    }, "onStateChange");
  }
}

// Keep the old export name for callers from the USB/serial-only PoC.
export { MeshCoreAdapter as MeshCoreSerialAdapter };
