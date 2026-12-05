# Rex mods

Small programs that add to [Rex](https://www.superlogical.com/rex), each in its own folder. Install the ones you want with [Homebrew](https://brew.sh).

| Mod | What it does | Install |
|---|---|---|
| [`github-prs`](github-prs) | Lists the PRs waiting for your review and the ones you opened, and starts Claude on them in their own tabs | `brew install dawson-design/tap/github-prs` |

Then run `github-prs` in a Rex terminal.

## Change one

You need [Bun](https://bun.sh). In the mod's folder, run `bun install` and then `bun run start`. Run `bun run lint`, `bun run typecheck` and `bun test` before you open a PR.

To release a version, push a tag with the mod's name, such as `github-prs-v0.1.0`. Homebrew gets it once the build passes.

## License

[MIT](LICENSE)
