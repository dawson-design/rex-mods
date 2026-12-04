# Rex mods

Small programs that add to [Rex](https://www.superlogical.com/rex), each in its own folder.

| Mod | What it does |
|---|---|
| [`github-prs`](github-prs) | Lists the PRs waiting for your review and the ones you opened, and starts Claude on them in their own tabs |

## Try one

There's no release yet, so you build a mod from its folder. You need [Bun](https://bun.sh), and `github-prs` also needs the [GitHub CLI](https://cli.github.com):

```sh
cd github-prs
bun install
bun run build
./dist/github-prs
```

Run the last line in a Rex terminal.

## Change one

Run `bun run lint`, `bun run typecheck` and `bun test` in the mod's folder before you open a PR.

## License

[MIT](LICENSE)
