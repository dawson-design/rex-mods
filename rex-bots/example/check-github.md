---
name: Check GitHub
schedule: "0 9,13 * * 1-5"
folder: ~/.config/rex-bots
---
Check what's waiting for me on GitHub. I'm already signed in to `gh`, so start with these:

- PRs that need my review: `gh search prs --review-requested=@me --state=open`
- My own PRs: `gh search prs --author=@me --state=open`. Use `gh pr view` to see which have feedback, failing checks or merge conflicts.

Only read, and don't change anything on GitHub.

List what needs me, most urgent first, with a link to each. Offer to start on any of it in its own Rex tab. If nothing needs me, close this tab.
