import {
  detectWebConnectionSupport,
  formatConnectionError,
} from "./support.js";
import {
  decodePackets,
  decodePartialPackets,
  inspectPacket,
  prepareAvifTiledTransmission,
  prepareEncodedTransmission,
  prepareTransmission,
} from "./pyodide-codec.js";
import { decodeAvif, encodeAvif } from "./avif-browser.js";
import {
  findChannelByIndex,
  normalizeChannelIndex,
} from "./channel-reference.js";
import {
  createIncomingImageSession,
  getIncomingImagePackets,
  getMissingIncomingImageFragments,
  recordIncomingImagePacket,
} from "./incoming-image-session.js";
import { DELIVERY_STATES } from "./meshcore-delivery.js";

const elements = {
  supportBadge: document.querySelector("#support-badge"),
  supportStatus: document.querySelector("#support-status"),
  connectButton: document.querySelector("#connect-button"),
  disconnectButton: document.querySelector("#disconnect-button"),
  connectionTransport: document.querySelector("#connection-transport"),
  connectionBadge: document.querySelector("#connection-badge"),
  connectionStatus: document.querySelector("#connection-status"),
  deviceName: document.querySelector("#device-name"),
  firmwareNameDisplay: document.querySelector("#firmware-name-display"),
  userNameForm: document.querySelector("#user-name-form"),
  userNameInput: document.querySelector("#user-name-input"),
  userNameSaveButton: document.querySelector("#user-name-save-button"),
  userNameStatus: document.querySelector("#user-name-status"),
  refreshChannelsButton: document.querySelector("#refresh-channels-button"),
  channelSelect: document.querySelector("#channel-select"),
  channelStatus: document.querySelector("#channel-status"),
  imageForm: document.querySelector("#image-form"),
  imageInput: document.querySelector("#image-input"),
  imagePreview: document.querySelector("#image-preview"),
  imageCodec: document.querySelector("#image-codec"),
  imageWidth: document.querySelector("#image-width"),
  imageHeight: document.querySelector("#image-height"),
  imageLevels: document.querySelector("#image-levels"),
  imageQuality: document.querySelector("#image-quality"),
  imagePayload: document.querySelector("#image-payload"),
  imageTransmissionMode: document.querySelector("#image-transmission-mode"),
  prepareImageButton: document.querySelector("#prepare-image-button"),
  sendImageButton: document.querySelector("#send-image-button"),
  cancelImageButton: document.querySelector("#cancel-image-button"),
  imageStatus: document.querySelector("#image-status"),
  imageEncodedBytes: document.querySelector("#image-encoded-bytes"),
  imageMessageCount: document.querySelector("#image-message-count"),
  imagePacketBytes: document.querySelector("#image-packet-bytes"),
  imagePayloadLimit: document.querySelector("#image-payload-limit"),
  imageOverheadBytes: document.querySelector("#image-overhead-bytes"),
  imagePayloadOccupancy: document.querySelector("#image-payload-occupancy"),
  imageTileCount: document.querySelector("#image-tile-count"),
  imageIdDisplay: document.querySelector("#image-id-display"),
  imageProgressBar: document.querySelector("#image-progress-bar"),
  imageProgressLabel: document.querySelector("#image-progress-label"),
  imageDeliveryStatus: document.querySelector("#image-delivery-status"),
  imageAckStatus: document.querySelector("#image-ack-status"),
  imageAckElapsed: document.querySelector("#image-ack-elapsed"),
  receivedImageCanvas: document.querySelector("#received-image-canvas"),
  improveReceivedImageButton: document.querySelector("#improve-received-image-button"),
  saveReceivedImageButton: document.querySelector("#save-received-image-button"),
  receivedImageStatus: document.querySelector("#received-image-status"),
  receivedImageMetadata: document.querySelector("#received-image-metadata"),
  receivedImageId: document.querySelector("#received-image-id"),
  receivedImageChannel: document.querySelector("#received-image-channel"),
  receivedImageCodec: document.querySelector("#received-image-codec"),
  receivedImageResolution: document.querySelector("#received-image-resolution"),
  receivedImageLevels: document.querySelector("#received-image-levels"),
  receivedImageProtocol: document.querySelector("#received-image-protocol"),
  receivedImageMediaType: document.querySelector("#received-image-media-type"),
  receivedImageDataType: document.querySelector("#received-image-data-type"),
  receivedImageFlags: document.querySelector("#received-image-flags"),
  receivedImagePayload: document.querySelector("#received-image-payload"),
  receivedImageFragments: document.querySelector("#received-image-fragments"),
  receivedImageTiles: document.querySelector("#received-image-tiles"),
  receivedImageFirstPacket: document.querySelector("#received-image-first-packet"),
  receivedImageFirstFragment: document.querySelector("#received-image-first-fragment"),
  receivedImageLastPacket: document.querySelector("#received-image-last-packet"),
  receivedImagePathHashes: document.querySelector("#received-image-path-hashes"),
  messageForm: document.querySelector("#message-form"),
  messageInput: document.querySelector("#message-input"),
  sendButton: document.querySelector("#send-button"),
  receiveButton: document.querySelector("#receive-button"),
  messageStatus: document.querySelector("#message-status"),
  receivedMessage: document.querySelector("#received-message"),
  receivedMeta: document.querySelector("#received-meta"),
  activityLog: document.querySelector("#activity-log"),
};

const MESHCORE_DATA_TYPE_DEV = 0xffff;
const INCOMING_IMAGE_IDLE_TIMEOUT_MS = 15_000;
const MM1_HEADER_BYTES = 19;
const MM1_CRC_BYTES = 2;
const BLE_MAX_MM1_PACKET_BYTES = 164;
const BLE_MAX_MM1_PAYLOAD_BYTES =
  BLE_MAX_MM1_PACKET_BYTES - MM1_HEADER_BYTES - MM1_CRC_BYTES;
const CODEC_LABELS = {
  1: "Grayscale packed",
  2: "RGB332",
  3: "AVIF",
};
const MEDIA_TYPE_LABELS = {
  1: "Imagem",
};
const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "medium",
});
const support = detectWebConnectionSupport();
let adapter = null;
const adapterModulePromise = import("./meshcore-adapter.js");
void adapterModulePromise
  .then((module) => module.preloadMeshCoreModule?.())
  .catch(() => {
    // A later connection attempt retries the CDN import if preloading failed.
  });
let channels = [];
let connectionState = "disconnected";
let savingUserName = false;
let sourceImage = null;
let preparedImage = null;
let preparingImage = false;
let sendingImage = false;
const incomingImageSessions = new Map();
let incomingImageQueue = Promise.resolve();

function selectedTransport() {
  return elements.connectionTransport.value || "serial";
}

function formatAppError(error) {
  return formatConnectionError(error, adapter?.transport || selectedTransport());
}

function configureImagePayloadOptions() {
  const bleSelected = selectedTransport() === "bluetooth";
  const largestOption = elements.imagePayload.querySelector("option[value='144']");
  if (largestOption) {
    largestOption.disabled = bleSelected;
  }
  if (bleSelected && Number(elements.imagePayload.value) > BLE_MAX_MM1_PAYLOAD_BYTES) {
    elements.imagePayload.value = String(BLE_MAX_MM1_PAYLOAD_BYTES);
  }
}

function validateIncomingMm1Packet(rawPacket) {
  if (!rawPacket || rawPacket.length < MM1_HEADER_BYTES + MM1_CRC_BYTES) {
    throw new Error(
      `Pacote MM1 truncado no transporte: ${rawPacket?.length || 0} bytes recebidos; `
      + `o mínimo é ${MM1_HEADER_BYTES + MM1_CRC_BYTES}.`,
    );
  }
  const declaredPayloadLength = rawPacket[18];
  const expectedLength =
    MM1_HEADER_BYTES + declaredPayloadLength + MM1_CRC_BYTES;
  if (rawPacket.length !== expectedLength) {
    const transport = selectedTransport() === "bluetooth" ? "Bluetooth" : "Companion";
    throw new Error(
      `Pacote MM1 truncado no ${transport}: ${rawPacket.length} bytes recebidos, `
      + `${expectedLength} esperados (payload declarado: ${declaredPayloadLength}). `
      + (transport === "Bluetooth"
        ? `Use payload MM1 de até ${BLE_MAX_MM1_PAYLOAD_BYTES} bytes.`
        : "Verifique o transporte e o pacote recebido."),
    );
  }
}

function setBadge(element, label, variant = "neutral") {
  element.textContent = label;
  element.className = `badge badge-${variant}`;
}

function formatDateTime(value) {
  return DATE_TIME_FORMATTER.format(value);
}

function formatHex(value, width = 4) {
  return Number.isInteger(value)
    ? `0x${value.toString(16).padStart(width, "0")}`
    : "—";
}

function addActivity(message, occurredAt = new Date()) {
  const item = document.createElement("li");
  const timestamp = document.createElement("time");
  timestamp.dateTime = occurredAt.toISOString();
  timestamp.textContent = formatDateTime(occurredAt);
  const details = document.createElement("span");
  details.textContent = message;
  item.append(timestamp, details);
  elements.activityLog.append(item);
  while (elements.activityLog.children.length > 40) {
    elements.activityLog.firstElementChild.remove();
  }
  elements.activityLog.scrollTop = elements.activityLog.scrollHeight;
}

function setFirmwareName(name) {
  elements.firmwareNameDisplay.textContent = name || "Nome não configurado";
}

function setImageStatus(message) {
  elements.imageStatus.textContent = message;
}

function resetEstimate() {
  elements.imageEncodedBytes.textContent = "—";
  elements.imageMessageCount.textContent = "—";
  elements.imagePacketBytes.textContent = "—";
  elements.imageIdDisplay.textContent = "—";
  elements.imageProgressBar.max = 1;
  elements.imageProgressBar.value = 0;
  elements.imageProgressLabel.textContent = "0/0";
}

function setImageProgress(sent, total) {
  const safeTotal = Math.max(0, total);
  const percentage = safeTotal ? Math.round((sent / safeTotal) * 100) : 0;
  elements.imageProgressBar.max = safeTotal || 1;
  elements.imageProgressBar.value = Math.min(sent, safeTotal);
  elements.imageProgressLabel.textContent = `${sent}/${safeTotal} (${percentage}%)`;
}

function handleImageTransmissionState(state) {
  if (state.state === "submitting") {
    setImageStatus("Enviando fragmentos…");
    elements.imageDeliveryStatus.textContent = "Enviando";
    elements.imageAckStatus.textContent = "Não disponível nesta transmissão";
    elements.imageAckElapsed.textContent = "—";
  } else if (state.state === DELIVERY_STATES.ACCEPTED_LOCAL) {
    elements.imageDeliveryStatus.textContent = "Aceito pelo Companion";
    elements.imageAckStatus.textContent = "ACK de destino não disponível para GRP_DATA";
  } else if (state.state === DELIVERY_STATES.NOT_CONFIRMED) {
    setImageStatus(
      `Todos os ${state.accepted}/${state.total} fragmentos foram aceitos pelo Companion; `
      + "a entrega ao destinatário não foi confirmada.",
    );
    elements.imageDeliveryStatus.textContent = "Entrega não confirmada";
    elements.imageAckStatus.textContent = "ACK de destino não disponível para GRP_DATA";
    elements.imageAckElapsed.textContent = "—";
  } else if (state.state === "cancelled") {
    setImageStatus(
      `Transmissão cancelada após ${state.accepted}/${state.total} fragmentos aceitos.`,
    );
    elements.imageDeliveryStatus.textContent = "Falha / cancelamento";
  } else if (state.state === "disconnected") {
    setImageStatus("Transmissão interrompida: o Companion foi desconectado.");
    elements.imageDeliveryStatus.textContent = "Falha / desconexão";
  } else if (state.state === "failed" || state.state === "timeout") {
    setImageStatus(
      `Transmissão falhou após ${state.accepted}/${state.total} fragmentos aceitos.`,
    );
    elements.imageDeliveryStatus.textContent = "Falha / timeout";
  }
}

function displayReceivedImageMetadata(session) {
  const metadata = session.metadata;
  elements.receivedImageId.textContent = String(session.imageId);
  elements.receivedImageChannel.textContent = String(session.channelIdx);
  elements.receivedImageCodec.textContent =
    CODEC_LABELS[metadata.codec] || `Codec ${formatHex(metadata.codec, 2)}`;
  elements.receivedImageResolution.textContent =
    `${metadata.width} × ${metadata.height}`;
  elements.receivedImageLevels.textContent =
    metadata.codec === 3
      ? "Não aplicável (AVIF)"
      : metadata.levels === 0
        ? "Não aplicável (RGB332)"
        : String(metadata.levels);
  elements.receivedImageProtocol.textContent = String(metadata.version);
  elements.receivedImageMediaType.textContent =
    MEDIA_TYPE_LABELS[metadata.media_type]
    || `Tipo ${formatHex(metadata.media_type, 2)}`;
  elements.receivedImageDataType.textContent = formatHex(session.dataType);
  elements.receivedImageFlags.textContent = formatHex(session.firstPacket.flags, 2);
  elements.receivedImagePayload.textContent =
    `${session.firstPacket.payloadLength} bytes`;
  elements.receivedImageFragments.textContent =
    `${session.packets.size}/${session.total}`;
  elements.receivedImageTiles.textContent = session.tiled ? "0/?" : "N/A";
  elements.receivedImageFirstPacket.textContent =
    formatDateTime(session.firstReceivedAt);
  elements.receivedImageFirstFragment.textContent = session.firstFragmentReceivedAt
    ? formatDateTime(session.firstFragmentReceivedAt)
    : "Ainda não recebido";
  elements.receivedImageLastPacket.textContent =
    formatDateTime(session.lastReceivedAt);
  elements.receivedImagePathHashes.textContent = session.pathInfo.reliable
    ? String(session.pathInfo.pathHashCount)
    : "não informado";
  elements.receivedImageMetadata.hidden = false;
}

function updateReceivedImageProgress(session, suffix = "") {
  displayReceivedImageMetadata(session);
  const missing = getMissingIncomingImageFragments(session);
  const missingText = missing.length
    ? `; faltam ${missing.length} (${missing.slice(0, 8).join(", ")}${missing.length > 8 ? "…" : ""})`
    : "";
  elements.receivedImageStatus.textContent =
    `Recebendo imagem ${session.imageId}: ${session.packets.size}/${session.total} mensagem(ns)${missingText}${suffix}`;
}

function clearIncomingImageTimeout(session) {
  if (session.timeoutId !== undefined) {
    clearTimeout(session.timeoutId);
    session.timeoutId = undefined;
  }
}

function armIncomingImageTimeout(key, session) {
  clearIncomingImageTimeout(session);
  session.timeoutId = setTimeout(() => {
    if (
      incomingImageSessions.get(key) !== session
      || session.packets.size >= session.total
    ) {
      return;
    }
    session.quarantined = true;
    const missing = getMissingIncomingImageFragments(session);
    updateReceivedImageProgress(session, " — sem novos pacotes; recepção incompleta.");
    addActivity(
      `Recepção da imagem ${session.imageId} inativa; faltam ${missing.length} fragmento(s): ${missing.join(", ")}.`,
    );
    incomingImageQueue = incomingImageQueue
      .then(() => showPartialIncomingImage(key, session))
      .catch((error) => {
        const message = formatAppError(error);
        elements.receivedImageStatus.textContent =
          `Recepção incompleta; não foi possível gerar a prévia: ${message}`;
        addActivity(
          `Falha ao gerar prévia parcial da imagem ${session.imageId}: ${message}`,
        );
      });
  }, INCOMING_IMAGE_IDLE_TIMEOUT_MS);
}

async function showPartialIncomingImage(key, session) {
  if (
    incomingImageSessions.get(key) !== session
    || session.packets.size >= session.total
    || session.partialPreviewShown
  ) {
    return;
  }

  const result = await decodePartialPackets(
    getIncomingImagePackets(session),
    handleIncomingRuntimeStatus,
  );
  if (!result.pixels) {
    elements.receivedImageStatus.textContent =
      `Recepção incompleta; não foi possível gerar uma prévia parcial: ${result.reason || "dados insuficientes"}.`;
    addActivity(
      `Prévia parcial da imagem ${session.imageId} indisponível: ${result.reason || "dados insuficientes"}.`,
    );
    return;
  }

  session.partialPreviewShown = true;
  displayReceivedImageMetadata(session);
  drawPixels(elements.receivedImageCanvas, result.pixels);
  const missing = getMissingIncomingImageFragments(session);
  elements.receivedImageStatus.textContent =
    `Prévia parcial da imagem ${session.imageId}: `
    + `${session.packets.size}/${session.total} mensagem(ns); `
    + `faltam ${missing.length} (${missing.slice(0, 8).join(", ")}${missing.length > 8 ? "…" : ""}). `
    + "Áreas sem dados aparecem em preto.";
  addActivity(
    `Prévia parcial da imagem ${session.imageId} exibida; `
    + `faltam ${missing.length} fragmento(s).`,
  );
}

function updateImageParameterControls() {
  const rgb332 = elements.imageCodec.value === "rgb332";
  const avif = elements.imageCodec.value === "avif";
  const maxDimension = 256;
  const normalizeDimension = (value) =>
    Math.min(maxDimension, Math.max(1, Math.round(Number(value) || 32)));
  elements.imageWidth.max = String(maxDimension);
  elements.imageHeight.max = String(maxDimension);
  elements.imageWidth.value = String(normalizeDimension(elements.imageWidth.value));
  elements.imageHeight.value = String(normalizeDimension(elements.imageHeight.value));
  elements.imageLevels.disabled = rgb332 || avif;
  elements.imageQuality.disabled = !avif;
  if (avif && !["legacy", "avif-tiled"].includes(elements.imageTransmissionMode.value)) {
    elements.imageTransmissionMode.value = "legacy";
  } else if (!avif && elements.imageTransmissionMode.value === "avif-tiled") {
    elements.imageTransmissionMode.value = "tiled";
  }
  for (const option of elements.imageTransmissionMode.options) {
    option.disabled = avif && !["legacy", "avif-tiled"].includes(option.value);
  }
}

function invalidatePreparedImage() {
  preparedImage = null;
  resetEstimate();
  updateControls();
}

function imageLuma(red, green, blue) {
  return Math.round((299 * red + 587 * green + 114 * blue) / 1000);
}

function drawPixels(canvas, pixels) {
  if (!pixels?.length || !pixels[0]?.length) {
    canvas.hidden = true;
    return;
  }
  const height = pixels.length;
  const width = pixels[0].length;
  const imageData = new ImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = pixels[y][x];
      const offset = (y * width + x) * 4;
      const red = Array.isArray(pixel) ? pixel[0] : pixel;
      const green = Array.isArray(pixel) ? pixel[1] : pixel;
      const blue = Array.isArray(pixel) ? pixel[2] : pixel;
      imageData.data[offset] = red;
      imageData.data[offset + 1] = green;
      imageData.data[offset + 2] = blue;
      imageData.data[offset + 3] = 255;
    }
  }
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").putImageData(imageData, 0, 0);
  canvas.hidden = false;
  if (canvas === elements.receivedImageCanvas) {
    elements.improveReceivedImageButton.disabled = false;
    elements.saveReceivedImageButton.disabled = false;
  }
}

function drawTilePixels(canvas, pixels, x, y) {
  const width = pixels[0]?.length || 0;
  const height = pixels.length;
  if (!width || !height) {
    return;
  }
  const imageData = new ImageData(width, height);
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const pixel = pixels[row][column];
      const offset = (row * width + column) * 4;
      imageData.data[offset] = pixel[0];
      imageData.data[offset + 1] = pixel[1];
      imageData.data[offset + 2] = pixel[2];
      imageData.data[offset + 3] = 255;
    }
  }
  canvas.getContext("2d").putImageData(imageData, x, y);
  canvas.hidden = false;
}

function improveReceivedImage() {
  const canvas = elements.receivedImageCanvas;
  if (canvas.hidden || !canvas.width || !canvas.height) {
    return;
  }
  const source = document.createElement("canvas");
  source.width = canvas.width;
  source.height = canvas.height;
  source.getContext("2d").drawImage(canvas, 0, 0);
  const scale = 4;
  canvas.width = source.width * scale;
  canvas.height = source.height * scale;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  elements.receivedImageStatus.textContent =
    "Imagem melhorada localmente com suavização; os dados MM1 não foram alterados.";
}

function saveReceivedImage() {
  const canvas = elements.receivedImageCanvas;
  if (canvas.hidden || !canvas.width || !canvas.height) {
    return;
  }
  canvas.toBlob((blob) => {
    if (!blob) {
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "meshmedia-received.png";
    link.click();
    URL.revokeObjectURL(url);
  }, "image/png");
}

async function loadSourceImage(file) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Não foi possível abrir a imagem."));
      element.src = objectUrl;
    });
    const maxSourceDimension = 512;
    const scale = Math.min(
      1,
      maxSourceDimension / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, width, height);
    const rgba = context.getImageData(0, 0, width, height).data;
    const pixels = [];
    for (let y = 0; y < height; y += 1) {
      const row = [];
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        row.push([rgba[offset], rgba[offset + 1], rgba[offset + 2]]);
      }
      pixels.push(row);
    }
    return { pixels, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function randomImageId() {
  const value = new Uint16Array(1);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(value);
    return value[0] || 1;
  }
  return (Date.now() & 0xffff) || 1;
}

function imageRequest() {
  updateImageParameterControls();
  const codec = elements.imageCodec.value;
  return {
    pixels: codec === "grayscale"
      ? sourceImage.pixels.map((row) =>
        row.map(([red, green, blue]) => imageLuma(red, green, blue)),
      )
      : sourceImage.pixels,
    codec,
    width: Number(elements.imageWidth.value),
    height: Number(elements.imageHeight.value),
    levels: codec === "grayscale" ? Number(elements.imageLevels.value) : 0,
    payload: Number(elements.imagePayload.value),
    transmission_mode: elements.imageTransmissionMode.value,
    image_id: randomImageId(),
  };
}

function resizeRgbPixels(pixels, width, height) {
  const sourceHeight = pixels.length;
  const sourceWidth = pixels[0]?.length || 0;
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) =>
      pixels[
        Math.min(sourceHeight - 1, Math.floor(y * sourceHeight / height))
      ][
        Math.min(sourceWidth - 1, Math.floor(x * sourceWidth / width))
      ],
    ),
  );
}

function cropPixels(pixels, x, y, width, height) {
  return pixels.slice(y, y + height).map((row) => row.slice(x, x + width));
}

async function prepareBrowserAvifTiled(request) {
  const tileWidth = 16;
  const tileHeight = 16;
  const pixels = resizeRgbPixels(request.pixels, request.width, request.height);
  const columns = Math.ceil(request.width / tileWidth);
  const rows = Math.ceil(request.height / tileHeight);
  const tiles = [];
  const strategies = new Set();
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const width = Math.min(tileWidth, request.width - column * tileWidth);
      const height = Math.min(tileHeight, request.height - row * tileHeight);
      const encoded = await encodeAvif(
        cropPixels(pixels, column * tileWidth, row * tileHeight, width, height),
        {
          width,
          height,
          quality: Number(elements.imageQuality.value) / 100,
        },
      );
      strategies.add(encoded.strategy);
      tiles.push({
        tile_index: row * columns + column,
        bytes: Array.from(encoded.bytes),
      });
    }
  }
  const result = await prepareAvifTiledTransmission(
    {
      ...request,
      transmission_mode: "avif-tiled",
      tile_width: tileWidth,
      tile_height: tileHeight,
      quality: Number(elements.imageQuality.value),
      speed: 6,
      subsampling_id: 1,
      tiles,
    },
    handleRuntimeStatus,
  );
  result.browser_codec = {
    strategy: [...strategies].join(", "),
    quality: Number(elements.imageQuality.value),
    speed: 6,
    subsampling: "4:2:0",
  };
  return result;
}

function displayEstimate(result) {
  elements.imageEncodedBytes.textContent = `${result.encoded_length} bytes`;
  elements.imageMessageCount.textContent = `${result.packet_count}`;
  elements.imagePacketBytes.textContent = `${result.packet_bytes} bytes`;
  elements.imagePayloadLimit.textContent = `${result.payload_limit} bytes`;
  elements.imageOverheadBytes.textContent = `${result.overhead_bytes} bytes`;
  elements.imagePayloadOccupancy.textContent =
    `${Number(result.average_payload_occupancy_percent || 0).toFixed(1)}%`;
  elements.imageTileCount.textContent = String(result.tile_count || 0);
  elements.imageIdDisplay.textContent = String(result.image_id);
  setImageProgress(0, result.packet_count);
}

function handleRuntimeStatus(message) {
  setImageStatus(message);
}

function selectedChannel() {
  return findChannelByIndex(channels, elements.channelSelect.value);
}

function selectedChannelIndex() {
  return normalizeChannelIndex(elements.channelSelect.value);
}

function transportSupported(transport) {
  return transport === "bluetooth" ? support.webBluetooth : support.webSerial;
}

function configureTransportOptions() {
  const options = Array.from(elements.connectionTransport.options);
  for (const option of options) {
    option.disabled = !transportSupported(option.value);
  }

  if (!transportSupported(selectedTransport())) {
    const fallback = options.find((option) => !option.disabled);
    if (fallback) {
      elements.connectionTransport.value = fallback.value;
    }
  }
}

function updateControls() {
  const connected = connectionState === "connected";
  const busy = connectionState === "connecting";
  const hasChannel = selectedChannel() !== null;
  const hasUserName = elements.userNameInput.value.trim().length > 0;

  elements.connectionTransport.disabled = !support.supported || connected || busy;
  elements.connectButton.disabled =
    !support.supported || !transportSupported(selectedTransport()) || connected || busy;
  elements.disconnectButton.disabled = !connected && !busy;
  elements.refreshChannelsButton.disabled = !connected;
  elements.channelSelect.disabled = !connected || channels.length === 0;
  elements.messageInput.disabled = !connected || !hasChannel;
  elements.sendButton.disabled = !connected || !hasChannel;
  elements.receiveButton.disabled = !connected;
  elements.userNameSaveButton.disabled = savingUserName || !hasUserName;
  elements.prepareImageButton.disabled = !sourceImage || preparingImage || sendingImage;
  elements.sendImageButton.disabled =
    !preparedImage || !connected || !hasChannel || preparingImage || sendingImage;
  elements.cancelImageButton.disabled = !sendingImage;
}

function setConnectionState(state, details = {}) {
  connectionState = state.status || state;
  const labels = {
    connecting: ["Conectando…", "warning", "Conectando ao Companion…"],
    connected: ["Conectado", "success", "Companion conectado"],
    disconnected: ["Desconectado", "neutral", "Aguardando conexão"],
    error: ["Erro", "error", "A conexão precisa ser verificada"],
  };
  const [label, variant, statusText] = labels[connectionState] || labels.disconnected;
  setBadge(elements.connectionBadge, label, variant);
  elements.connectionStatus.textContent = statusText;
  if (connectionState === "connected") {
    setFirmwareName("Lendo nome…");
    elements.userNameStatus.textContent =
      "Digite um nome e clique em OK para gravá-lo no firmware.";
  }
  if (details.deviceName && connectionState === "connected") {
    elements.deviceName.textContent = details.deviceName;
  }
  if (connectionState === "disconnected" || connectionState === "error") {
    setFirmwareName("Nome não carregado");
    elements.deviceName.textContent = "Nenhum dispositivo conectado";
    channels = [];
    elements.channelSelect.replaceChildren(
      new Option("Conecte-se para carregar os canais", ""),
    );
    elements.channelStatus.textContent = "Nenhum canal carregado.";
    elements.userNameStatus.textContent =
      "Digite um nome; conecte o aparelho antes de clicar em OK.";
  }
  updateControls();
}

function setSupportState() {
  elements.supportStatus.textContent = support.message;
  configureTransportOptions();
  configureImagePayloadOptions();
  if (support.supported) {
    setBadge(elements.supportBadge, "Disponível", "success");
  } else {
    setBadge(elements.supportBadge, "Indisponível", "error");
  }
  updateControls();
}

async function getAdapter() {
  const module = await adapterModulePromise;
  if (!adapter) {
    const Adapter = module.MeshCoreAdapter || module.MeshCoreSerialAdapter;
    adapter = new Adapter({
      onMessage: handleIncomingMessage,
      onChannelData: handleIncomingChannelData,
      onStateChange: setConnectionState,
      onError: (error) => addActivity(`Erro de recepção: ${formatAppError(error)}`),
    });
  }
  return adapter;
}

async function connect() {
  if (!support.supported) {
    return;
  }
  const transport = selectedTransport();
  if (!transportSupported(transport)) {
    return;
  }
  setConnectionState({ status: "connecting" });
  elements.messageStatus.textContent = transport === "bluetooth"
    ? "Solicitando seleção do Companion Bluetooth…"
    : "Solicitando seleção da porta USB…";
  try {
    const meshCoreAdapter = await getAdapter();
    const details = await meshCoreAdapter.connect(transport);
    elements.deviceName.textContent = details.deviceName;
    addActivity(`Conectado ao dispositivo ${details.deviceName}.`);
    await refreshFirmwareName(meshCoreAdapter);
    await refreshChannels();
    await drainPendingMessages(meshCoreAdapter);
  } catch (error) {
    const message = formatAppError(error);
    elements.messageStatus.textContent = message;
    addActivity(`Falha de conexão: ${message}`);
  } finally {
    updateControls();
  }
}

async function drainPendingMessages(meshCoreAdapter) {
  try {
    await meshCoreAdapter.readMessages();
  } catch (error) {
    const message = formatAppError(error);
    addActivity(`Falha ao ler a fila inicial: ${message}`);
  }
}

async function refreshFirmwareName(meshCoreAdapter) {
  elements.firmwareNameDisplay.textContent = "Lendo nome…";
  try {
    const firmwareName = await meshCoreAdapter.getFirmwareName();
    setFirmwareName(firmwareName);
    if (firmwareName) {
      elements.userNameInput.value = firmwareName;
      elements.userNameStatus.textContent =
        "Nome carregado do firmware. Clique em OK para alterá-lo.";
    } else {
      elements.userNameStatus.textContent =
        "O firmware não retornou um nome. Digite um e clique em OK.";
    }
  } catch (error) {
    setFirmwareName("Nome indisponível");
    const message = formatAppError(error);
    elements.userNameStatus.textContent = `Não foi possível ler o nome do firmware: ${message}`;
    addActivity(`Falha ao ler o nome do firmware: ${message}`);
  } finally {
    updateControls();
  }
}

async function handleImageSelected() {
  const file = elements.imageInput.files?.[0];
  if (!file) {
    sourceImage = null;
    invalidatePreparedImage();
    elements.imagePreview.hidden = true;
    setImageStatus("Escolha uma imagem para preparar a transmissão.");
    return;
  }

  try {
    setImageStatus("Lendo a imagem…");
    sourceImage = await loadSourceImage(file);
    drawPixels(elements.imagePreview, sourceImage.pixels);
    invalidatePreparedImage();
    setImageStatus(
      `Imagem carregada (${sourceImage.width}x${sourceImage.height}). Configure o codec e prepare a transmissão.`,
    );
  } catch (error) {
    sourceImage = null;
    invalidatePreparedImage();
    elements.imagePreview.hidden = true;
    setImageStatus(error.message);
  }
}

async function prepareImage(event) {
  event.preventDefault();
  if (!sourceImage) {
    setImageStatus("Escolha uma imagem antes de preparar.");
    return;
  }

  preparingImage = true;
  preparedImage = null;
  resetEstimate();
  updateControls();
  try {
    const request = imageRequest();
    let result;
    if (request.codec === "avif") {
      if (request.transmission_mode === "avif-tiled") {
        setImageStatus("Codificando tiles AVIF independentes no navegador…");
        result = await prepareBrowserAvifTiled(request);
      } else {
        setImageStatus("Codificando AVIF nativamente no navegador…");
        const encoded = await encodeAvif(sourceImage.pixels, {
          width: request.width,
          height: request.height,
          quality: Number(elements.imageQuality.value) / 100,
        });
        result = await prepareEncodedTransmission(
          {
            codec: "avif",
            encoded_bytes: Array.from(encoded.bytes),
            width: encoded.width,
            height: encoded.height,
            payload: request.payload,
            image_id: request.image_id,
            transmission_mode: "legacy",
          },
          handleRuntimeStatus,
        );
        result.browser_codec = {
          strategy: encoded.strategy,
          quality: Number(elements.imageQuality.value),
        };
      }
    } else {
      setImageStatus("Preparando a imagem com o codec Python…");
      result = await prepareTransmission(request, handleRuntimeStatus);
    }
    preparedImage = result;
    displayEstimate(result);
    setImageStatus(
      `Estimativa pronta: ${result.packet_count} mensagem(ns) MM1. Revise e clique em Enviar imagem.`,
    );
  } catch (error) {
    setImageStatus(`Falha ao preparar a imagem: ${formatAppError(error)}`);
  } finally {
    preparingImage = false;
    updateControls();
  }
}

async function sendImage() {
  const channel = selectedChannel();
  const channelIdx = selectedChannelIndex();
  if (
    !preparedImage
    || !channel
    || channelIdx === null
    || !adapter
    || !adapter.isConnected
  ) {
    setImageStatus("Prepare a imagem, conecte o Companion e selecione um canal.");
    return;
  }

  sendingImage = true;
  updateControls();
  try {
    await adapter.sendBinaryPackets(channelIdx, preparedImage.packets, {
      onProgress: ({ accepted, total }) => {
        setImageProgress(accepted, total);
        setImageStatus(
          `Aceitos pelo Companion: ${accepted}/${total} mensagem(ns) MM1…`,
        );
      },
      onTransmissionState: handleImageTransmissionState,
    });
    addActivity(
      `Submissão concluída no canal ${channel.name} (índice ${channelIdx}); `
      + "entrega não confirmada.",
    );
  } catch (error) {
    const message = formatAppError(error);
    if (error?.code !== "cancelled" && error?.code !== "disconnected") {
      setImageStatus(`Falha na submissão da imagem: ${message}`);
    }
    addActivity(`Falha na submissão da imagem: ${message}`);
  } finally {
    sendingImage = false;
    updateControls();
  }
}

function cancelImage() {
  if (adapter?.cancelTransmission()) {
    addActivity("Cancelamento da transmissão solicitado.");
  }
}

function handleIncomingChannelData(message) {
  const channelIdx = normalizeChannelIndex(message.channelIdx);
  const dataType = Number(message.dataType);
  if (dataType !== MESHCORE_DATA_TYPE_DEV) {
    return;
  }
  if (channelIdx === null) {
    addActivity("Dados binários recebidos com índice de canal inválido.");
    return;
  }

  const receivedAt = new Date();
  const byteLength = message.data?.length || 0;
  elements.receivedImageStatus.textContent =
    `Pacote binário recebido no canal ${channelIdx}; validando ${byteLength} bytes…`;
  addActivity(
    `Pacote binário recebido no canal ${channelIdx} (${byteLength} bytes).`,
    receivedAt,
  );

  incomingImageQueue = incomingImageQueue
    .then(() => processIncomingChannelData({
      channelIdx,
      dataType,
      pathLen: message.pathLen,
      snr: message.snr,
      data: message.data,
      receivedAt,
    }))
    .catch((error) => {
      const messageText = formatAppError(error);
      elements.receivedImageStatus.textContent =
        `Pacote de imagem inválido: ${messageText}`;
      addActivity(`Falha ao receber imagem: ${messageText}`, receivedAt);
    });
}

async function processIncomingChannelData({
  channelIdx,
  dataType,
  pathLen,
  snr,
  data,
  receivedAt,
}) {
  if (!data || typeof data.length !== "number") {
    throw new Error("O Companion retornou um pacote binário sem dados.");
  }

  const rawPacket = Array.from(data);
  validateIncomingMm1Packet(rawPacket);
  const inspection = await inspectPacket(rawPacket, handleIncomingRuntimeStatus);
  const key = `${channelIdx}:${inspection.image_id}`;
  let session = incomingImageSessions.get(key);

  if (!session) {
    session = createIncomingImageSession({
      channelIdx,
      inspection,
      receivedAt,
      dataType,
      pathLen,
      snr,
    });
    incomingImageSessions.set(key, session);
    addActivity(
      `Metadados da imagem ${session.imageId} recebidos: `
      + `${session.metadata.width}x${session.metadata.height}, `
      + `${CODEC_LABELS[session.metadata.codec] || "codec desconhecido"}, `
      + `${session.total} fragmento(s).`,
      receivedAt,
    );
  }

  const progress = recordIncomingImagePacket(session, {
    rawPacket,
    inspection,
    receivedAt,
    pathLen,
  });
  if (!progress.duplicate) {
    session.partialPreviewShown = false;
  }
  updateReceivedImageProgress(
    session,
    progress.duplicate ? " — fragmento duplicado ignorado." : "",
  );
  armIncomingImageTimeout(key, session);

  if (!progress.complete && !session.tiled) {
    return;
  }

  const result = await decodePackets(
    getIncomingImagePackets(session),
    handleIncomingRuntimeStatus,
  );
  if (session.tiled && result.tiled_version === 3) {
    if (
      elements.receivedImageCanvas.width !== session.metadata.width
      || elements.receivedImageCanvas.height !== session.metadata.height
    ) {
      drawPixels(
        elements.receivedImageCanvas,
        Array.from(
          { length: session.metadata.height },
          () => Array.from(
            { length: session.metadata.width },
            () => [0, 0, 0],
          ),
        ),
      );
    }
    for (const tile of result.encoded_tiles || []) {
      if (session.decodedTiles.has(tile.tile_index)) {
        continue;
      }
      const decoded = await decodeAvif(tile.encoded_bytes || []);
      drawTilePixels(
        elements.receivedImageCanvas,
        decoded.pixels,
        tile.x,
        tile.y,
      );
      session.decodedTiles.add(tile.tile_index);
    }
    elements.receivedImageTiles.textContent =
      `${session.decodedTiles.size}/${result.tile_count || "?"}`;
    elements.receivedImageStatus.textContent =
      `Imagem AVIF Tiled ${session.imageId}: `
      + `${session.decodedTiles.size}/${result.tile_count || "?"} tile(s) completos; `
      + `${session.packets.size}/${session.total} mensagem(ns).`;
    displayReceivedImageMetadata(session);
    if (!result.complete) {
      return;
    }
    clearIncomingImageTimeout(session);
    addActivity(`Imagem AVIF Tiled ${session.imageId} recebida no canal ${channelIdx}.`, receivedAt);
    incomingImageSessions.delete(key);
    return;
  }
  if (session.tiled && result.pixels) {
    drawPixels(elements.receivedImageCanvas, result.pixels);
    elements.receivedImageTiles.textContent =
      `${result.completed_tiles?.length || 0}/${result.tile_count || "?"}`;
    elements.receivedImageStatus.textContent =
      `Imagem tiled ${session.imageId}: `
      + `${result.completed_tiles?.length || 0}/${result.tile_count || "?"} tile(s) completos; `
      + `${session.packets.size}/${session.total} mensagem(ns).`;
    if (!result.complete) {
      return;
    }
  }
  if (!result.complete) {
    const missing = result.missing_fragments || getMissingIncomingImageFragments(session);
    updateReceivedImageProgress(
      session,
      ` — reassemblagem incompleta; faltam ${missing.length} fragmento(s).`,
    );
    addActivity(
      `A imagem ${session.imageId} atingiu a contagem esperada, `
      + `mas não foi reconstruída; faltam ${missing.join(", ") || "nenhum"} fragmento(s).`,
      receivedAt,
    );
    return;
  }

  clearIncomingImageTimeout(session);
  let decodedPixels = result.pixels;
  if (session.metadata.codec === 3) {
    const decoded = await decodeAvif(result.encoded_bytes || []);
    decodedPixels = decoded.pixels;
  }
  drawPixels(elements.receivedImageCanvas, decodedPixels);
  displayReceivedImageMetadata(session);
  elements.receivedImageStatus.textContent =
    `Imagem ${session.imageId} recebida e reconstruída `
    + `(${result.metadata.width}x${result.metadata.height}).`;
  addActivity(`Imagem ${session.imageId} recebida no canal ${channelIdx}.`, receivedAt);
  incomingImageSessions.delete(key);
}

function handleIncomingRuntimeStatus(message) {
  elements.receivedImageStatus.textContent = message;
}

async function disconnect() {
  if (!adapter) {
    return;
  }
  try {
    await adapter.disconnect();
    addActivity("Desconectado do Companion.");
  } catch (error) {
    const message = formatAppError(error);
    elements.messageStatus.textContent = message;
    addActivity(`Falha ao desconectar: ${message}`);
  }
}

async function refreshChannels() {
  if (!adapter || !adapter.isConnected) {
    return;
  }
  elements.channelStatus.textContent = "Lendo canais do Companion…";
  elements.refreshChannelsButton.disabled = true;
  try {
    channels = await adapter.listChannels();
    elements.channelSelect.replaceChildren(
      new Option(
        channels.length ? "Selecione um canal" : "Nenhum canal disponível",
        "",
      ),
    );
    for (const channel of channels) {
      elements.channelSelect.append(
        new Option(`${channel.name} (índice ${channel.channelIdx})`, channel.channelIdx),
      );
    }
    elements.channelStatus.textContent = channels.length
      ? `${channels.length} canal(is) disponível(is).`
      : "O Companion não retornou canais configurados.";
    addActivity(
      channels.length
        ? `${channels.length} canal(is) carregado(s).`
        : "Nenhum canal configurado foi encontrado.",
    );
  } catch (error) {
    const message = formatAppError(error);
    elements.channelStatus.textContent = message;
    addActivity(`Falha ao carregar canais: ${message}`);
  } finally {
    updateControls();
  }
}

async function sendMessage(event) {
  event.preventDefault();
  const channel = selectedChannel();
  const channelIdx = selectedChannelIndex();
  const text = elements.messageInput.value.trim();
  if (!channel || channelIdx === null || !text || !adapter) {
    elements.messageStatus.textContent = "Selecione um canal e digite uma mensagem.";
    return;
  }

  elements.sendButton.disabled = true;
  elements.messageStatus.textContent = "Enviando mensagem…";
  try {
    await adapter.sendText(channelIdx, text);
    elements.messageInput.value = "";
    elements.messageStatus.textContent = "Mensagem enviada pelo Companion.";
    addActivity(`Mensagem enviada no canal ${channel.name}.`);
  } catch (error) {
    const message = formatAppError(error);
    elements.messageStatus.textContent = message;
    addActivity(`Falha no envio: ${message}`);
  } finally {
    updateControls();
  }
}

async function saveUserName(event) {
  event.preventDefault();
  if (!adapter || connectionState !== "connected") {
    elements.userNameStatus.textContent = "Conecte o aparelho antes de gravar o nome.";
    return;
  }

  const name = elements.userNameInput.value.trim();
  savingUserName = true;
  elements.userNameStatus.textContent = "Gravando o nome no firmware…";
  updateControls();
  try {
    const appliedName = await adapter.setDeviceName(name);
    elements.userNameInput.value = appliedName;
    setFirmwareName(appliedName);
    elements.userNameStatus.textContent = "Nome gravado no firmware do aparelho.";
    addActivity(`Nome do aparelho atualizado para ${appliedName}.`);
  } catch (error) {
    const message = formatAppError(error);
    elements.userNameStatus.textContent = message;
    addActivity(`Falha ao gravar o nome: ${message}`);
  } finally {
    savingUserName = false;
    updateControls();
  }
}

async function receiveMessages() {
  if (!adapter || !adapter.isConnected) {
    return;
  }
  elements.receiveButton.disabled = true;
  elements.messageStatus.textContent = "Verificando mensagens pendentes…";
  try {
    const messages = await adapter.readMessages();
    elements.messageStatus.textContent = messages.length
      ? `${messages.length} mensagem(ns) recebida(s).`
      : "Nenhuma mensagem pendente.";
    if (!messages.length) {
      addActivity("Nenhuma mensagem pendente no Companion.");
    }
  } catch (error) {
    const message = formatAppError(error);
    elements.messageStatus.textContent = message;
    addActivity(`Falha na recepção: ${message}`);
  } finally {
    updateControls();
  }
}

function handleIncomingMessage(message) {
  const channel = channels.find((item) => item.channelIdx === message.channelIdx);
  const channelName = channel?.name || `índice ${message.channelIdx}`;
  elements.receivedMessage.textContent = message.text || "(mensagem vazia)";
  elements.receivedMeta.textContent = `Canal ${channelName}. A mensagem foi mantida somente em memória nesta página.`;
  elements.messageStatus.textContent = "Mensagem de canal recebida.";
  addActivity(`Mensagem recebida no canal ${channelName}.`);
}

elements.connectButton.addEventListener("click", () => void connect());
elements.connectionTransport.addEventListener("change", () => {
  configureImagePayloadOptions();
  invalidatePreparedImage();
  elements.messageStatus.textContent = selectedTransport() === "bluetooth"
    ? "Pronto para selecionar um Companion BLE."
    : "Pronto para selecionar uma porta USB do Companion.";
  updateControls();
});
elements.improveReceivedImageButton.addEventListener("click", improveReceivedImage);
elements.saveReceivedImageButton.addEventListener("click", saveReceivedImage);
elements.disconnectButton.addEventListener("click", () => void disconnect());
elements.userNameForm.addEventListener("submit", (event) => void saveUserName(event));
elements.userNameInput.addEventListener("input", () => updateControls());
elements.refreshChannelsButton.addEventListener("click", () => void refreshChannels());
elements.imageForm.addEventListener("submit", (event) => void prepareImage(event));
elements.imageInput.addEventListener("change", () => void handleImageSelected());
elements.imageCodec.addEventListener("change", () => {
  updateImageParameterControls();
  invalidatePreparedImage();
});
[
  elements.imageWidth,
  elements.imageHeight,
  elements.imageLevels,
  elements.imagePayload,
  elements.imageTransmissionMode,
].forEach((element) => {
  element.addEventListener("change", () => invalidatePreparedImage());
});
elements.sendImageButton.addEventListener("click", () => void sendImage());
elements.cancelImageButton.addEventListener("click", cancelImage);
elements.channelSelect.addEventListener("change", () => {
  const channel = selectedChannel();
  elements.messageStatus.textContent = channel
    ? `Canal selecionado: ${channel.name} (índice ${selectedChannelIndex()}).`
    : "Selecione um canal para habilitar o envio.";
  updateControls();
});
elements.messageForm.addEventListener("submit", (event) => void sendMessage(event));
elements.receiveButton.addEventListener("click", () => void receiveMessages());

window.addEventListener("beforeunload", () => {
  if (adapter) {
    void adapter.disconnect();
  }
});

setSupportState();
updateImageParameterControls();
resetEstimate();
setConnectionState({ status: "disconnected" });
