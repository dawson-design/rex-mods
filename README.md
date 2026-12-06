# Rex mods

Small programs that run in [Rex](https://www.superlogical.com/rex) tabs and can hand off work to coding agents.

| Mod | What it does |
|---|---|
| [`github-prs`](github-prs) | Lists your GitHub PRs and the ones waiting for your review. Claude can review other people's PRs and work on the feedback on yours. |
| [`rex-bots`](rex-bots) | Starts Claude on a schedule, such as to check GitHub every morning. You make and change bots by talking to your agent. |

## Install

Install the mods you want with [Homebrew](https://brew.sh):

```sh
brew install dawson-design/tap/github-prs
```

Then run `github-prs` in a Rex terminal. The first time, it helps you sign in to GitHub and offers to add itself to Rex's command palette.

To reopen it after closing it, choose **GitHub PRs** in the command palette or run `github-prs` again.

## Contributing

Each mod has its own folder, and the code they share is in `shared`. You need [Bun](https://bun.sh) 1.4.5 or later. An older Bun, such as 1.3.11, rewrites `bun.lock` in an older format.

In a mod's folder, run `bun install`, then `bun run start` in a Rex terminal. A mod run this way doesn't offer to add itself to Rex. Before you open a PR, run `bun run lint`, `bun run typecheck` and `bun test`.

To release a new version, push a tag with the mod's name and version, such as `github-prs-v0.1.0`. GitHub then builds it and updates Homebrew.

## License

[MIT](LICENSE)
