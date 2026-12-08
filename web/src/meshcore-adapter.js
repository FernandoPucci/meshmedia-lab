import { SerialOperationQueue } from "./serial-operation-queue.js";
import { normalizeDeviceName } from "./device-name.js";
import { normalizeChannelIndex } from "./channel-reference.js";

const MESHCORE_JS_VERSION = "1.15.1";
const MESHCORE_MODULE_URL =
  "https://cdn.jsdelivr.net/npm/@liamcottle/meshcore.js@1.15.1/src/index.js";
const CONNECT_TIMEOUT_MS = 15_000;
const OPERATION_TIMEOUT_MS = 12_000;
const FLOOD_PATH_LENGTH = 0xff;
export const MESHCORE_DATA_TYPE_DEV = 0xffff;
export const IMAGE_PACKET_DELAY_MS = 2_000;

const { Constants, WebSerialConnection } = await import(MESHCORE_MODULE_URL);

export { MESHCORE_JS_VERSION, MESHCORE_MODULE_URL };

export class MeshCoreAdapterError extends Error {
  constructor(message, code = "adapter-error") {
    super(message);
    this.name = "MeshCoreAdapterError";
    this.code = code;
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

function wait(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function waitForConnected(connection) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      finish(
        new MeshCoreAdapterError(
          "O Companion não concluiu a inicialização USB/serial no tempo esperado.",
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

export class MeshCoreSerialAdapter {
  constructor({
    onMessage = () => {},
    onChannelData = () => {},
    onStateChange = () => {},
    onError = () => {},
  } = {}) {
    this.connection = null;
    this.channels = [];
    this.operations = new SerialOperationQueue();
    this.messageDrainPromise = null;
    this.messageDrainRequested = false;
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
    this.messageDrainRequested = true;
    if (!this.messageDrainPromise) {
      this.messageDrainPromise = this.drainRequestedMessages()
        .catch((error) => this.handleOperationError(error))
        .finally(() => {
          this.messageDrainPromise = null;
          if (this.messageDrainRequested && this.connection) {
            this.requestMessageDrain();
          }
        });
    }
    return this.messageDrainPromise;
  }

  async drainRequestedMessages() {
    while (this.connection && this.messageDrainRequested) {
      this.messageDrainRequested = false;
      await this.readMessages();
    }
  }

  async connect() {
    if (this.connection) {
      return this.connectionDetails();
    }

    this.emitState("connecting");
    let connection = null;
    try {
      connection = await WebSerialConnection.open();
      if (!connection) {
        throw new MeshCoreAdapterError(
          "A seleção da porta USB foi cancelada.",
          "cancelled",
        );
      }

      this.connection = connection;
      connection.on("disconnected", this.handleDisconnected);
      await waitForConnected(connection);
      connection.on(Constants.PushCodes.MsgWaiting, this.handleMessageWaiting);
      this.emitState("connected");
      return this.connectionDetails();
    } catch (error) {
      if (connection) {
        connection.off("disconnected", this.handleDisconnected);
        connection.off(Constants.PushCodes.MsgWaiting, this.handleMessageWaiting);
        try {
          await connection.close();
        } catch {
          // A failed initialization may not have a closable serial port.
        }
      }
      this.connection = null;
      this.channels = [];
      this.operations = new SerialOperationQueue();
      this.messageDrainRequested = false;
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

    this.connection = null;
    this.channels = [];
    this.operations = new SerialOperationQueue();
    this.messageDrainRequested = false;
    connection.off("disconnected", this.handleDisconnected);
    connection.off(Constants.PushCodes.MsgWaiting, this.handleMessageWaiting);
    try {
      await connection.close();
    } finally {
      this.emitState("disconnected");
    }
  }

  async listChannels() {
    return this.operations.run(async () => {
      const connection = this.requireConnection();
      const channels = await withTimeout(
        connection.getChannels(),
        OPERATION_TIMEOUT_MS,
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

    return this.operations.run(async () => {
      const connection = this.requireConnection();
      await withTimeout(
        connection.sendChannelTextMessage(normalizedChannelIdx, text.trim()),
        OPERATION_TIMEOUT_MS,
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

    return this.operations.run(async () => {
      const connection = this.requireConnection();
      if (typeof connection.setAdvertName !== "function") {
        throw new MeshCoreAdapterError(
          "Esta versão do Companion não oferece alteração do nome.",
          "unsupported-command",
        );
      }
      await withTimeout(
        connection.setAdvertName(normalizedName),
        OPERATION_TIMEOUT_MS,
        "O Companion não confirmou a alteração do nome.",
      );
      return normalizedName;
    });
  }

  async getFirmwareName() {
    return this.operations.run(async () => {
      const connection = this.requireConnection();
      if (typeof connection.getSelfInfo !== "function") {
        throw new MeshCoreAdapterError(
          "Esta versão do Companion não permite ler o nome do aparelho.",
          "unsupported-command",
        );
      }
      const selfInfo = await withTimeout(
        connection.getSelfInfo(),
        OPERATION_TIMEOUT_MS,
        "A leitura do nome do aparelho demorou mais que o esperado.",
      );
      return typeof selfInfo?.name === "string" ? selfInfo.name.trim() : "";
    });
  }

  async sendBinaryPackets(channelIdx, packets, {
    dataType = MESHCORE_DATA_TYPE_DEV,
    onProgress = () => {},
    interPacketDelayMs = IMAGE_PACKET_DELAY_MS,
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
    if (packets.some((packet) => packet.length > 165)) {
      throw new MeshCoreAdapterError(
        "Um pacote excede o limite de 165 bytes do MeshCore.",
        "payload-too-large",
      );
    }

    return this.operations.run(async () => {
      const connection = this.requireConnection();
      if (typeof connection.sendChannelData !== "function") {
        throw new MeshCoreAdapterError(
          "Esta versão do Companion não oferece dados binários de canal.",
          "unsupported-command",
        );
      }

      for (let index = 0; index < packets.length; index += 1) {
        await withTimeout(
          connection.sendChannelData(
            normalizedChannelIdx,
            FLOOD_PATH_LENGTH,
            new Uint8Array(),
            dataType,
            new Uint8Array(packets[index]),
          ),
          OPERATION_TIMEOUT_MS,
          "O Companion não confirmou o envio do pacote de imagem.",
        );
        onProgress({
          sent: index + 1,
          total: packets.length,
        });
        if (index < packets.length - 1) {
          await wait(interPacketDelayMs);
        }
      }

      return packets.length;
    });
  }

  async readMessages() {
    return this.operations.run(async () => {
      const connection = this.requireConnection();
      const waitingMessages = await withTimeout(
        connection.getWaitingMessages(),
        OPERATION_TIMEOUT_MS,
        "A leitura das mensagens pendentes demorou mais que o esperado.",
      );
      const channelMessages = [];
      for (const waitingMessage of waitingMessages) {
        if (waitingMessage?.channelData) {
          const channelData = waitingMessage.channelData;
          this.onChannelData({
            channelIdx: normalizeChannelIndex(channelData.channelIdx),
            dataType: channelData.dataType,
            data: new Uint8Array(channelData.data),
            pathLen: channelData.pathLen,
            snr: channelData.snr,
          });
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
        this.onMessage(message);
      }
      return channelMessages;
    });
  }

  connectionDetails() {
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
    this.connection = null;
    this.channels = [];
    this.operations = new SerialOperationQueue();
    this.messageDrainRequested = false;
    this.emitState("disconnected");
  }

  handleOperationError(error) {
    this.onError(error);
  }

  emitState(status, extra = {}) {
    this.onStateChange({
      status,
      deviceName: this.connectionDetails().deviceName,
      ...extra,
    });
  }
}
