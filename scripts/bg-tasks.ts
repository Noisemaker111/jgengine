// State for `bun run background start` / `bun run background await`: one folder per task under `.scratch/bg/`, which
// is ignored, so a background task never shows up in `git status`.
//
//   <id>/cmd.txt    the command, as it was handed over
//   <id>/out.log    its stdout and stderr, together
//   <id>/runner     the pid of the process running it
//   <id>/exit       written once, on exit, with the exit code
//   <id>/awaiter    the pid of a `background await` waiting on it, while it waits: the Stop hooks read it,
//                   so a turn that ends with the harness awaiting the task is not refused
import { readFileSync } from "node:fs";
import { join } from "node:path";

const BG_DIR = join(".scratch", "bg");

/** A task id is a folder name and nothing else: no separators, no dots, no traversal. */
export const TASK_ID = /^[a-z0-9][a-z0-9-]{5,40}$/;

export function tasksRoot(checkout: string): string {
  return join(checkout, BG_DIR);
}

export function taskDir(checkout: string, id: string): string {
  return join(tasksRoot(checkout), id);
}

/** `20261023-204501-k3f`: sortable by start time, unique enough for one machine's lanes. */
export function newTaskId(now: number = Date.now(), random: () => number = Math.random): string {
  const stamp = new Date(now).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "").replace("T", "-").toLowerCase();
  const tail = Math.floor(random() * 36 ** 3)
    .toString(36)
    .padStart(3, "0");
  return `${stamp}-${tail}`;
}

export function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** The task's exit code once it has one, else null. An empty or partial file is no code yet, never 0. */
export function readExit(dir: string): number | null {
  const text = (readText(join(dir, "exit")) ?? "").trim();
  return /^-?\d+$/.test(text) ? Number(text) : null;
}

export function readOutput(dir: string): string {
  return readText(join(dir, "out.log")) ?? "";
}

export function readCommand(dir: string): string {
  return (readText(join(dir, "cmd.txt")) ?? "").trim();
}

/** The pid of the runner watching the command, once it has recorded one. */
export function readRunner(dir: string): number | null {
  const pid = Number((readText(join(dir, "runner")) ?? "").trim());
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

export const AWAITER = "awaiter";

/** The pid of the `background await` waiting on this task, while one is waiting. */
export function readAwaiter(dir: string): number | null {
  const pid = Number((readText(join(dir, AWAITER)) ?? "").trim());
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

/** Whether `pid` still runs (EPERM means it runs as another user). */
export function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
