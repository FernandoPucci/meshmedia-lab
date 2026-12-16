const AVIF_MIME_TYPE = "image/avif";
const AVIF_WASM_ENCODER_URL =
  "https://cdn.jsdelivr.net/npm/@jsquash/avif@2.1.1/encode.js";
let wasmEncoderPromise = null;

function ascii(bytes, offset, length) {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

export function isAvifBytes(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || []);
  if (bytes.length < 12 || ascii(bytes, 4, 4) !== "ftyp") {
    return false;
  }
  if (["avif", "avis"].includes(ascii(bytes, 8, 4))) {
    return true;
  }
  for (let offset = 16; offset + 4 <= Math.min(bytes.length, 64); offset += 4) {
    if (["avif", "avis"].includes(ascii(bytes, offset, 4))) {
      return true;
    }
  }
  return false;
}

function canvasFor(width, height) {
  if (typeof OffscreenCanvas === "function") {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document === "undefined") {
    throw new Error("Canvas não está disponível neste navegador.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function putPixels(canvas, pixels) {
  const width = pixels[0]?.length || 0;
  const height = pixels.length;
  if (!width || !height || pixels.some((row) => row.length !== width)) {
    throw new Error("Matriz de pixels inválida para AVIF.");
  }
  const imageData = new ImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = pixels[y][x];
      const red = Array.isArray(pixel) ? pixel[0] : pixel;
      const green = Array.isArray(pixel) ? pixel[1] : pixel;
      const blue = Array.isArray(pixel) ? pixel[2] : pixel;
      const offset = (y * width + x) * 4;
      imageData.data[offset] = red;
      imageData.data[offset + 1] = green;
      imageData.data[offset + 2] = blue;
      imageData.data[offset + 3] = 255;
    }
  }
  canvas.getContext("2d").putImageData(imageData, 0, 0);
}

async function canvasToBlob(canvas, quality) {
  if (typeof canvas.convertToBlob === "function") {
    return canvas.convertToBlob({ type: AVIF_MIME_TYPE, quality });
  }
  if (typeof canvas.toBlob === "function") {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("O navegador não produziu um Blob AVIF."));
        }
      }, AVIF_MIME_TYPE, quality);
    });
  }
  throw new Error("A API Canvas não oferece conversão para Blob.");
}

async function loadWasmEncoder() {
  if (!wasmEncoderPromise) {
    wasmEncoderPromise = import(AVIF_WASM_ENCODER_URL)
      .then((module) => module.default)
      .catch((error) => {
        wasmEncoderPromise = null;
        throw new Error(
          `Não foi possível carregar o encoder AVIF WASM: ${error.message}`,
        );
      });
  }
  return wasmEncoderPromise;
}

async function encodeWithWasm(canvas, quality) {
  const encode = await loadWasmEncoder();
  const context = canvas.getContext("2d");
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const encoded = await encode(imageData, {
    quality: Math.round(quality * 100),
  });
  const bytes = new Uint8Array(encoded);
  if (!isAvifBytes(bytes)) {
    throw new Error("O encoder AVIF WASM não produziu um contêiner AVIF válido.");
  }
  return bytes;
}

export async function encodeAvif(
  pixels,
  { width, height, quality = 0.6 } = {},
) {
  const targetWidth = Number(width);
  const targetHeight = Number(height);
  if (
    !Number.isInteger(targetWidth)
    || !Number.isInteger(targetHeight)
    || targetWidth < 1
    || targetWidth > 128
    || targetHeight < 1
    || targetHeight > 128
  ) {
    throw new Error("AVIF requer dimensões entre 1 e 128 pixels.");
  }
  if (!Number.isFinite(quality) || quality < 0 || quality > 1) {
    throw new Error("A qualidade AVIF deve estar entre 0 e 1.");
  }
  const sourceCanvas = canvasFor(pixels[0]?.length || 0, pixels.length);
  putPixels(sourceCanvas, pixels);
  const targetCanvas = canvasFor(targetWidth, targetHeight);
  targetCanvas.getContext("2d").drawImage(
    sourceCanvas,
    0,
    0,
    targetWidth,
    targetHeight,
  );
  try {
    const blob = await canvasToBlob(targetCanvas, quality);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (isAvifBytes(bytes) && (!blob.type || blob.type === AVIF_MIME_TYPE)) {
      return {
        bytes,
        width: targetWidth,
        height: targetHeight,
        mimeType: AVIF_MIME_TYPE,
        strategy: "Canvas toBlob/convertToBlob + createImageBitmap",
      };
    }
  } catch {
    // Use the local WASM encoder below when the native path is unavailable.
  }
  const bytes = await encodeWithWasm(targetCanvas, quality);
  return {
    bytes,
    width: targetWidth,
    height: targetHeight,
    mimeType: AVIF_MIME_TYPE,
    strategy: "WASM @jsquash/avif@2.1.1",
  };
}

export async function decodeAvif(bytes) {
  const value = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (!isAvifBytes(value)) {
    throw new Error("Os bytes recebidos não são um contêiner AVIF válido.");
  }
  if (typeof createImageBitmap !== "function") {
    throw new Error("Este navegador não oferece decodificação de imagens AVIF.");
  }
  const bitmap = await createImageBitmap(
    new Blob([value], { type: AVIF_MIME_TYPE }),
  );
  const canvas = canvasFor(bitmap.width, bitmap.height);
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const rgba = canvas.getContext("2d").getImageData(
    0,
    0,
    canvas.width,
    canvas.height,
  ).data;
  const pixels = [];
  for (let y = 0; y < canvas.height; y += 1) {
    const row = [];
    for (let x = 0; x < canvas.width; x += 1) {
      const offset = (y * canvas.width + x) * 4;
      row.push([rgba[offset], rgba[offset + 1], rgba[offset + 2]]);
    }
    pixels.push(row);
  }
  return {
    width: canvas.width,
    height: canvas.height,
    pixels,
    mimeType: AVIF_MIME_TYPE,
  };
}

export async function probeAvifEncoding() {
  try {
    const result = await encodeAvif(
      [[
        [0, 0, 0],
        [255, 255, 255],
      ]],
      { width: 2, height: 1, quality: 0.6 },
    );
    const decoded = await decodeAvif(result.bytes);
    return {
      supported: true,
      bytes: result.bytes.length,
      dimensions: `${decoded.width}x${decoded.height}`,
      strategy: result.strategy,
    };
  } catch (error) {
    return {
      supported: false,
      reason: error.message,
      strategy: "Canvas toBlob/convertToBlob + createImageBitmap",
    };
  }
}

export { AVIF_MIME_TYPE, AVIF_WASM_ENCODER_URL };
