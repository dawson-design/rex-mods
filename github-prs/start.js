// What comes before the list: which GitHub account to show. It asks only when gh doesn't settle it.

import { BoxRenderable } from "@opentui/core";
import { startApp } from "./app.js";
import { marksFile } from "./marks.js";
import { COLOR, STRONG, button, label } from "./screen.js";
import { createSetup, createSystem, followRex, runProgram } from "./system.js";
import { tabStatus } from "./view.js";

// addable: whether this is the installed program, running in Rex. Only that can be added to Rex.
export async function start({ renderer, settings, home, claude, addable, report, run = runProgram, follow = followRex }) {
  const setup = createSetup({ run });
  const { checkouts, host: saved } = settings.load();
  report(tabStatus([]));
  renderer.once("destroy", () => report({ state: "clear" }));

  function list(host, canSwitch) {
    return startApp({
      renderer, report,
      system: createSystem({ host, checkouts, claude, run, follow }),
      store: marksFile(`${home}/.local/state/github-prs/${host}.json`),
      addon: addable ? setup : null,
      onSwitch: canSwitch ? () => choose(true) : null,
    });
  }

  async function choose(switching) {
    const { host, asked } = await chooseAccount(renderer, setup, switching);
    if (asked) settings.saveHost(host);
    return list(host, asked);
  }

  return saved ? list(saved, true) : choose(false);
}

async function chooseAccount(renderer, setup, switching) {
  for (;;) {
    try {
      const accounts = await setup.accounts();
      if (accounts.length === 1 && !switching) return { host: accounts[0].host, asked: false };
      if (accounts.length > 0) {
        const options = accounts.map(({ host, login }) => ({ text: `${host} (${login})`, value: host }));
        return { host: await question(renderer, "Which GitHub account should the list show?", options).answer, asked: true };
      }
      await question(renderer, "Sign in to GitHub to see your PRs.", [{ text: "Sign in" }]).answer;
      const waiting = question(renderer, "Finish signing in to GitHub in the new tab.", []);
      await setup.signIn().finally(waiting.close);
    } catch (e) {
      await question(renderer, e.message, [{ text: "Try again" }]).answer;
    }
  }
}

// Each option is a button, and has a key: Enter for the only one, or else its number.
function question(renderer, text, options) {
  const { promise, resolve } = Promise.withResolvers();
  const page = new BoxRenderable(renderer, {
    width: "100%", height: "100%", alignItems: "center", justifyContent: "center", gap: 1, padding: 2, backgroundColor: COLOR.background,
  });
  page.add(label(renderer, text, COLOR.text, { wrapMode: "word" }));
  options.forEach((option, at) => {
    const choice = button(renderer, () => resolve(option.value));
    choice.set(option.text, STRONG, { text: options.length === 1 ? "enter" : String(at + 1), color: COLOR.muted });
    page.add(choice.box);
  });
  const key = (event) => {
    const option = options[event.name === "return" && options.length === 1 ? 0 : Number(event.name) - 1];
    if (option) resolve(option.value);
  };
  const close = () => { renderer.keyInput.off("keypress", key); page.destroyRecursively(); };
  renderer.keyInput.on("keypress", key);
  renderer.root.add(page);
  return { answer: promise.finally(close), close };
}
