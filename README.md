# Rex mods

Small programs that run in [Rex](https://www.superlogical.com/rex) tabs and can hand off work to coding agents.

| Mod | What it does |
|---|---|
| [`rex-prs`](docs/rex-prs.md) | Lists your GitHub PRs and the ones waiting for your review. Claude can review other people's PRs and work on the feedback on yours. |
| [`rex-bots`](docs/rex-bots.md) | Starts Claude on a schedule while Rex is open, such as to check GitHub every morning. You make and change bots by talking to your agent. |

## Install

Each mod is a program of its own, so install only the ones you want with [Homebrew](https://brew.sh):

```sh
brew install dawson-design/tap/rex-prs
brew install dawson-design/tap/rex-bots
```

Or install them all at once:

```sh
brew install dawson-design/tap/rex-prs dawson-design/tap/rex-bots
```

Then run a mod by its name, such as `rex-prs`, in a Rex terminal. The first time, it offers to add itself to Rex, so it's in the command palette and comes back after a restart.

To reopen a mod after closing it, choose it in the command palette or run it again.

Each mod's docs page says what else it needs, how to use it and what it writes on your computer:

- [rex-prs docs](docs/rex-prs.md). It finds your clones itself, and needs Remote Control on in Rex.app to switch to an agent's tab.
- [rex-bots docs](docs/rex-bots.md). It gives your agents a skill, so they know how to make and run bots.

## Contributing

Each mod has its own folder, and the code they share is in `shared`. You need [Bun](https://bun.sh) 1.4.5 or later. An older Bun, such as 1.3.11, rewrites `bun.lock` in an older format.

In a mod's folder, run `bun install`, then `bun run start` in a Rex terminal. A mod run this way doesn't offer to add itself to Rex. Before you open a PR, run `bun run lint`, `bun run typecheck` and `bun test`. GitHub runs the same checks for both mods on Linux, on each PR and on main after each merge. Releases are built and tested on macOS, so a check that passes on a PR can still fail at release.

To release a new version, push a tag with the mod's name and version, such as `rex-prs-v2.0.0`. GitHub then builds it and updates Homebrew. The tag's version is what the mod's `--version` prints.

## License

[MIT](LICENSE)
