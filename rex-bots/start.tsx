// Puts the list on screen, and keeps checking for bots that are due.

import type { CliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createSignal } from "solid-js";
import { explain } from "../shared/program.ts";
import { type Checked, type Computer, checkBots } from "./check.ts";
import { BotsPage } from "./screen/list.tsx";

// Keeps calling until the function it returns is called.
type Every = (act: () => unknown) => () => void;
export const everyHalfMinute: Every = (act) => {
  const timer = setInterval(act, 30 * 1000);
  return () => clearInterval(timer);
};

type Options = Computer & Readonly<{ renderer: CliRenderer; every: Every }>;

export async function start({ renderer, every, ...computer }: Options) {
  const [checked, setChecked] = createSignal<Checked | null>(null);
  const [checkError, setCheckError] = createSignal<string | null>(null);
  const [startError, setStartError] = createSignal<string | null>(null); // until a bot starts

  async function check() {
    try {
      const result = await checkBots(computer);
      const { started } = result;
      setChecked(result);
      setCheckError(null);
      if (started) setStartError(started.error && `${started.name} didn't start. ${started.error}`);
    } catch (e) {
      setCheckError(explain(e));
    }
  }

  await check();
  renderer.once("destroy", every(check));
  await render(
    () => <BotsPage checked={checked()} error={checkError() ?? startError()} />,
    renderer,
  );
}
