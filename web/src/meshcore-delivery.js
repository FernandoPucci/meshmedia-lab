export const DELIVERY_STATES = Object.freeze({
  SENDING: "sending",
  ACCEPTED_LOCAL: "accepted-local",
  WAITING_ACK: "waiting-ack",
  ACK_RECEIVED: "ack-received",
  FAILED: "failed",
  NOT_CONFIRMED: "not-confirmed",
});

export function decodeReceivedPath(pathLen) {
  if (!Number.isInteger(pathLen) || pathLen < 0 || pathLen > 0xff) {
    return {
      route: "unknown",
      pathHashCount: null,
      pathHashSize: null,
      hops: null,
      reliable: false,
      reason: "pathLen ausente ou inválido",
    };
  }

  if (pathLen === 0xff) {
    return {
      route: "direct",
      pathHashCount: null,
      pathHashSize: null,
      hops: null,
      reliable: false,
      reason: "o Companion informa rota direta, mas não uma quantidade de saltos",
    };
  }

  const pathHashSize = (pathLen >> 6) + 1;
  const pathHashCount = pathLen & 0x3f;
  if (pathHashSize > 3) {
    return {
      route: "unknown",
      pathHashCount: null,
      pathHashSize: null,
      hops: null,
      reliable: false,
      reason: "tamanho de hash reservado",
    };
  }

  return {
    route: "flood",
    pathHashCount,
    pathHashSize,
    hops: pathHashCount,
    reliable: true,
    reason: "quantidade codificada de hashes do caminho; os hashes não são expostos",
  };
}

export function deliveryAckUnavailable() {
  return {
    state: DELIVERY_STATES.NOT_CONFIRMED,
    destinationAck: false,
    ackAvailable: false,
    ackReceivedAt: null,
    ackElapsedMs: null,
    reason: "GRP_DATA não fornece ACK de aplicação associável à imagem",
  };
}
