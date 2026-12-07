# rex-bots

Starts Claude on a schedule in [Rex](https://www.superlogical.com/rex), such as to check GitHub every morning. Each bot is a prompt with a schedule, and you make and change bots by talking to your agent.

## Install

```sh
brew install dawson-design/tap/rex-bots
```

Bots need [Claude Code](https://claude.com/claude-code) and Rex Server 0.1.0-preview.26 or newer. To see which Rex is running, run `rex server status` in a Rex terminal and read its `version:` line. After updating the Rex app, restart Rex so its new server runs. That oldest version comes from Rex's changelog, which adds the `--env` flag the mods use there; nobody has tried that version itself yet. On an older Rex, the list says it needs a newer one.

Then run `rex-bots` in a Rex terminal to open the list of bots. Press `q` or Ctrl-C to close it. With no bots yet, the list offers one to start with, named Check GitHub.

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
- `folder` is where Claude starts, so that folder's `CLAUDE.md` and permissions apply.
- The rest is the prompt.

**New bot** and **Edit** in the list open Claude to write the file with you. **Run now** starts a bot at once, so you can try it before its time comes. To pause a bot, rename its file so it doesn't end in `.md`. To remove it, delete the file.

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

At each scheduled time, the bot's prompt goes to Claude in a new tab. The tab opens in a Rex session named Bots, away from your other work.

Once the new tab is open, rex-bots closes the bot's earlier tabs where Claude says it's done or has failed. This happens for **Run now** too. A tab where Claude is still working, waiting for you or idle stays open. Claude is idle while it waits for your next message, as when you've replied to a run. A tab without Claude in it stays open too, and so does the tab you last looked at in the Bots session.

- A run that came due with no Rex app open happens once, when one is open again.
- A bot doesn't start again while its last run is still working or waiting for you. Until then, its row in the list says **Working** or **Waiting for you**. Claude takes a few seconds to start, so a bot doesn't start again within a minute of starting either, whether by its schedule, **Run now** or `rex-bots run`.
- A bot that needs your permission for a command waits in its tab until you answer. To let it run on its own, allow those commands in `.claude/settings.local.json` in the bot's folder.
- When something stops bots from starting, such as a bot that didn't start, the list says what's wrong and Rex marks the list's tab. If a bot can't start and the list isn't open, rex-bots opens it in the Bots session without taking you there. It does this once for each reason, so bots that keep failing the same way don't open it again after you close it. If the list can't open, the next start that fails tries again.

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
