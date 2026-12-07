# rex-prs

Lists your open GitHub PRs and the ones waiting for your review, in a [Rex](https://www.superlogical.com/rex) tab. Claude can review other people's PRs and work on the feedback on yours.

## Install

```sh
brew install dawson-design/tap/rex-prs
```

Homebrew also installs the [GitHub CLI](https://cli.github.com), which the list uses to read your PRs. The Review and Revise buttons need [Claude Code](https://claude.com/claude-code) as well, and Rex Server 0.1.0-preview.26 or newer to start it. To see which Rex is running, run `rex server status` in a Rex terminal and read its `version:` line. After updating the Rex app, restart Rex so its new server runs. That oldest version comes from Rex's changelog, which adds the `--env` flag the mods use there; nobody has tried that version itself yet. On an older Rex, the list says it needs a newer one when you try.

Then run `rex-prs` in a Rex terminal. The first time, it helps you sign in to GitHub and offers to add itself to Rex. Once added, it's in the command palette as **GitHub PRs** and comes back after Rex restarts.

`rex-prs --version` prints the version you have, and `rex-prs --help` lists the options. Both work in any terminal.

## Upgrading from github-prs

Up to 1.0.0, rex-prs was called github-prs. `brew upgrade` moves you from one to the other, and the first time rex-prs starts, it carries over what github-prs had:

- Its settings and the PRs you've seen and acked move from `~/.config/github-prs` and `~/.local/state/github-prs` to the rex-prs folders below. If you already have rex-prs folders, the old ones stay where they are.
- If you'd added github-prs to Rex, Rex's `init.lua` loads `rex-prs` in place of `github-prs`, and `rex-prs.lua` takes the place of `github-prs.lua`. If you'd changed `github-prs.lua`, it's kept as `github-prs.lua.bak`. If Rex can't load the change, everything is put back, and the list says why.

The palette entry is still **GitHub PRs**, but its action is now named `rex_prs`, not `github_prs`, so change any key binding or `rex do` that names the old one. A tab that was running github-prs when Rex restarts finds that command gone. Close it, and open **GitHub PRs** from the command palette.

## Use it

You can use the list with the keys or the mouse. The foot of the list names the keys:

- **↑↓** move between PRs, and **←→** switch between your PRs and the ones waiting for your review.
- **enter** opens the PR on GitHub.
- **space** marks it seen, and **a** acks it, which hides it until it has new activity.
- **c** starts Claude on the PR, or goes back to Claude's tab if it's open.
- **/** searches. **esc** clears the search, and **enter** goes back to the list.
- **r** refreshes the list.
- **s** switches account, when you have more than one.
- **l** signs in, when the list offers to. While the list asks to be added to Rex, **y** and **n** answer it.
- **Ctrl-C** closes the list.

Claude's tab is named after the PR, with its whole repo, such as `Review acme/api#12` or `Revise acme/api#12`. Tabs opened by github-prs 0.1.0 are named by the repo's short name, such as `Review api#12`, so later versions don't find them. They still work, and closing them is up to you.

The list takes its colors from your terminal's theme, and keeps its text readable on it. When you switch between light and dark, an open list repaints.

## Tell it where your clones are

Claude works on a PR in your own clone of its repo, so the list needs to know which folders hold your clones. List them in `~/.config/rex-prs/settings.json`:

```json
{ "checkouts": ["~/src"] }
```

The list looks for each repo at `<folder>/<repo name>`, such as `~/src/api` for `acme/api`. The clone's `origin` must be that repo on GitHub.

The list reads the file each time you start Claude, so you can change it while the list is open.

With more than one GitHub account, the list asks which one to show. It saves your answer in the same file, as `"host"`.

## What it writes

- Its settings, in `~/.config/rex-prs`.
- Which PRs you've seen and acked, in `~/.local/state/rex-prs`.
- When you add the list to Rex, a file named `rex-prs.lua` beside Rex's `init.lua`, and a line in `init.lua` that loads it.

Each new version of the list writes `rex-prs.lua` again when it starts. It replaces any changes you made to that file, but first saves the old file beside it as `rex-prs.lua.bak`, and says so. When an earlier `rex-prs.lua.bak` holds other changes, the new copy is `rex-prs.lua.2.bak`, then `.3.bak`, and so on.

To undo adding the list to Rex, delete `rex-prs.lua` and the `require("rex-prs")` line, then run `rex config reload`.
