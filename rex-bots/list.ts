// The list's state, and what each click does to it.

import { createSignal } from "solid-js";
import { explain } from "../shared/program.ts";
import type { Addon } from "../shared/rex/addon.ts";
import { type Checked, type Computer, checkBots } from "./check.ts";
import { askClaude } from "./claude.ts";
import { addExample, installSkill, makeBotsFolder } from "./files.ts";

// What went wrong in the last click and the last check, and in a bot's start until one starts.
type Errors = Readonly<Record<"click" | "check" | "start", string | null>>;

export type List = ReturnType<typeof createList>;

// addon: null when the list can't be added to Rex.
export function createList(computer: Computer, addon: Addon | null) {
  const { home } = computer;
  const [checked, setChecked] = createSignal<Checked | null>(null);
  const [errors, setErrors] = createSignal<Errors>({ click: null, check: null, start: null });
  const [offering, setOffering] = createSignal(false); // to be added to Rex, before anything else
  const report = (latest: Partial<Errors>) => setErrors((errors) => ({ ...errors, ...latest }));

  async function check() {
    try {
      const result = await checkBots(computer);
      const { started } = result;
      setChecked(result);
      report({ check: null });
      if (started)
        report({ start: started.error && `${started.name} didn't start. ${started.error}` });
    } catch (e) {
      report({ check: explain(e) });
    }
  }

  async function click(act: () => unknown) {
    try {
      await act();
      report({ click: null });
    } catch (e) {
      report({ click: explain(e) });
    }
  }

  async function add() {
    await addon?.add();
    installSkill(home);
    setOffering(false);
  }

  // An upgrade can change the skill, so it's written again at each start.
  async function load() {
    if (!addon) return;
    if (await addon.isAdded()) installSkill(home);
    else setOffering(true);
  }

  const ask = (tab: string, request: string) =>
    click(() => askClaude(computer, makeBotsFolder(home), tab, request));

  return {
    checked,
    offering,
    error: () => errors().click ?? errors().check ?? errors().start,
    check,
    load: () => click(load),
    add: () => click(add),
    addExample: () => click(() => addExample(home)).then(check),
    newBot: () => ask("New bot", "help me create a bot."),
    edit: (file: string) => ask(`Edit ${file}`, `help me edit the bot in ${file}.`),
  };
}
