# rex-bots

Starts a coding agent, Claude unless a bot chooses another, on a schedule in [Rex](https://www.superlogical.com/rex), such as to check GitHub every morning. Each bot is a prompt with a schedule, and you make and change bots by talking to your agent.

## Install

```sh
brew install dawson-design/tap/rex-bots
```

Bots need [Claude Code](https://claude.com/claude-code), or the agent each bot chooses, and Rex Server 0.1.0-preview.26 or newer. To see which Rex is running, run `rex server status` in a Rex terminal and read its `version:` line. After updating the Rex app, restart Rex so its new server runs. That oldest version comes from Rex's changelog, which adds the `--env` flag the mods use there; nobody has tried that version itself yet. On an older Rex, the list says it needs a newer one.

Then run `rex-bots` in a Rex terminal to open the list of bots. Press `q` or Ctrl-C to close it. The list takes its colors from your terminal's theme, and repaints when you switch between light and dark. With no bots yet, the list offers one to start with, named Check GitHub.

Adding Check GitHub also writes `~/.config/rex-bots/.claude/settings.local.json`, which lets Claude run `gh search prs` and `gh pr view` there without asking. This applies to every Claude that starts in `~/.config/rex-bots`, including other bots with that folder and the tabs that **New bot** and **Edit** open. If the file is already there, rex-bots leaves it as it is.

## Add it to Rex

The first time, the list asks whether to add bots to Rex. Press `y` to add them, or `n` to decide later.

- **Added:** Rex starts bots whenever the Rex app is open, even with the list closed. The list comes back after Rex restarts. The command palette has:
  - **Bots**, which goes to the list in any session, or opens it.
  - **Run a Bot…**, which starts the bot you pick.
  - **New Bot…**, which asks what the bot should do, then opens Claude to make it.
- **Not added:** bots start only while the list is open. The list asks again the next time it starts.

Rex starts bots with the `PATH` your terminal had when you added them, and the palette runs `rex-bots` with it too. If `claude` or `rex-bots` moves later, undo this and add them again.

Each new version of rex-bots writes `rex-bots.lua` again when the list starts, so it replaces changes you made to that file by hand. With two versions installed, an older one's list leaves a newer one's file as it is, since it can't tell whether you still use the newer one. It keeps the `PATH`, and Rex swaps the program that starts bots for the new version's. If the old program doesn't stop, or Rex can't load the new file once it has, the list says so, and tries again each time it starts until the swap is done. If you swap it yourself, as the list says how, the list stops saying so at its next check, once the new program has written its PID. If it couldn't, the list says so until it next starts, and then has Rex start that program again. After that, it leaves the program Rex starts alone.

After you go back to an older version, delete `rex-bots.lua` beside Rex's `init.lua`, then open the list. It writes the older version's file, with your terminal's `PATH`, as when you added bots, and Rex swaps the program that starts bots.

## Bots

A bot is a Markdown file in `~/.config/rex-bots`:

```md
---
name: Plan my day
schedule: "30 8 * * 1-5"
folder: ~/notes
---
Read today.md and suggest what to do first. Don't change any files.
```

- `name` is also the name of the bot's tab, so each bot needs its own.
- `schedule` is a cron schedule in your time zone.
- `folder` is where the agent starts, so that folder's `CLAUDE.md` and permissions apply. If it isn't there, the bot doesn't start.
- `agent` is the agent that runs the bot: `claude`, `codex`, `gemini`, `copilot`, `pi` or `cursor`, or a command as a list, such as `["my-agent", "--fast"]`, which gets the prompt last. It's `claude` when it's left out. See [Other agents](#other-agents).
- `tab` is `new` or `same`, and `new` when it's left out. See [A new tab or the same tab](#a-new-tab-or-the-same-tab).
- `color` is the color of the bot's robot in the list: `orange`, `pink`, `violet`, `blue`, `green` or `yellow`. It's `auto` when it's left out, which picks one from the bot's file name.
- The rest is the prompt.

**New bot** and **Edit** in the list open Claude to write the file with you. **Run now** starts a bot at once, so you can try it before its time comes.

You can use the list with the keys or the mouse. The foot of the list names the keys:

- **↑↓** move between the bots.
- **enter** runs the bot you're on, the same as **Run now**. On a file with a mistake, it opens the file for editing, and on the example it adds the example.
- **e** edits the bot you're on.
- **n** makes a new bot. While the list asks to be added to Rex, **y** and **n** answer it.
- **q** closes the list. To pause a bot, rename its file so it doesn't end in `.md`. To remove it, delete the file.

## Commands

```sh
rex-bots                 # open the list, in a Rex terminal
rex-bots list            # print the bots as JSON
rex-bots run FILE        # start the bot in FILE now, as Run now does
rex-bots new [WHAT...]   # open Claude to make a bot, as New bot does
rex-bots --help          # print how to use rex-bots
rex-bots --version       # print its version
```

`rex-bots list` leaves out a bot whose file has a mistake. When a bot doesn't start, `rex-bots run` prints why and exits with 1. With WHAT, `rex-bots new` tells Claude what the bot should do. When it can't write the skill first, it still opens Claude, then prints why on stderr and exits with 0. The palette's **New Bot…** doesn't show that, but the list says why when it next starts. Rex runs `rex-bots background` itself, to start bots without the list.

## When a bot runs

At each scheduled time, the bot's prompt goes to its agent in a Rex session named Bots, away from your other work: in a new tab, or in the bot's own tab when it has `tab: same`.

### A new tab or the same tab

Each bot picks one. Each has a cost.

- **`tab: new`**, the default. Each run has its own tab and a fresh Claude, so a bot starts at its time whatever its earlier runs are doing. Tabs would pile up, so rex-bots closes a bot's tabs once Claude in them has finished, as below. A tab where you're still talking to Claude stays open until you close it.
- **`tab: same`**. The bot keeps one tab, and each run sends the prompt to the Claude already there, as the next message, starting with a line that says whether the schedule or you started it. Claude remembers earlier runs, which suits a bot that reports what changed since last time. But the conversation keeps growing, the next run's output takes the place of the last one's on screen, and what Claude saw before can steer what it does next. A run waits while Claude there is working, waiting for you or idle. It starts once Claude says it's done or has failed, and once only, however many times came meanwhile. Claude doesn't say when you're typing, so a run that comes due while you type a message in the tab sends the bot's prompt along with what you've typed. Until then, the bot's row says **Next: waits for its tab**, and **Run now** says why it won't start. If you close the tab, the next run opens a new one. So does the next run after you change the bot's `agent`, and rex-bots closes the old tab once the old agent there has finished.

### Tabs rex-bots closes

rex-bots remembers each tab a bot's runs open, and manages only those. Once a run has started, it closes the bot's earlier tabs where Claude says it's done or has failed. This happens for **Run now** too. A tab where Claude is still working, waiting for you or idle stays open. Claude is idle while it waits for your next message, as when you've replied to a run. The tab you last looked at in the Bots session stays open too. rex-bots never closes a tab its runs didn't open, even one with the bot's name.

- A run that came due with no Rex app open happens once, when one is open again.
- While any of a bot's tabs is working or waiting for you, its row in the list says **Working** or **Waiting for you**. Waiting wins, as it needs you.
- A bot doesn't start again within a minute of starting, whether by its schedule, **Run now** or `rex-bots run`, so pressing **Run now** twice starts one run.
- The first time Claude runs in a folder, it asks whether you trust that folder, and the run waits there until you answer. Once you have, runs in that folder start without asking.
- A bot that needs your permission for a command waits in its tab until you answer. To let it run on its own, allow those commands in `.claude/settings.local.json` in the bot's folder.
- When something stops bots from starting, such as a bot that didn't start, the list says what's wrong and Rex marks the list's tab. If a bot can't start and the list isn't open, rex-bots opens it in the Bots session without taking you there. It does this once for each reason, so bots that keep failing the same way don't open it again after you close it. If the list can't open, the next start that fails tries again.

## Other agents

A bot runs with any agent its file chooses. Claude gets the bot's instructions apart from its prompt. Other agents get them at the start of the prompt.

rex-bots can tell when a run has finished only when the agent tells Rex what it's doing. Claude does, and so does Codex 0.174 or newer. For any other agent, rex-bots never closes the bot's tabs, its row never says **Working**, and the bot can't have `tab: same`.

## What it writes

- Your bots, in `~/.config/rex-bots`.
- When you add Check GitHub, `~/.config/rex-bots/.claude/settings.local.json`, unless it's already there.
- When each bot last started, in `~/.local/state/rex-bots`, and two files there while a bot starts: one so two programs don't start bots at once, and one naming the bot, so a start that stops halfway doesn't start it twice. The program that starts bots writes its PID there too, so a new version can tell it from an old one, and while a new version swaps that program, a file there says so.
- A skill named `rex-bots`, in `~/.claude/skills` and `~/.agents/skills`, each time the list starts, and before `rex-bots new` or **New Bot…** opens Claude. The skill tells your agents how to make and run bots.
- When you add bots to Rex, a file named `rex-bots.lua` beside Rex's `init.lua`, and a line in `init.lua` that loads it. Each new version of the list writes `rex-bots.lua` again, which replaces changes made by hand.

To undo adding bots to Rex, delete `rex-bots.lua` and the `require("rex-bots")` line, then run `rex config reload`. The program that starts bots keeps running until Rex's server stops. To stop it now:

```sh
pkill -U "$(id -u)" -f '^([^ ]*/)?rex-bots background$'
```
