# rex-bots

rex-bots starts a coding agent on a schedule while Rex is open. Each bot is a Markdown file: a prompt, a cron schedule and a folder to start in. At each scheduled time, the bot's agent gets its prompt in a Rex tab. Claude runs bots unless a bot chooses another agent.

- [Quickstart](#quickstart)
- [How it works](#how-it-works)
- [Guides](#guides)
- [Reference](#reference)
- [Troubleshooting](#troubleshooting)
- [Remove rex-bots](#remove-rex-bots)

## Quickstart

You need macOS with [Homebrew](https://brew.sh), [Claude Code](https://claude.com/claude-code) or another agent, and Rex Server 0.1.0-preview.26 or newer. To check your Rex, run `rex server status` in a Rex terminal and read the `version:` line.

1. Install rex-bots:

   ```sh
   brew install dawson-design/tap/rex-bots
   ```

2. Open a Rex terminal and run:

   ```sh
   rex-bots
   ```

3. When the list asks to be added to Rex, press `y`. Bots then start whenever the Rex app is open, even with the list closed.

4. With no bots yet, the list offers one named **Check GitHub**. Press `↓` to highlight it, then `enter`, or click **Add**. It runs at 09:00 and 13:00 on weekdays and lists what's waiting for you on GitHub.

5. Press `↓` and `enter`, or click **Run now**, to run it at once.

A tab named **Check GitHub** opens in a Rex session named **Bots**. The first time, Claude asks whether you trust `~/.config/rex-bots`, and the bot's row says **Waiting for you**. Go to the tab and answer yes. Claude then checks your PRs, and later runs start without asking.

## How it works

### A bot is a file

Each bot is a Markdown file in `~/.config/rex-bots`. Its settings go between two `---` lines, and the prompt follows:

```md
---
name: Plan my day
schedule: "30 8 * * 1-5"
folder: ~/notes
---
Read today.md and suggest what to do first. Don't change any files.
```

The file name ends in `.md`. Rename a file so it doesn't end in `.md` and the bot pauses. Delete the file and the bot is gone.

### When bots start

rex-bots checks the schedules every 30 seconds. Who does the checking depends on whether you added rex-bots to Rex:

| | Bots start while |
|---|---|
| **Added to Rex** | The Rex app is open. Rex runs `rex-bots background`, which starts bots without the list. |
| **Not added** | The Rex app and the list are both open. |

The first line of the list says which applies.

A run that came due while Rex was closed happens once, when Rex opens again. A new bot, or one whose schedule you change, waits for its next time from then on, so it never runs for a time already past. A bot doesn't start again within a minute of its last start, so pressing **Run now** twice starts one run.

### Where a bot runs

Every run happens in a Rex session named **Bots**, away from your other work. The agent starts in the bot's `folder`, so that folder's `CLAUDE.md`, `AGENTS.md` and permissions apply. The agent also learns it's a bot, by name, and whether the schedule or you started it.

Each bot chooses one of two tab modes.

**`tab: new`**, the default. Each run gets its own tab and a fresh agent, and starts on time whatever earlier runs are doing. rex-bots closes a run's tab once the agent there has finished. See [Tabs rex-bots closes](#tabs-rex-bots-closes).

**`tab: same`**. The bot keeps one tab. Each run sends the prompt to the agent already there as its next message, which says whether the schedule or you started it. The agent remembers earlier runs, which suits a bot that reports what changed since last time. This mode has three costs:

- The conversation keeps growing, and what the agent saw before can steer what it does next.
- Each run's output replaces the last one's on screen.
- A run waits while the agent is working, waiting for you or idle. It starts once the agent finishes or fails, and only once, however many runs came due meanwhile.

The agent doesn't report when you're typing. A run that comes due while you type in the tab sends its prompt along with your text. If you close the tab, the next run opens a new one. So does the next run after you change the bot's `agent`, and rex-bots closes the old tab once the old agent there has finished.

### Tabs rex-bots closes

rex-bots records each tab a bot's runs open, and manages only those. When a new run starts, rex-bots closes that bot's earlier tabs where the agent has finished or failed. It leaves a tab open when:

- the agent is working or waiting for you
- the agent is idle, as when you replied to a run and it's waiting for your next message
- it's the tab you last looked at in the Bots session

rex-bots never closes a tab its runs didn't open, even one with the bot's name.

### What the list shows

Each row shows the bot's name, its schedule in words, when it runs next, and when it last started or tried to. A stripe down its left edge, in the bot's `color`, tells bots apart. Where the list is 90 columns wide or more, an icon beside the stripe shows what the bot is doing:

| Icon | Meaning |
|---|---|
| A clock | Waiting for its next run. |
| A turning ship's wheel | An agent in one of the bot's tabs is working. |
| A ringing bell | An agent in one of the bot's tabs needs an answer. |
| A thunderstorm | The bot's file has a mistake. |
| A rain cloud | The bot didn't start. |

The icons are pictures, which Rex shows in full. A terminal that can't show pictures draws them in blocks.

The row's text:

```
Check GitHub   Weekdays at 09:00, 13:00
Next: Mon Dec 08 09:00   Last: Fri Dec 05 13:00
```

A row can also say:

| Text | Meaning |
|---|---|
| **Working** | An agent in one of the bot's tabs is working. |
| **Waiting for you** | An agent in one of the bot's tabs needs an answer. This wins over Working. |
| **Next: due now** | The bot starts at the next check. |
| **Next: waits for its tab** | A `tab: same` bot is waiting for its agent to finish. |
| A red line | Why the bot didn't start, or the mistake in its file. A file with a mistake is shown by its file name. |

When something stops a bot from starting, Rex marks the list's tab. If the list is closed, rex-bots opens it in the Bots session without taking you there. It does this once for each reason, so a bot that keeps failing the same way doesn't reopen it after you close it.

## Guides

### Make a bot with your agent

The easiest way to make a bot is to describe it. Press `n` in the list, choose **New Bot…** in the command palette, or run:

```sh
rex-bots new check my PRs every weekday at 9
```

Claude opens in `~/.config/rex-bots` with the `rex-bots` skill. It asks what it can't work out, tries the commands the bot needs, shows you the file, and saves it once you agree. It also asks which commands the bot may run without asking, and which tab mode you want.

To change a bot, highlight it and press `e`. Claude opens to edit it with you.

### Write a bot by hand

Create a file such as `~/.config/rex-bots/plan-my-day.md`. Within 30 seconds, the list shows the bot's next run, or what's wrong with the file.

Write the prompt for an agent that knows nothing of your conversation. Say what to check, what to do about it, and what not to do. Say whether to close its tab when there's nothing to report.

### Try a bot now

Highlight the bot and press `enter`, or click **Run now**. From a terminal or another agent:

```sh
rex-bots run plan-my-day.md
```

`rex-bots run` exits with 1 and prints why when the bot can't start. The palette's **Run a Bot…** lets you pick a bot by name.

### Let a bot run unattended

A bot waits in its tab whenever its agent asks for permission. Two kinds of question come up:

- **Folder trust.** The first time Claude runs in a folder, it asks whether you trust it. Answer once, and later runs in that folder start without asking.
- **Command permissions.** Allow the bot's commands in the folder's `.claude/settings.local.json`. Name specific commands, such as `Bash(gh pr list *)`.

Don't allow all of `rex`, `gh` or a shell. `rex` can type into any terminal, and `gh` can change things on GitHub.

Adding Check GitHub writes `~/.config/rex-bots/.claude/settings.local.json`, which lets Claude run `gh search prs` and `gh pr view` there. It applies to every Claude that starts in `~/.config/rex-bots`, including other bots in that folder and the tabs that **New bot** and **Edit** open. If the file already exists, rex-bots leaves it alone.

### Find out why a bot didn't run

Open the list. A bot that didn't start has a red line under its row that says why, such as:

```
Plan my day didn't start. Its folder, /Users/you/notes, isn't there.
```

A file with a mistake shows its file name and the mistake instead. `rex-bots run FILE` prints the same reason. A row that says **Waiting for you** has a run waiting on a question in its tab: go to the **Bots** session and answer it.

### Pause or remove a bot

To pause a bot, rename its file so it doesn't end in `.md`, such as `plan-my-day.md.off`. Rename it back to resume. To remove a bot, delete its file. The list catches up within 30 seconds.

### Run a bot with another agent

Set `agent` in the bot's file:

```md
---
name: Nightly triage
schedule: "0 22 * * *"
folder: ~/src/api
agent: codex
---
```

Claude gets the bot's instructions as a system prompt. Other agents get them at the start of the prompt.

rex-bots can tell a run has finished only when the agent reports its status to Rex. Claude does, and so does Codex 0.174 or newer. For any other agent:

- rex-bots never closes the bot's tabs
- the row never says **Working**
- the bot can't use `tab: same`

## Reference

### Bot file

| Key | Required | Description |
|---|---|---|
| `name` | Yes | The bot's name, and the name of its tab. One line, not starting with `-`. Each bot needs its own. |
| `schedule` | Yes | A cron schedule in your time zone, in quotes, such as `"0 9 * * 1-5"`. |
| `folder` | Yes | Where the agent starts. Starts with `/` or `~/`. If it's missing, the bot doesn't start. |
| `agent` | No | `claude` (default), `codex`, `gemini`, `copilot`, `pi` or `cursor`, or a command as a list, such as `["my-agent", "--fast"]`, which gets the prompt last. |
| `tab` | No | `new` (default) or `same`. `same` needs an agent that reports its status. |
| `color` | No | The color of the bot's stripe in the list: `orange`, `pink`, `violet`, `blue`, `green` or `yellow`. `auto` (default) picks one from the bot's file name. |
| *(body)* | Yes | The prompt, below the settings. |

When two files share a name, the first keeps it, and the second shows a mistake.

### Schedules in words

The list describes common schedules in words, and shows nothing for the rest:

| Schedule | Shown as |
|---|---|
| `"0 9 * * 1-5"` | Weekdays at 09:00 |
| `"0 9,13 * * 1-5"` | Weekdays at 09:00, 13:00 |
| `"30 8 * * *"` | Every day at 08:30 |
| `"0 10 * * 1,3"` | Mon, Wed at 10:00 |
| `"15 * * * *"` | Every hour |
| `"*/15 * * * *"` | Every 15 minutes |

### Keys

The list works with the keys or the mouse. The foot of the list names the keys.

| Key | Action |
|---|---|
| `↑` `↓` | Move between bots. |
| `enter` | Run the bot now. On a file with a mistake, open it for editing. On the example, add it. |
| `e` | Edit the bot with Claude. |
| `n` | Make a new bot with Claude. |
| `y` / `n` | Add bots to Rex, or decide later, while the list asks. |
| `q` or `Ctrl-C` | Close the list. |

### Command line

```sh
rex-bots                 # open the list, in a Rex terminal
rex-bots list            # print the bots as JSON
rex-bots run FILE        # start the bot in FILE now, as Run now does
rex-bots new [WHAT...]   # open Claude to make a bot, as New bot does
rex-bots --help          # print the usage
rex-bots --version       # print the version
```

`rex-bots list` prints each bot's file, name and schedule in words, and leaves out files with a mistake:

```json
[{"file":"check-github.md","name":"Check GitHub","schedule":"Weekdays at 09:00, 13:00"}]
```

`rex-bots run` exits with 0 when the bot starts, and with 1 and a reason on stderr when it doesn't. `rex-bots new` writes the skill first. If it can't, it still opens Claude, then prints why on stderr and exits with 0.

Rex runs `rex-bots background` itself, to start bots without the list. You don't run it.

### Command palette

Once added to Rex, the palette has:

| Action | What it does |
|---|---|
| **Bots** | Goes to the open list in any session, or opens one. |
| **Run a Bot…** | Starts the bot you pick. |
| **New Bot…** | Asks what the bot should do, then opens Claude to make it. |

Scripts and agents can run the same actions with `rex do`, giving the answer as an argument instead of picking it:

```sh
rex do rex_bots_run file=plan-my-day.md
rex do rex_bots_new what="check my PRs every weekday at 9"
```

### Files rex-bots writes

| Path | What |
|---|---|
| `~/.config/rex-bots/*.md` | Your bots. |
| `~/.config/rex-bots/.claude/settings.local.json` | Check GitHub's permissions, when you add it and the file isn't there. |
| `~/.local/state/rex-bots` | When each bot last started, and the tabs its runs opened. While a bot starts, a lock and a file naming the bot, so a start that stops halfway doesn't run twice. The background program's PID. |
| `~/.claude/skills/rex-bots` and `~/.agents/skills/rex-bots` | A skill that tells your agents how to make and run bots. Written when the list starts, and before `rex-bots new` opens Claude. |
| `rex-bots.lua` beside Rex's `init.lua` | The Rex add-on, plus a `require("rex-bots")` line in `init.lua`. Written when you add bots to Rex. |

Each new version of rex-bots writes `rex-bots.lua` again when the list starts, which replaces changes you made by hand. The file keeps the `PATH` your terminal had when you added bots, since Rex's server has a bare one. Rex starts bots with that `PATH`, so if `claude` or `rex-bots` moves, remove rex-bots from Rex and add it again.

### Upgrades

When a new version's list starts, it rewrites `rex-bots.lua` and Rex swaps the background program for the new one. If the old program doesn't stop, or Rex can't load the new file, the list says so and retries each time it starts.

With two versions installed, an older list leaves a newer version's file alone. To go back to an older version, delete `rex-bots.lua`, then open the older list. It writes its own file with your terminal's `PATH`.

## Troubleshooting

| What you see | What to do |
|---|---|
| `… didn't start. Its folder, …, isn't there.` | Create the folder, or change `folder` in the bot's file. |
| `… already has a bot named "…".` | Give one of the two bots another `name`. |
| `There's no bot in plan-my-day.md.` | Check the file name with `rex-bots list`. |
| `… started less than a minute ago.` | Wait a minute. This stops one press from starting two runs. |
| `Another bot is still starting. Try again in a moment.` | Try again. Only one bot starts at a time. |
| `Rex can't be reached, so … didn't start.` | Open the Rex app, or check `rex server status`. |
| `… didn't start. claude is not on PATH.` | Install the agent. If you moved it since adding bots to Rex, remove rex-bots from Rex and add it again. |
| `Rex isn't starting bots without this list.` | Run `rex config reload`. |
| `"tab: same" needs an agent that says when it has finished` | Use `tab: new`, or an agent that reports its status, such as `claude` or `codex`. |
| A bot's tab sits on a question. | Answer it. To stop it asking, trust the folder and allow the bot's commands. See [Let a bot run unattended](#let-a-bot-run-unattended). |
| A bot's tabs never close. | Its agent doesn't report its status to Rex. Close them yourself, or use Claude or Codex 0.174 or newer. |
| `This needs a newer Rex than … Update Rex, and restart it if you already have.` | Update the Rex app, then restart Rex so its new server runs. Check with `rex server status`. |

## Related

[rex-prs](rex-prs.md) lists your PRs in a tab and starts an agent to review or revise one. It suits PRs you want to act on now. A bot such as Check GitHub suits a regular look at what's waiting.

## Remove rex-bots

1. Delete `rex-bots.lua` beside Rex's `init.lua`, and the `require("rex-bots")` line in `init.lua`.
2. Run `rex config reload`.
3. Stop the background program, which otherwise runs until Rex's server stops:

   ```sh
   pkill -U "$(id -u)" -f '^([^ ]*/)?rex-bots background$'
   ```

4. Run `brew uninstall rex-bots`.
5. To remove your bots and data too, delete `~/.config/rex-bots`, `~/.local/state/rex-bots` and the two `rex-bots` skill folders.
