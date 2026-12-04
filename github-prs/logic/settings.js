// The list's settings, from ~/.config/github-prs/settings.json:
//   { "host": "ghe.example.com", "checkouts": ["~/src"] }
// `host` is the GitHub host to list, null when it hasn't been chosen. `checkouts`
// are the folders Review looks in for each repo's clone, at <folder>/<repo name>.
// It does no I/O, so it can be tested on its own.

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST_NAME = new RegExp(`^${LABEL}(?:\\.${LABEL})+$`);
const isFolder = (folder) => typeof folder === "string" && (folder.startsWith("/") || folder.startsWith("~/"));

// { ok: true, host, checkouts } | { ok: false, error }
export function parseSettings(props, home) {
  const host = typeof props?.host === "string" ? props.host.trim().toLowerCase() : props?.host ?? null;
  if (host !== null && (typeof host !== "string" || !HOST_NAME.test(host))) {
    return { ok: false, error: `"host" must be a host name, such as github.com or ghe.example.com.` };
  }
  const checkouts = props?.checkouts ?? [];
  if (!Array.isArray(checkouts) || !checkouts.every(isFolder)) {
    return { ok: false, error: `"checkouts" must be a list of folders that start with / or ~/.` };
  }
  return { ok: true, host, checkouts: checkouts.map((f) => (f.startsWith("~/") ? `${home}${f.slice(1)}` : f)) };
}

// What `gh auth status --json hosts` prints, as the account gh uses on each host. An account
// whose check failed still counts, because that also happens offline.
export function parseAccounts(stdout) {
  const hosts = Object.entries(JSON.parse(stdout).hosts ?? {});
  return hosts.flatMap(([host, users]) => users.filter((user) => user.active).map(({ login }) => ({ host, login })));
}
