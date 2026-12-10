import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

import {
  MeshCoreSerialAdapter,
  MESHCORE_DATA_TYPE_DEV,
} from "../src/meshcore-adapter.js";

const constants = {
  PushCodes: {
    MsgWaiting: "msg-waiting",
  },
  ResponseCodes: {
    Err: "err",
  },
};

class FakeConnection extends EventEmitter {
  constructor() {
    super();
    this.activeCommands = 0;
    this.maxActiveCommands = 0;
    this.sentPackets = [];
    this.waitingMessages = [];
    this.closed = false;
    this.errorCode = null;
    this.hang = false;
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

    if (this.hang) {
      return new Promise(() => {});
    }

    if (this.errorCode !== null) {
      this.emit("err", { errCode: this.errorCode });
      this.activeCommands -= 1;
      throw new Error("companion rejected");
    }

    this.activeCommands -= 1;
    return {};
  }

  async getWaitingMessages() {
    const messages = this.waitingMessages;
    this.waitingMessages = [];
    return messages;
  }

  async close() {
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
  return adapter;
}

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
});
