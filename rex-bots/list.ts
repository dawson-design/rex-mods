// The list's state, and what each click does to it.

import { batch, createSignal } from "solid-js";
import { explain, giveUpAfter } from "../shared/program.ts";
import { rexTooOld } from "../shared/rex/command.ts";
import { isRunning, RUNNING } from "./background.ts";
import {
  type Activity,
  type Checked,
  type Computer,
  checkBots,
  REX_ANSWER_MS,
  readActivity,
  runBot,
  whyNotStarted,
} from "./check.ts";
import { askClaude, askForBot } from "./claude.ts";
import { addExample, hasSettings, installSkill, makeBotsFolder } from "./files.ts";
import { type RexBotsAddon, SwapNotDone } from "./rex/config.ts";
import { oneAtATime } from "./watch.ts";

// What went wrong in the last click, the last check, and as the list started: as it asked Rex,
// and in the upgrade.
type Errors = Readonly<Record<"click" | "check" | "load" | "upgrade", string | null>>;

// A bot's start fails wherever it was tried, so the reason is kept with its runs until it starts.
function startError(checked: Checked | null) {
  if (!checked) return null;
  return checked.files.map((file) => whyNotStarted(checked, file)).find(Boolean) ?? null;
}

// The old program ignored being told to stop, so the remedy kills it. It finds the program as
// the list does: only yours, wherever it's installed.
const OLD_PROGRAM_RUNNING =
  "rex-bots.lua is up to date, but the old program that starts bots didn't stop. It runs until " +
  `Rex's server stops. To swap it now, run: pkill -KILL -U "$(id -u)" -f '${RUNNING}'; rex config reload`;

async function update(addon: RexBotsAddon) {
  const updated = await addon.update();
  if (updated === "old program running") throw new SwapNotDone(OLD_PROGRAM_RUNNING);
  return updated;
}

export type List = ReturnType<typeof createList>;

// addon: null when the list can't be added to Rex.
export function createList(computer: Computer, addon: RexBotsAddon | null) {
  const { home } = computer;
  const [checked, setChecked] = createSignal<Checked | null>(null);
  const [errors, setErrors] = createSignal<Errors>({
    click: null,
    check: null,
    load: null,
    upgrade: null,
  });
  const [offering, setOffering] = createSignal(false); // to be added to Rex
  const [added, setAdded] = createSignal(false); // so Rex starts bots without the list
  const [running, setRunning] = createSignal(false); // whether the program that starts them is
  const [tooOld, setTooOld] = createSignal<string | null>(null); // why this Rex can't start Claude
  const [activity, setActivity] = createSignal<Activity>(new Map());
  const [settingsThere, setSettingsThere] = createSignal(false); // which the example keeps
  const report = (latest: Partial<Errors>) => setErrors((errors) => ({ ...errors, ...latest }));
  // How many times lookAtTabs has begun to read the bots' tabs, and whether it's reading them.
  // A read that hangs would leave it reading, and each check would then leave its activity
  // unshown, so each rex call gives up as a start's do. So do the list's other calls as it starts
  // and checks, so a hang can't hold those up for good.
  let [looks, looking] = [0, false];
  const askRex = giveUpAfter(REX_ANSWER_MS, computer.run);
  const lookAtTabs = oneAtATime(async () => {
    [looks, looking] = [looks + 1, true];
    try {
      setActivity(await readActivity(askRex, checked()?.files ?? []));
    } finally {
      looking = false;
    }
  });

  // A check reads the bots' tabs too, so what it found is shown as it is, unless lookAtTabs read
  // them while the check went on, such as while a bot started. Either could have read them last,
  // so lookAtTabs reads them again. begun: how many times lookAtTabs had begun when the check did.
  function show(found: Checked, begun: number) {
    const overlapped = looking || looks !== begun;
    batch(() => {
      setChecked(found);
      if (!overlapped) setActivity(found.activity);
    });
    if (overlapped) void lookAtTabs();
  }

  // A check and a Run now each read the runs and then show them, so they take turns. Otherwise
  // one that read the runs first could show them last, and undo what the other showed.
  let turn: Promise<unknown> = Promise.resolve();
  function inTurn<T>(job: () => Promise<T>) {
    const mine = turn.then(job);
    turn = mine.catch(() => {});
    return mine;
  }

  // Everything a check finds changes at once, so Rex's tab never shows a problem halfway through.
  async function check() {
    try {
      await inTurn(async () => {
        const begun = looks;
        const [found, isUp] = [await checkBots(computer), await isRunning(askRex)];
        const swapped = await isSwapDone();
        const settings = hasSettings(home);
        batch(() => {
          show(found, begun);
          setRunning(isUp);
          setSettingsThere(settings);
          report(swapped ? { check: null, upgrade: null } : { check: null });
        });
      });
    } catch (e) {
      report({ check: explain(e) });
      await lookAtTabs(); // which a check that worked would have read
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

  // The question goes while Rex adds the list, so a second answer, as from a key held down,
  // doesn't add it again. It comes back if adding fails.
  async function add() {
    if (!addon || !offering()) return;
    setOffering(false);
    try {
      await addon.add();
    } catch (e) {
      setOffering(true);
      throw e;
    }
    batch(() => {
      setAdded(true);
      setRunning(true); // Rex has just started it, and the next check finds out if it didn't
    });
  }

  // Rex says as the list starts whether it's too old, and whether the list is added, so is to be
  // upgraded. When it can't, the list can't tell, which stays a problem until it starts again.
  // Agents need the skill whether or not the list is added to Rex, and an upgrade can change
  // it, so the installed program writes it again at each start. That doesn't stop bots, so what
  // goes wrong there is said as for a click.
  async function load() {
    const say = (e: unknown) => report({ load: explain(e) });
    await rexTooOld(askRex).then((why) => setTooOld(why), say);
    if (!addon) return;
    const state = await addon.state().catch(say);
    setOffering(state === "not added");
    setAdded(state === "added");
    await click(() => installSkill(home));
  }

  // An upgrade can change what's added to Rex too, and swap the program that starts bots. Rex
  // starts the new one a moment after it reloads its config, so the list says it's running, as
  // add does, and the next check finds out if it isn't.
  async function upgrade() {
    if (!addon || !added()) return;
    if ((await update(addon)) === "updated") setRunning(true);
  }

  // What goes wrong in an upgrade stays until the list starts again. When it's that the swap the
  // upgrade began isn't done, it goes once a check finds the swap done, as when you've run what
  // it said, but not when it's anything else, such as rex-bots.lua not being updated.
  let swapNotDone = false;
  const upgrading = () =>
    upgrade().catch((e: unknown) => {
      swapNotDone = e instanceof SwapNotDone;
      report({ upgrade: explain(e) });
    });
  async function isSwapDone() {
    if (!addon || !swapNotDone) return false;
    return addon.swapped().catch(() => false); // and what went wrong stays
  }

  // Rex was told to start bots, but the program that does it isn't there.
  const stopped = () =>
    added() && !running()
      ? "Rex isn't starting bots without this list. To start that again, run: rex config reload"
      : null;

  // What goes wrong that stops the list and Rex alike, in the order it's said.
  const blocking = () => tooOld() ?? errors().load ?? errors().upgrade ?? errors().check;

  // What stops bots from starting. A click that goes wrong isn't, as the person is looking, but
  // an upgrade that goes wrong as the list starts can leave the old program starting bots, and
  // when Rex didn't say what the list asked as it started, the list can't tell.
  const problem = () => blocking() ?? startError(checked()) ?? stopped();

  const ask = (tab: string, request: string) =>
    click(() => askClaude(computer, makeBotsFolder(home), tab, request));

  return {
    checked,
    settingsThere,
    offering,
    running,
    activity,
    problem,
    // What the list says above the bots: each bot's row says why it didn't start, so not that.
    error: () => errors().click ?? blocking() ?? stopped(),
    check,
    finished: () => turn, // once the check or Run now that's going on is done
    lookAtTabs,
    load,
    upgrade: upgrading, // after a check, as it can wait for the old program
    add: () => click(add),
    notNow: () => setOffering(false), // asked again at the next start
    addExample: () => click(() => addExample(home)).then(check),
    runNow: (file: string) =>
      click(() =>
        inTurn(async () => {
          const begun = looks;
          show(await runBot(computer, file), begun);
        }),
      ),
    newBot: () => click(() => askForBot(computer, makeBotsFolder(home), null)),
    edit: (file: string) => ask(`Edit ${file}`, `help me edit the bot in ${file}.`),
  };
}
