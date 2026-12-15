import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

import {
  BLE_MAX_MM1_PACKET_BYTES,
  CONNECTION_TRANSPORTS,
  MeshCoreSerialAdapter,
  MESHCORE_DATA_TYPE_DEV,
} from "../src/meshcore-adapter.js";
import { TransmissionPacer, PACER_STRATEGIES } from "../src/transmission-pacer.js";

const constants = {
  PushCodes: {
    MsgWaiting: "msg-waiting",
  },
  ResponseCodes: {
    Err: "err",
  },
};

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

class FakeConnection extends EventEmitter {
  constructor() {
    super();
    this.activeCommands = 0;
    this.maxActiveCommands = 0;
    this.sentPackets = [];
    this.waitingMessages = [];
    this.closed = false;
    this.errorCode = null;
    this.emitError = false;
    this.rejectSend = false;
    this.hang = false;
    this.dataGates = [];
    this.textGates = [];
    this.activity = [];
    this.waitingBatches = [];
    this.onGetWaitingMessages = null;
    this.onDataStarted = null;
    this.onWaitingStarted = null;
    this.waitingGate = null;
    this.waitingError = null;
    this.closeGate = null;
  }

  async sendChannelData(channelIdx, pathLen, path, dataType, payload) {
    this.activeCommands += 1;
    this.maxActiveCommands = Math.max(this.maxActiveCommands, this.activeCommands);
    this.sentPackets.push({
      channelIdx,
      pathLen,
      path,
      dataType,
      payload: [...payload],
    });
    this.activity.push(`data:${payload[0]}`);
    this.onDataStarted?.();

    if (this.hang) {
      return new Promise(() => {});
    }

    const gate = this.dataGates.shift();
    if (gate) {
      await gate.promise;
    }

    if (this.emitError) {
      this.emit("err", { errCode: this.errorCode });
      this.activeCommands -= 1;
      throw new Error("companion rejected");
    }
    if (this.rejectSend) {
      this.activeCommands -= 1;
      throw new Error("send failed without companion event");
    }

    this.activeCommands -= 1;
    return {};
  }

  async sendChannelTextMessage() {
    this.activity.push("text");
    const gate = this.textGates.shift();
    if (gate) {
      await gate.promise;
    }
  }

  async getWaitingMessages() {
    this.onWaitingStarted?.();
    if (this.waitingGate) {
      await this.waitingGate.promise;
    }
    if (this.waitingError) {
      throw this.waitingError;
    }
    const messages = this.waitingBatches.length
      ? this.waitingBatches.shift()
      : this.waitingMessages;
    this.waitingMessages = [];
    this.onGetWaitingMessages?.(messages);
    return messages;
  }

  async close() {
    if (this.closeGate) {
      await this.closeGate.promise;
    }
    this.closed = true;
  }
}

function createAdapter(connection, events = [], options = {}) {
  const adapter = new MeshCoreSerialAdapter({
    connection,
    constants,
    onChannelData: (message) => events.push(message),
    ...options,
  });
  connection.on(constants.PushCodes.MsgWaiting, adapter.handleMessageWaiting);
  return adapter;
}

test("identifica uma conexão Bluetooth sem acessar detalhes USB", () => {
  const connection = new FakeConnection();
  connection.bleDevice = { name: "MeshCore BLE" };
  const adapter = new MeshCoreSerialAdapter({
    connection,
    transport: CONNECTION_TRANSPORTS.BLUETOOTH,
    constants,
  });

  assert.deepEqual(adapter.connectionDetails(), {
    deviceName: "Companion Bluetooth (MeshCore BLE)",
    transport: "bluetooth",
    libraryVersion: "1.15.1",
  });
});

test("limita pacotes MM1 ao tamanho seguro do transporte BLE", async () => {
  const connection = new FakeConnection();
  const adapter = createAdapter(connection, [], {
    transport: CONNECTION_TRANSPORTS.BLUETOOTH,
  });

  await assert.rejects(
    adapter.sendBinaryPackets(1, [new Uint8Array(BLE_MAX_MM1_PACKET_BYTES + 1)]),
    (error) => error.code === "payload-too-large",
  );
  assert.equal(connection.sentPackets.length, 0);
});

test("intercala drenagem entre fragmentos sem concorrência serial", async () => {
  const connection = new FakeConnection();
  const received = [];
  const adapter = createAdapter(connection, received);
  const states = [];

  connection.waitingMessages = [{
    channelData: {
      channelIdx: 2,
      dataType: MESHCORE_DATA_TYPE_DEV,
      data: new Uint8Array([9]),
      pathLen: 1,
      snr: 4,
    },
  }];

  const result = await adapter.sendBinaryPackets(2, [[1], [2], [3]], {
    interPacketDelayMs: 0,
    onProgress: ({ accepted }) => {
      if (accepted === 1) {
        adapter.requestMessageDrain();
      }
    },
    onTransmissionState: (state) => states.push(state.state),
  });

  assert.equal(result.state, "not-confirmed");
  assert.equal(result.deliveryConfirmed, false);
  assert.equal(result.accepted, 3);
  assert.deepEqual(connection.sentPackets.map(({ payload }) => payload), [[1], [2], [3]]);
  assert.equal(received.length, 1);
  assert.equal(connection.maxActiveCommands, 1);
  assert.deepEqual(states, [
    "submitting",
    "accepted-local",
    "accepted-local",
    "accepted-local",
    "not-confirmed",
  ]);
});

test("preserva o código bruto de erro do Companion", async () => {
  const connection = new FakeConnection();
  connection.errorCode = 3;
  connection.emitError = true;
  const adapter = createAdapter(connection);

  await assert.rejects(
    adapter.sendBinaryPackets(1, [[1]], { interPacketDelayMs: 0 }),
    (error) => {
      assert.equal(error.code, "companion-error");
      assert.equal(error.companionCode, 3);
      return true;
    },
  );
  assert.equal(connection.sentPackets.length, 1);
});

test("aceita o formato real de erro sem código detalhado", async () => {
  const connection = new FakeConnection();
  connection.errorCode = null;
  connection.emitError = true;
  const adapter = createAdapter(connection);

  await assert.rejects(
    adapter.sendBinaryPackets(1, [[1]], { interPacketDelayMs: 0 }),
    (error) => error.code === "transmission-error",
  );
});

test("cancelamento impede o envio dos próximos fragmentos", async () => {
  const connection = new FakeConnection();
  const adapter = createAdapter(connection);

  await assert.rejects(
    adapter.sendBinaryPackets(1, [[1], [2]], {
      interPacketDelayMs: 20,
      onProgress: () => adapter.cancelTransmission(),
    }),
    (error) => error.code === "cancelled",
  );
  assert.deepEqual(connection.sentPackets.map(({ payload }) => payload), [[1]]);
});

test("desconexão durante a transmissão não produz sucesso tardio", async () => {
  const connection = new FakeConnection();
  const adapter = createAdapter(connection);
  const states = [];

  const sending = adapter.sendBinaryPackets(1, [[1], [2]], {
    interPacketDelayMs: 20,
    onTransmissionState: ({ state }) => states.push(state),
  });
  await new Promise((resolve) => setImmediate(resolve));
  adapter.handleConnectionDisconnected();

  await assert.rejects(sending, (error) => error.code === "disconnected");
  assert.equal(adapter.isConnected, false);
  assert.equal(states.at(-1), "disconnected");
});

test("timeout invalida a conexão e não inicia fragmentos posteriores", async () => {
  const connection = new FakeConnection();
  connection.hang = true;
  const adapter = createAdapter(connection, [], { operationTimeoutMs: 5 });
  const states = [];

  await assert.rejects(
    adapter.sendBinaryPackets(1, [[1], [2]], {
      interPacketDelayMs: 0,
      onTransmissionState: ({ state }) => states.push(state),
    }),
    (error) => error.code === "timeout",
  );

  assert.equal(connection.sentPackets.length, 1);
  assert.equal(connection.closed, true);
  assert.equal(adapter.isConnected, false);
  assert.equal(states.at(-1), "timeout");
  assert.equal(connection.listenerCount(constants.ResponseCodes.Err), 0);
});

test("preserva erro sem evento ERR sem inventar companionCode", async () => {
  const connection = new FakeConnection();
  connection.rejectSend = true;
  const adapter = createAdapter(connection);

  await assert.rejects(
    adapter.sendBinaryPackets(1, [[1]], { interPacketDelayMs: 0 }),
    (error) => error.code === "transmission-error" && error.companionCode === undefined,
  );
  assert.equal(connection.listenerCount(constants.ResponseCodes.Err), 0);
});

test("drena MsgWaiting enquanto o comando de TX está em execução", async () => {
  const connection = new FakeConnection();
  const gate = deferred();
  const started = deferred();
  connection.dataGates.push(gate);
  const received = [];
  const adapter = createAdapter(connection, received);
  connection.waitingBatches.push([{
    channelData: {
      channelIdx: 1,
      dataType: MESHCORE_DATA_TYPE_DEV,
      data: new Uint8Array([8]),
      pathLen: 1,
      snr: 2,
    },
  }]);
  connection.onDataStarted = () => {
    connection.emit(constants.PushCodes.MsgWaiting);
    started.resolve();
  };

  const sending = adapter.sendBinaryPackets(1, [[1], [2]], { interPacketDelayMs: 0 });
  await started.promise;
  gate.resolve();

  await sending;
  assert.equal(received.length, 1);
  assert.equal(connection.maxActiveCommands, 1);
});

test("coalesce múltiplas notificações MsgWaiting", async () => {
  const connection = new FakeConnection();
  const adapter = createAdapter(connection);
  let reads = 0;
  connection.waitingBatches = [[], []];
  connection.onGetWaitingMessages = () => {
    reads += 1;
  };

  const first = adapter.requestMessageDrain();
  connection.emit(constants.PushCodes.MsgWaiting);
  connection.emit(constants.PushCodes.MsgWaiting);
  await first;

  assert.equal(reads, 2);
});

test("processa uma nova notificação recebida durante a drenagem", async () => {
  const connection = new FakeConnection();
  const adapter = createAdapter(connection);
  let reads = 0;
  connection.waitingBatches = [[], []];
  connection.onGetWaitingMessages = () => {
    reads += 1;
    if (reads === 1) {
      connection.emit(constants.PushCodes.MsgWaiting);
    }
  };

  await adapter.requestMessageDrain();
  assert.equal(reads, 2);
});

test("serializa texto entre fragmentos binários", async () => {
  const connection = new FakeConnection();
  const gate = deferred();
  connection.dataGates.push(gate);
  const adapter = createAdapter(connection);

  const sending = adapter.sendBinaryPackets(1, [[1], [2]], { interPacketDelayMs: 0 });
  await Promise.resolve();
  const text = adapter.sendText(1, "controle");
  gate.resolve();

  await Promise.all([sending, text]);
  assert.deepEqual(connection.activity, ["data:1", "text", "data:2"]);
});

test("libera a fila serial durante o pacing entre fragmentos", async () => {
  const connection = new FakeConnection();
  const firstPacketStarted = deferred();
  connection.onDataStarted = () => firstPacketStarted.resolve();
  const adapter = createAdapter(connection);

  const sending = adapter.sendBinaryPackets(1, [[1], [2]], {
    interPacketDelayMs: 20,
  });
  await firstPacketStarted.promise;
  const text = adapter.sendText(1, "durante pacing");
  await text;
  assert.deepEqual(connection.activity, ["data:1", "text"]);
  await sending;
  assert.deepEqual(connection.activity, ["data:1", "text", "data:2"]);
});

test("registra falha de drenagem sem substituir o erro original", async () => {
  const connection = new FakeConnection();
  const drainError = new Error("leitura interrompida");
  connection.waitingError = drainError;
  const observedErrors = [];
  const adapter = createAdapter(connection, [], {
    onError: (error) => observedErrors.push(error),
  });
  const pacer = new TransmissionPacer({
    strategy: PACER_STRATEGIES.ADAPTIVE,
    initialDelayMs: 1,
    minDelayMs: 0,
    maxDelayMs: 4_000,
    jitterPercent: 0,
    backoffFactor: 1.5,
    stableWindow: 5,
    maxConsecutiveErrors: 5,
  });

  const result = await adapter.sendBinaryPackets(1, [[1], [2]], {
    pacer,
    interPacketDelayMs: 0,
    onProgress: ({ accepted }) => {
      if (accepted === 1) {
        adapter.requestMessageDrain();
      }
    },
  });

  assert.equal(result.accepted, 2);
  assert.equal(result.pacing.currentDelayMs, 2);
  assert.equal(observedErrors[0], drainError);
});

test("operações enfileiradas não usam a conexão após reconexão", async () => {
  const oldConnection = new FakeConnection();
  const gate = deferred();
  oldConnection.textGates.push(gate);
  const adapter = createAdapter(oldConnection);

  const first = adapter.sendText(1, "primeira");
  const queued = adapter.sendText(1, "segunda");
  await Promise.resolve();

  await adapter.disconnect();
  const newConnection = new FakeConnection();
  adapter.connection = newConnection;
  adapter.connectionGeneration += 1;

  gate.resolve();
  await first;
  await assert.rejects(queued, (error) => error.code === "disconnected");

  await adapter.sendText(1, "nova");
  assert.deepEqual(oldConnection.activity, ["text"]);
  assert.deepEqual(newConnection.activity, ["text"]);
});

test("timeout em sendText invalida a conexão e rejeita a operação pendente", async () => {
  const connection = new FakeConnection();
  connection.textGates.push(deferred());
  const adapter = createAdapter(connection, [], { operationTimeoutMs: 5 });

  const first = adapter.sendText(1, "bloqueada");
  await Promise.resolve();
  const pending = adapter.sendText(1, "pendente");

  await assert.rejects(first, (error) => error.code === "timeout");
  await assert.rejects(pending, (error) => error.code === "timeout");
  assert.equal(adapter.isConnected, false);
  assert.deepEqual(connection.activity, ["text"]);
});

test("operação antiga não invalida conexão nova após reconexão", async () => {
  const oldConnection = new FakeConnection();
  oldConnection.textGates.push(deferred());
  const adapter = createAdapter(oldConnection, [], { operationTimeoutMs: 5 });
  const oldOperation = adapter.sendText(1, "antiga");
  await Promise.resolve();

  await adapter.disconnect();
  const newConnection = new FakeConnection();
  adapter.connection = newConnection;
  adapter.connectionGeneration += 1;

  await assert.rejects(oldOperation, (error) => error.code === "timeout");
  assert.equal(adapter.connection, newConnection);
  assert.equal(adapter.isConnected, true);
  await adapter.sendText(1, "nova");
  assert.deepEqual(newConnection.activity, ["text"]);
});

test("callback com exceção não prende a transmissão", async () => {
  const connection = new FakeConnection();
  const callbackErrors = [];
  const adapter = createAdapter(connection, [], {
    onError: (error) => callbackErrors.push(error),
  });

  const result = await adapter.sendBinaryPackets(1, [[1]], {
    interPacketDelayMs: 0,
    onTransmissionState: () => {
      throw new Error("observer failure");
    },
  });

  assert.equal(result.state, "not-confirmed");
  assert.equal(adapter.activeTransmission, null);
  assert.equal(callbackErrors[0].code, "callback-error");
});

test("cancelamento antes do primeiro pacote não envia dados", async () => {
  const connection = new FakeConnection();
  const adapter = createAdapter(connection);
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    adapter.sendBinaryPackets(1, [[1]], {
      signal: controller.signal,
      interPacketDelayMs: 0,
    }),
    (error) => error.code === "cancelled",
  );
  assert.equal(connection.sentPackets.length, 0);
  assert.equal(adapter.activeTransmission, null);
});

test("callback de progresso com exceção não interrompe sucesso local", async () => {
  const connection = new FakeConnection();
  const adapter = createAdapter(connection);

  const result = await adapter.sendBinaryPackets(1, [[1]], {
    interPacketDelayMs: 0,
    onProgress: () => {
      throw new Error("progress observer failure");
    },
  });

  assert.equal(result.state, "not-confirmed");
  assert.equal(adapter.activeTransmission, null);
});

test("callback de falha com exceção preserva o erro do Companion", async () => {
  const connection = new FakeConnection();
  connection.errorCode = 3;
  connection.emitError = true;
  const adapter = createAdapter(connection);

  await assert.rejects(
    adapter.sendBinaryPackets(1, [[1]], {
      onTransmissionState: () => {
        throw new Error("failure observer failure");
      },
    }),
    (error) => error.code === "companion-error" && error.companionCode === 3,
  );
  assert.equal(adapter.activeTransmission, null);
});

test("onError com exceção não interrompe invalidação por timeout de leitura", async () => {
  const connection = new FakeConnection();
  connection.waitingGate = deferred();
  const waitingStarted = deferred();
  const adapter = createAdapter(connection, [], {
    operationTimeoutMs: 5,
    onError: () => {
      throw new Error("error observer failure");
    },
  });
  connection.onWaitingStarted = () => waitingStarted.resolve();
  const drain = adapter.requestMessageDrain();
  await waitingStarted.promise;
  const pendingText = adapter.sendText(1, "aguardando");

  await drain;
  await assert.rejects(pendingText, (error) => error.code === "timeout");
  assert.equal(adapter.isConnected, false);
  assert.equal(connection.closed, true);
});

test("desconexão aguarda o encerramento físico antes de concluir", async () => {
  const connection = new FakeConnection();
  connection.closeGate = deferred();
  const adapter = createAdapter(connection);
  let disconnected = false;

  const disconnecting = adapter.disconnect().then(() => {
    disconnected = true;
  });
  await Promise.resolve();
  assert.equal(disconnected, false);
  assert.ok(adapter.connectionClosingPromise);

  connection.closeGate.resolve();
  await disconnecting;
  assert.equal(disconnected, true);
  assert.equal(connection.closed, true);
});

test("onStateChange com exceção não interrompe desconexão", async () => {
  const connection = new FakeConnection();
  const adapter = createAdapter(connection, [], {
    onStateChange: () => {
      throw new Error("state observer failure");
    },
  });

  await adapter.disconnect();
  assert.equal(adapter.isConnected, false);
});

test("distingue comandos enfileirados, iniciados e aceitos", async () => {
  const connection = new FakeConnection();
  const textGate = deferred();
  connection.textGates.push(textGate);
  const adapter = createAdapter(connection);
  const text = adapter.sendText(1, "bloqueio");
  await Promise.resolve();

  const sending = adapter.sendBinaryPackets(1, [[4]], { interPacketDelayMs: 0 });
  await Promise.resolve();
  assert.equal(adapter.activeTransmission.queued, 1);
  assert.equal(adapter.activeTransmission.submitted, 0);
  assert.equal(adapter.activeTransmission.accepted, 0);

  textGate.resolve();
  await Promise.all([text, sending]);
  assert.equal(adapter.activeTransmission, null);
});
