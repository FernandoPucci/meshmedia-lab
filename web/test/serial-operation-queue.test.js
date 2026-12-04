import assert from "node:assert/strict";
import test from "node:test";

import { SerialOperationQueue } from "../src/serial-operation-queue.js";

test("runs serial operations in insertion order", async () => {
  const queue = new SerialOperationQueue();
  const events = [];

  const first = queue.run(async () => {
    events.push("first:start");
    await Promise.resolve();
    events.push("first:end");
    return 1;
  });
  const second = queue.run(async () => {
    events.push("second");
    return 2;
  });

  assert.equal(await first, 1);
  assert.equal(await second, 2);
  assert.deepEqual(events, ["first:start", "first:end", "second"]);
});

test("continues with the next operation after a failure", async () => {
  const queue = new SerialOperationQueue();
  const expectedError = new Error("falha esperada");

  const failed = queue.run(async () => {
    throw expectedError;
  });
  const next = queue.run(async () => "ok");

  await assert.rejects(failed, (error) => error === expectedError);
  assert.equal(await next, "ok");
});
