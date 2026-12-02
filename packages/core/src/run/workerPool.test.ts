import { describe, expect, test } from "bun:test";

import { createWorkerPool } from "./workerPool";

type Listener = (event: { data?: unknown; message?: string; preventDefault?: () => void }) => void;

/** A worker that answers each job with its number doubled, or throws on send when told to. */
class FakeWorker {
  readonly listeners = new Map<string, Listener[]>();
  terminated = false;
  constructor(readonly refuse: (job: number) => boolean) {}
  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  postMessage(message: { id: number; job: number }): void {
    if (this.refuse(message.job)) throw new Error("could not clone");
    queueMicrotask(() => this.emit("message", { data: { id: message.id, result: message.job * 2 } }));
  }
  emit(type: string, event: Parameters<Listener>[0]): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  terminate(): void {
    this.terminated = true;
  }
}

const isNumber = (value: unknown): value is number => typeof value === "number";

describe("worker pool", () => {
  test("a job that cannot be sent rejects and frees its slot for the next", async () => {
    const pool = createWorkerPool<number, number>({ workers: 1, spawn: () => new FakeWorker((job) => job < 0) as unknown as Worker, name: "test pool", isResult: isNumber })!;
    const refused = pool.run(-1);
    const next = pool.run(21);
    await expect(refused).rejects.toThrow("test pool could not send a job: could not clone");
    expect(await next).toBe(42);
    expect(pool.state()).toEqual({ queued: 0, running: 0, workers: 0 });
  });

  test("a worker that cannot start rejects the job instead of leaving it queued", async () => {
    const pool = createWorkerPool<number, number>({ workers: 1, spawn: () => { throw new Error("no workers here"); }, name: "test pool", isResult: isNumber })!;
    await expect(pool.run(1)).rejects.toThrow("test pool could not start: no workers here");
    expect(pool.state()).toEqual({ queued: 0, running: 0, workers: 0 });
  });

  test("spreads jobs over workers up to jobsPerWorker, and a worker error rejects every job it held", async () => {
    const workers: FakeWorker[] = [];
    const pool = createWorkerPool<number, number>({
      workers: 2, jobsPerWorker: 2, name: "test pool", isResult: isNumber,
      spawn: () => {
        const worker = new FakeWorker(() => false);
        worker.postMessage = () => {};
        workers.push(worker);
        return worker as unknown as Worker;
      },
    })!;
    const jobs = [1, 2, 3, 4, 5].map((job) => pool.run(job));
    expect(workers.length).toBe(2);
    expect(pool.state()).toEqual({ queued: 1, running: 4, workers: 2 });
    workers[0]!.emit("error", { message: "boom", preventDefault: () => {} });
    // The first worker took jobs 1 and 3; the second took 2 and 4, and a fresh worker takes 5.
    await expect(jobs[0]!).rejects.toThrow("test pool failed: boom");
    await expect(jobs[2]!).rejects.toThrow("test pool failed: boom");
    expect(pool.state()).toEqual({ queued: 0, running: 3, workers: 2 });
    pool.reset();
    await Promise.allSettled(jobs);
    expect(pool.state()).toEqual({ queued: 0, running: 0, workers: 0 });
  });
});
