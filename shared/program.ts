// Runs other programs, and reads what they print.

import type { z } from "zod";

export type Result = Readonly<{ code: number; stdout: string; stderr: string }>;
export type Run = (
  argv: readonly string[],
  options?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number },
) => Promise<Result>;

// The code of a program stopped because it didn't answer in time, as the timeout command gives.
export const TIMED_OUT = 124;

// A failure the list shows as is.
export class Failure extends Error {}

export function explain(e: unknown) {
  if (e instanceof Failure) return e.message;
  return `Unexpected error: ${e instanceof Error ? e.message : e}`;
}

export const errorCode = (e: unknown) => (e instanceof Error && "code" in e ? e.code : null);

// A program that isn't there gives code 127, as it would in a shell. One given timeoutMs, in
// milliseconds, that hasn't ended by then is killed, and gives TIMED_OUT.
export const runProgram: Run = async (argv, { cwd, env, timeoutMs } = {}) => {
  try {
    const child = Bun.spawn([...argv], {
      ...(cwd ? { cwd } : {}),
      env: { ...process.env, ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    let timedOut = false;
    const kill = () => {
      timedOut = true;
      child.kill("SIGKILL");
    };
    const timer = timeoutMs === undefined ? undefined : setTimeout(kill, timeoutMs);
    try {
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      return { code: timedOut ? TIMED_OUT : code, stdout, stderr };
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    if (errorCode(e) !== "ENOENT") throw e;
    return { code: 127, stdout: "", stderr: `${argv[0]} is not on PATH.` };
  }
};

/**
 * Runs programs as run does, but gives each one only so long to answer, unless the call gives
 * its own time limit.
 * @param ms how long each program has, in milliseconds.
 * @param run what runs the programs.
 * @returns a Run whose programs are stopped, and give TIMED_OUT, once their time is up.
 */
export const giveUpAfter =
  (ms: number, run: Run): Run =>
  (argv, options) =>
    run(argv, { timeoutMs: ms, ...options });

// null when the text isn't JSON, or isn't what the schema describes.
export function readJson<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    return schema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

export const firstLine = (text: string) => text.trim().split("\n", 1)[0] ?? "";
