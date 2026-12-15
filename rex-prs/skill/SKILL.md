---
name: rex-prs
description: Set up rex-prs, the Rex tab that lists the user's GitHub PRs and starts a coding agent to review or revise one. Use when the user wants to change which agent works on their PRs, where their clones are, or which GitHub host the list shows.
---
<!-- Written by rex-prs, which replaces this file when it starts. -->

# rex-prs

rex-prs lists the user's open GitHub PRs and the ones waiting for their review. On a PR, `c` starts an agent in a Rex tab named after it, such as `Review acme/api#12`: it reviews other people's PRs, and works on the feedback on the user's own.

## Settings

The settings are in `~/.config/rex-prs/settings.json`. Change only what the user asks for, keep the other keys, and check the file is still valid JSON. The list reads `checkouts` and `agent` each time an agent starts, so a change needs no restart. The `c` key's label shows the new agent after the list next refreshes, or at once when the user presses `r`.

```json
{ "host": "github.com", "checkouts": ["~/src"], "agent": "codex" }
```

- `host` is the GitHub host the list shows. The list asks for it the first time, when the user has more than one account.
- `checkouts` lists the folders that hold the user's clones. A repo's clone must be at `<folder>/<repo name>`, with its `origin` on the host. When a PR's clone is in none of them, the list searches the home folder and, if the user agrees, adds the folder that holds it. The agent works in that clone: a review reads the PR without checking it out, and a revision works in a new worktree.
- `agent` is the agent that works on PRs: `claude`, `codex`, `gemini`, `copilot`, `pi` or `cursor`, or a command as a list, such as `["my-agent", "--fast"]`, which gets the prompt last. It's `claude` when it's left out. Check the agent is installed with `command -v`. The list shows what the agent is doing, such as "Codex's working", only for an agent that reports its status to Rex. Claude does, and Codex 0.174 and newer do; if `codex --version` is older, suggest updating it. Tell the user when the agent they choose won't show it.
