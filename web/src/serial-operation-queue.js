export class SerialOperationQueue {
  constructor() {
    this.tail = Promise.resolve();
  }

  run(operation) {
    if (typeof operation !== "function") {
      throw new TypeError("A operação serial deve ser uma função.");
    }

    const result = this.tail.then(operation);
    this.tail = result.catch(() => {});
    return result;
  }
}
