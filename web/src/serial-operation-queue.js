export class SerialOperationQueue {
  constructor() {
    this.tail = Promise.resolve();
    this.closed = false;
    this.closeError = null;
  }

  run(operation) {
    if (typeof operation !== "function") {
      throw new TypeError("A operação serial deve ser uma função.");
    }

    if (this.closed) {
      return Promise.reject(this.closeError);
    }

    const result = this.tail.then(() => {
      if (this.closed) {
        throw this.closeError;
      }
      return operation();
    });
    this.tail = result.catch(() => {});
    return result;
  }

  close(error) {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.closeError = error || new Error("A fila serial foi encerrada.");
  }
}
