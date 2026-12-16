function metadataSignature(metadata) {
  if (!metadata) {
    return "";
  }

  return [
    metadata.version,
    metadata.media_type,
    metadata.codec,
    metadata.width,
    metadata.height,
    metadata.levels,
  ].join(":");
}

function assertCompatiblePacket(session, inspection) {
  if (inspection.image_id !== session.imageId) {
    throw new Error("O pacote pertence a outro identificador de imagem.");
  }
  if (inspection.total_fragments !== session.total) {
    throw new Error("O pacote informa uma quantidade de fragmentos diferente.");
  }
  if (metadataSignature(inspection.metadata) !== session.metadataSignature) {
    throw new Error("O pacote informa metadados de imagem diferentes.");
  }
}

export function createIncomingImageSession({
  channelIdx,
  inspection,
  receivedAt,
  dataType,
  pathLen,
  snr,
}) {
  if (!inspection?.metadata || !Number.isInteger(inspection.image_id)) {
    throw new TypeError("A inspeção do pacote não contém metadados MM1 válidos.");
  }

  return {
    channelIdx,
    imageId: inspection.image_id,
    total: inspection.total_fragments,
    metadata: { ...inspection.metadata },
    metadataSignature: metadataSignature(inspection.metadata),
    tiled: inspection.tiled === true,
    firstPacket: {
      flags: inspection.flags,
      payloadLength: inspection.payload_length,
    },
    dataType: Number.isInteger(dataType) ? dataType : null,
    pathLen: Number.isInteger(pathLen) ? pathLen : null,
    pathInfo: decodeReceivedPath(pathLen),
    snr: typeof snr === "number" ? snr : null,
    packets: new Map(),
    decodedTiles: new Set(),
    firstReceivedAt: receivedAt,
    lastReceivedAt: receivedAt,
    firstFragmentReceivedAt:
      inspection.fragment_number === 0 ? receivedAt : null,
    lastFragmentNumber: null,
  };
}

export function recordIncomingImagePacket(
  session,
  {
    rawPacket,
    inspection,
    receivedAt,
    pathLen,
  },
) {
  assertCompatiblePacket(session, inspection);
  if (session.quarantined) {
    throw new Error("A sessão de imagem expirou e está em quarentena.");
  }

  const fragmentNumber = inspection.fragment_number;
  const duplicate = session.packets.has(fragmentNumber);
  if (duplicate) {
    const previous = session.packets.get(fragmentNumber);
    if (
      previous.length !== rawPacket.length
      || previous.some((value, index) => value !== rawPacket[index])
    ) {
      throw new Error("Duplicata conflitante invalida a sessão de imagem.");
    }
  }
  if (!duplicate) {
    session.packets.set(fragmentNumber, rawPacket);
  }

  session.lastReceivedAt = receivedAt;
  session.lastFragmentNumber = fragmentNumber;
  if (fragmentNumber === 0 && !session.firstFragmentReceivedAt) {
    session.firstFragmentReceivedAt = receivedAt;
  }
  if (inspection.tiled === true) {
    session.tiled = true;
  }
  if (Number.isInteger(pathLen)) {
    const pathInfo = decodeReceivedPath(pathLen);
    const current = session.pathInfo;
    if (current.route !== pathInfo.route
      || current.pathHashCount !== pathInfo.pathHashCount
      || current.pathHashSize !== pathInfo.pathHashSize) {
      session.pathInfo = {
        route: "unknown",
        pathHashCount: null,
        pathHashSize: null,
        reliable: false,
        reason: "os fragmentos da imagem têm informações de caminho diferentes",
      };
    }
  }

  return {
    duplicate,
    complete: session.packets.size === session.total,
  };
}

export function getIncomingImagePackets(session) {
  return [...session.packets.values()];
}

export function getMissingIncomingImageFragments(session) {
  const missing = [];
  for (let fragmentNumber = 0; fragmentNumber < session.total; fragmentNumber += 1) {
    if (!session.packets.has(fragmentNumber)) {
      missing.push(fragmentNumber);
    }
  }
  return missing;
}
import { decodeReceivedPath } from "./meshcore-delivery.js";
