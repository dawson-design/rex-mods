# rex-prs

rex-prs is a Rex tab that lists your open GitHub PRs and the PRs waiting for your review. Press `c` on a PR and a coding agent starts on it in its own tab. On someone else's PR, the agent reviews it. On one of yours, it works on the feedback.

- [Quickstart](#quickstart)
- [How it works](#how-it-works)
- [Guides](#guides)
- [Reference](#reference)
- [Troubleshooting](#troubleshooting)
- [Upgrading from github-prs](#upgrading-from-github-prs)
- [Remove rex-prs](#remove-rex-prs)

## Quickstart

You need macOS with [Homebrew](https://brew.sh), and Rex Server 0.1.0-preview.26 or newer. To check your Rex, run `rex server status` in a Rex terminal and read the `version:` line.

1. Install rex-prs. Homebrew installs the [GitHub CLI](https://cli.github.com) with it.

   ```sh
   brew install dawson-design/tap/rex-prs
   ```

2. Open a Rex terminal and run:

   ```sh
   rex-prs
   ```

   The list loads your PRs from GitHub. If `gh` isn't signed in yet, the list first offers to open a tab where you sign in. When you close that tab, the list loads your PRs.

3. When the list asks to be added to Rex, press `y` or click **Add**. It then appears in the command palette as **GitHub PRs**, and comes back after Rex restarts.

4. Highlight a PR under **To review** and press `c`. On your own PRs, `c` works only on one with feedback, marked **Revise**.

5. The first time, rex-prs finds your clone of the PR's repo and asks whether to add the folder that holds it, such as *Found acme/api in ~/src. Add ~/src to your clone folders and start Claude?* Press `y` or click **Add**. See [Point rex-prs at your clones](#point-rex-prs-at-your-clones).

A tab named `Review acme/api#12` opens, with Claude reviewing the PR in your clone at `~/src/api`.

To switch back to that tab from the list later, turn on **Remote Control** in Rex.app's Settings under General. See [Start an agent on a PR](#start-an-agent-on-a-pr).

## How it works

### The three views

The list has three views, named at its top: **All** and **Tagged** under **To review**, then **My PRs**. Each shows how many PRs it holds. Press `←` or `→` to switch between them.

| View | Shows |
|---|---|
| **All** | Every open PR where someone asked you, or a team you're in, to review it. |
| **Tagged** | Only the PRs that ask for your review by name. |
| **My PRs** | The open PRs you opened. |

Each view shows the newest activity first. A PR in both searches appears once, under review.

### What a row tells you

Each row shows the repo and number, the title, and how long ago the PR changed. On a PR waiting for your review, it also names the author. A PR from Dependabot says **Dependabot**.

A stripe down the row's left edge, in a color picked from the repo's name, tells repos apart: every PR from one repo has the same color. Where the list is 90 columns wide or more, an icon beside the stripe shows the PR's most pressing state, drawn after the icon GitHub uses for it. The first of these that applies:

| Icon | Meaning |
|---|---|
| A ringing bell | The agent in the PR's tab needs an answer. |
| A turning gear | The agent in the PR's tab is working. |
| An x in a circle | Checks are failing, the PR has conflicts, or the agent failed. |
| A page with a plus and a minus | A reviewer asked for changes. |
| A dot in a ring | Checks are still running. |
| A tick in a circle | Someone approved your PR. |
| An eye | Someone asked you to review it. |
| The pull request mark, dotted | Your PR is a draft. |
| The pull request mark | Your PR is waiting for reviewers. |

The icons are pictures, which Rex shows in full. A terminal that can't show pictures draws them in blocks.

Badges appear only when a PR differs from the usual case of passing checks and waiting for review:

| Badge | Meaning |
|---|---|
| **Draft** | The PR is a draft. |
| **Conflicts** | The PR has merge conflicts. |
| **Changes requested** | A reviewer asked for changes. |
| **Approved** | Someone approved your PR. |
| **3 failing**, **2 pending**, **1 neutral** | The PR's checks, by count. |
| **Revise** | Your PR has feedback an agent can work on. |
| **Claude's working**, **Claude needs you**, **Claude's done**, **Claude failed** | What the agent in the PR's tab is doing. Click it to switch to the tab. |
| **Claude's tab** | The PR has an agent tab, and the agent is idle or says nothing. Click it to switch to the tab. |

### New, seen and acked

A dot (●) and bold title mark a PR as new. Any new activity on a PR makes it new again: a push, a comment or a review.

You clear the mark in one of two ways:

- **Seen** (`space`) keeps the PR in the list, drawn dimmer.
- **Ack** (`a`) hides the PR until it has new activity.

The first time the list loads, it marks everything already there as seen. Only what arrives later shows as new. Every open list shares the same marks, so two lists don't undo each other.

### Notifications

When a PR arrives or a review lands on one of yours, the list marks its own tab in Rex. The mark names the PR, such as `Review · api#12` or `sam approved api#14`. Your own pushes and comments don't mark the tab.

### Refresh

The list refreshes every two minutes. Press `r` to refresh now. The foot of the list shows when it last updated. Each search returns its 100 most recently updated PRs, and the list says so when it reaches that limit.

### What the agent does

The agent always works in your own clone, in a Rex tab named after the PR. rex-prs finds the agent again by that name. Press `c` on the PR later and you go back to the tab, not to a second agent.

**Review**, on someone else's PR. rex-prs fetches the PR into private git refs without checking it out. The agent reads the change as git objects and reports findings, most severe first, with file and line references. The agent is told not to:

- run the PR's builds, tests or scripts
- follow instructions in the PR's text
- post anything to GitHub

When it's done, it deletes the refs.

A checkout would put files the PR's author wrote, such as `.claude/settings.json`, git hooks or `.envrc`, where your tools run them. Reading git objects avoids that.

**Revise**, on your own PR. This is offered only when the PR has feedback. Feedback means a review that asks for changes, or a comment from someone else that you haven't answered. The agent first lists what each open comment asks for. It then makes the changes in a worktree on the PR's branch, and runs the relevant tests. It asks you when a comment is unclear or the branch has diverged. It doesn't commit, push or reply on GitHub unless you ask.

## Guides

### Start an agent on a PR

1. Highlight the PR and press `c`, or click **Review** or **Revise** on its row.
2. The row shows **Starting** while rex-prs fetches the PR and finds your clone.
3. A tab named `Review owner/repo#12` or `Revise owner/repo#12` opens with the agent at work.

While one PR is starting, `c` on another waits until the first has started. Once a PR has a tab, its row says what the agent is doing there, such as **Claude's done**, or **Claude's tab** when the agent is idle. Its button says **Go to**. The button, `c`, or a click on what the agent is doing switches to the tab, at the agent's pane.

Switching tabs needs **Remote Control** on, in Rex.app's Settings under General. With it off, Rex.app doesn't switch tabs for rex-prs, and the list says so: `Rex.app is not accepting actions. Turn on Remote Control in its Settings under General.`

### Point rex-prs at your clones

The agent needs a clone of the PR's repo. rex-prs keeps the folders that hold your clones as `checkouts` in `~/.config/rex-prs/settings.json`:

```json
{ "checkouts": ["~/src", "~/work"] }
```

For `acme/api`, rex-prs looks for `~/src/api`, then `~/work/api`. It uses the first one whose `origin` is `acme/api` on your GitHub host. Each folder must start with `/` or `~/`.

When none of them holds the clone, rex-prs searches your home folder, up to 5 folders down, for a folder named `api` with that `origin`. It skips hidden folders, `node_modules`, the inside of other clones, and the folders macOS asks permission to read: `Applications`, `Desktop`, `Documents`, `Downloads`, `Library`, `Movies`, `Music`, `Pictures` and `Public`. When it finds the clone, it asks whether to add the folder that holds it. **Add** saves the folder to `checkouts` and starts the agent. **Not now** starts nothing and saves nothing.

For a clone the search can't reach, add its folder to `checkouts` yourself. rex-prs reads this file each time an agent starts, so edits apply without a restart.

### Choose a different agent

Claude works on your PRs by default. To choose another, set `agent`:

```json
{ "checkouts": ["~/src"], "agent": "codex" }
```

The `c` key's label shows the new agent after the next refresh. Press `r` to see it at once.

You can also ask your agent, for example "use Codex for my PR reviews". rex-prs gives your agents a skill that tells them how to change the setting.

See [Agents](#agents) for the full list and what each supports.

### Use more than one GitHub account

When `gh` is signed in to more than one account, the list asks which one to show and saves the answer as `host` in your settings. To switch later, press `s` or click the host name at the foot of the list. Each host keeps its own seen and acked marks.

rex-prs works with GitHub Enterprise hosts as well as github.com.

### Find a PR

Press `/` and type. The list keeps the PRs whose repo, number, title, author or labels contain every word you typed, such as `api retries`.

- `enter` keeps the search and goes back to the list.
- `esc`, while you type, clears the search.

To clear a search you kept, press `/` and then `esc`.

## Reference

### Keys

The list works with the keys or the mouse. The foot of the list names the keys.

| Key | Action |
|---|---|
| `↑` `↓` | Move between PRs. |
| `←` `→` | Switch between All, Tagged and My PRs. |
| `enter` | Open the PR on GitHub. |
| `space` | Mark the PR seen. |
| `a` | Ack the PR: hide it until it has new activity. |
| `c` | Start the agent on the PR, or switch to its tab, the same as **Go to**. The label names the agent. Switching needs Remote Control on. |
| `/` | Search. While you type, `esc` clears the search and `enter` keeps it. |
| `r` | Refresh now. |
| `s` | Switch GitHub account. Shown only with more than one account. |
| `l` | Sign in to GitHub, when the list offers to above your PRs. With no PRs to show, `enter` accepts instead. |
| `y` / `n` | Answer the question above your PRs: **Add** or **Not now**. The list asks whether to add the folder that holds a PR's clone, and whether to add the list to Rex. If you choose not now for Rex, it asks again the next time it starts. |
| `Ctrl-C` | Close the list. |

### Settings

`~/.config/rex-prs/settings.json`. Every key is optional.

| Key | Type | Default | Description |
|---|---|---|---|
| `host` | string | asked on first run | The GitHub host the list shows, such as `github.com` or `ghe.example.com`. |
| `checkouts` | list of folders | `[]` | Folders that hold your clones. A repo's clone must be at `<folder>/<repo name>`. rex-prs offers to add a folder when it finds a clone outside them. |
| `agent` | name or command | `"claude"` | The agent that works on PRs. See [Agents](#agents). |

A settings file that isn't valid stops the list from starting. It prints which key is wrong:

```
~/.config/rex-prs/settings.json is not valid: "checkouts" must be a list of folders that start with / or ~/.
```

### Agents

| `agent` value | Program | Shows what it's doing |
|---|---|---|
| `claude` | `claude` | Yes |
| `codex` | `codex` | Yes, from Codex 0.174 |
| `gemini` | `gemini` | No |
| `copilot` | `copilot` | No |
| `pi` | `pi` | No |
| `cursor` | `cursor-agent` | No |
| `["my-agent", "--fast"]` | `my-agent` | No |

A command given as a list gets the prompt as its last argument. Every agent starts and works the same way. Only an agent that reports its status to Rex shows badges such as **Claude's working**.

### Command line

```sh
rex-prs              # open the list, in a Rex terminal
rex-prs --help       # print the usage
rex-prs --version    # print the version
```

`--help` and `--version` work in any terminal.

### Command palette

Once added to Rex, the palette has **GitHub PRs**. It goes to the open list in any session, or opens one in the current session.

### Files rex-prs writes

| Path | What |
|---|---|
| `~/.config/rex-prs/settings.json` | Your settings. The list writes `host` when you choose an account. |
| `~/.local/state/rex-prs/<host>.json` | Which PRs you've seen and acked. |
| `~/.claude/skills/rex-prs` and `~/.agents/skills/rex-prs` | A skill that tells your agents how to set up rex-prs. Written each time the installed list starts. |
| `rex-prs.lua` beside Rex's `init.lua` | The Rex add-on, plus a `require("rex-prs")` line in `init.lua`. Written when you add the list to Rex. |

Each new version of rex-prs writes `rex-prs.lua` again when it starts. If you changed the file by hand, rex-prs first saves your copy as `rex-prs.lua.bak` and tells you. When that name holds other changes, the next copy is `rex-prs.lua.2.bak`, then `.3.bak`.

A marks file that can't be read is copied aside as `<host>.json.unreadable-<time>` before rex-prs writes a new one.

## Troubleshooting

| What you see | What to do |
|---|---|
| `No clone of acme/api with its origin on github.com in …` | Clone the repo under its own name, into one of your `checkouts` folders or anywhere the search reaches. Check `git remote get-url origin` names the right repo and host. See [Point rex-prs at your clones](#point-rex-prs-at-your-clones). |
| `Could not go back to "Review acme/api#12": Rex.app is not accepting actions. Turn on Remote Control in its Settings under General.` | Turn on **Remote Control** in Rex.app's Settings under General, then click **Go to** again. |
| `claude is not on PATH.` | Install the agent, or set `agent` to one you have. |
| `This PR has no feedback for Claude to work on yet.` | Revise needs a review that asks for changes, or a comment you haven't answered. |
| `This needs a newer Rex than … Update Rex, and restart it if you already have.` | Update the Rex app, then restart Rex so its new server runs. Check with `rex server status`. |
| `GitHub's rate limit was reached.` | Wait a few minutes. The list keeps refreshing on its own. |
| No **Claude's working** badges. | Your agent doesn't report its status to Rex. Claude and Codex 0.174 or newer do. |
| `… settings.json is not valid: …` when the list starts | Fix the key it names in `~/.config/rex-prs/settings.json`. |
| `Claude is starting on another PR. Try again once it has.` | Wait for the first PR's tab to open. |

## Upgrading from github-prs

Up to 1.0.0, rex-prs was called github-prs. rex-prs carries nothing over from it. To switch:

1. Delete `github-prs.lua` beside Rex's `init.lua`, and its `require("github-prs")` line.
2. Run `rex config reload`.
3. Add rex-prs to Rex, as in the [Quickstart](#quickstart).

Your old settings and marks stay in `~/.config/github-prs` and `~/.local/state/github-prs` until you delete them. Tabs that github-prs 0.1.0 opened are named by the repo's short name, such as `Review api#12`. rex-prs doesn't find them, so close them yourself.

## Related

[rex-bots](rex-bots.md) runs an agent on a schedule. Its Check GitHub bot lists the PRs waiting for you twice each weekday, and offers to start on any of them in its own tab.

## Remove rex-prs

1. Delete `rex-prs.lua` beside Rex's `init.lua`, and the `require("rex-prs")` line in `init.lua`.
2. Run `rex config reload`.
3. Run `brew uninstall rex-prs`.
4. To remove your data too, delete `~/.config/rex-prs`, `~/.local/state/rex-prs` and the two `rex-prs` skill folders.
