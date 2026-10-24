// Последовательный исполнитель записи (7.6): одновременные события не гоняются.
// Каждая задача ждёт завершения предыдущей; отказ предыдущей не блокирует очередь.

export class WriteQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task, task);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
