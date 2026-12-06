# github-prs

Lists your open GitHub PRs and the ones waiting for your review, in a [Rex](https://www.superlogical.com/rex) tab. Claude can review other people's PRs and work on the feedback on yours.

## Install

```sh
brew install dawson-design/tap/github-prs
```

Homebrew also installs the [GitHub CLI](https://cli.github.com), which the list uses to read your PRs. The Review and Revise buttons need [Claude Code](https://claude.com/claude-code) as well, and Rex Server 0.1.0-preview.26 or newer to start it. To see which Rex is running, run `rex server status` in a Rex terminal and read its `version:` line. After updating the Rex app, restart Rex so its new server runs. That oldest version comes from Rex's changelog, which adds the `--env` flag the mods use there; nobody has tried that version itself yet. On an older Rex, the list says it needs a newer one when you try.

Then run `github-prs` in a Rex terminal. The first time, it helps you sign in to GitHub and offers to add itself to Rex. Once added, it's in the command palette as **GitHub PRs** and comes back after Rex restarts.

`github-prs --version` prints the version you have, and `github-prs --help` lists the options. Both work in any terminal.

## Tell it where your clones are

Claude works on a PR in your own clone of its repo, so the list needs to know which folders hold your clones. List them in `~/.config/github-prs/settings.json`:

```json
{ "checkouts": ["~/src"] }
```

The list looks for each repo at `<folder>/<repo name>`, such as `~/src/api` for `acme/api`. The clone's `origin` must be that repo on GitHub.

The list reads the file each time you start Claude, so you can change it while the list is open.

With more than one GitHub account, the list asks which one to show. It saves your answer in the same file, as `"host"`.

## What it writes

- Its settings, in `~/.config/github-prs`.
- Which PRs you've seen and acked, in `~/.local/state/github-prs`.
- When you add the list to Rex, a file named `github-prs.lua` beside Rex's `init.lua`, and a line in `init.lua` that loads it.

Each new version of the list writes `github-prs.lua` again when it starts. It replaces any changes you made to that file, but first saves the old file beside it as `github-prs.lua.bak`, and says so. When an earlier `github-prs.lua.bak` holds other changes, the new copy is `github-prs.lua.2.bak`, then `.3.bak`, and so on.

To undo adding the list to Rex, delete `github-prs.lua` and the `require("github-prs")` line, then run `rex config reload`.
