// Runs other programs, and reads what they print.

import type { z } from "zod";

export type Result = Readonly<{ code: number; stdout: string; stderr: string }>;
export type Run = (
  argv: readonly string[],
  options?: { cwd?: string; env?: Record<string, string> },
) => Promise<Result>;

// A failure the list shows as is.
export class Failure extends Error {}

export function explain(e: unknown) {
  if (e instanceof Failure) return e.message;
  return `Unexpected error: ${e instanceof Error ? e.message : e}`;
}

export const errorCode = (e: unknown) => (e instanceof Error && "code" in e ? e.code : null);

// A program that isn't there gives code 127, as it would in a shell.
export const runProgram: Run = async (argv, { cwd, env } = {}) => {
  try {
    const child = Bun.spawn([...argv], {
      ...(cwd ? { cwd } : {}),
      env: { ...process.env, ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { code, stdout, stderr };
  } catch (e) {
    if (errorCode(e) !== "ENOENT") throw e;
    return { code: 127, stdout: "", stderr: `${argv[0]} is not on PATH.` };
  }
};

// null when the text isn't JSON, or isn't what the schema describes.
export function readJson<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    return schema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

export const firstLine = (text: string) => text.trim().split("\n", 1)[0] ?? "";
