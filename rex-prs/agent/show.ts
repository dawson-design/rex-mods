// Shows an agent's tab in Rex.app, at the pane the agent is in.

import { z } from "zod";
import type { Tab } from "../../shared/agents/tabs.ts";
import { Failure, firstLine, type Result, type Run, readJson } from "../../shared/program.ts";
import { rexWith } from "../../shared/rex/command.ts";

const View = z.object({
  session_id: z.string(),
  clients: z.array(
    z.object({ client_id: z.string(), info: z.object({ kind: z.string() }).nullish() }),
  ),
});
type View = z.infer<typeof View>;

// Rex.app shows the tab the person last clicked, and focusing a tab through the Rex server
// doesn't move it: not while Remote Control is off, and not once the server's active tab differs
// from the app's. So the list asks each Rex.app viewing its session to show the tab itself, and
// then focuses the agent's pane. With no Rex.app viewing it, the server's focus is all there is.
// Throws a Failure that says why, such as Remote Control being off, when no app will show it.
export async function showTab(run: Run, tab: Tab) {
  const rex = rexWith(run);
  const view = await readView(run);
  const apps = view?.clients.filter(({ info }) => info?.kind === "app") ?? [];
  if (!view || apps.length === 0) {
    await rex("window", "focus", tab.id);
    return;
  }
  const select = ["do", "session.select", `session_id=${view.session_id}`, `window_id=${tab.id}`];
  const asked = await Promise.all(
    apps.map(({ client_id }) => run(["rex", "-C", client_id, ...select])),
  );
  if (!asked.some(({ code }) => code === 0)) throw new Failure(refusal(asked));
  await rex("focus", tab.block ?? tab.id);
}

// This terminal's session as Rex reports it, or null when Rex doesn't say.
async function readView(run: Run): Promise<View | null> {
  const inspected = await run(["rex", "session", "inspect", "--json"]);
  return inspected.code === 0 ? readJson(View, inspected.stdout) : null;
}

// What the first app said when it wouldn't show the tab, without rex's "Error: ".
function refusal([first]: readonly Result[]) {
  const said = firstLine(first?.stderr || first?.stdout || "").replace(/^Error:\s*/, "");
  return said || "Rex.app didn't switch to the tab.";
}
