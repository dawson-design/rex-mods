// Which coding agents can work on the person's PRs, and which of them they've selected.

// A program and its arguments. The prompt is added at the end.
export type Command = readonly [program: string, ...args: string[]];
export type Choice = Readonly<{ command: Command; selected: boolean }>;
export type Agent = Choice & Readonly<{ name: string }>;
export type Which = (program: string) => string | null; // where a program is

const KNOWN: readonly Readonly<{ name: string; command: Command }>[] = [
  { name: "Claude Code", command: ["claude"] },
  { name: "Codex", command: ["codex"] },
  { name: "Copilot", command: ["copilot", "-i"] },
  { name: "Gemini", command: ["gemini", "-i"] },
  { name: "OpenCode", command: ["opencode", "--prompt"] },
  { name: "Pi", command: ["pi"] },
];

const same = (a: Command, b: Command) => JSON.stringify(a) === JSON.stringify(b);
const without = (choices: readonly Choice[], others: readonly Choice[]) =>
  choices.filter(({ command }) => !others.some((other) => same(other.command, command)));

// Every agent that's installed. All of them are selected until the person chooses, and one they
// install after that isn't.
function installed(saved: readonly Choice[], which: Which): readonly Agent[] {
  const known = KNOWN.map(({ command }) => ({ command, selected: saved.length === 0 }));
  return [...saved, ...without(known, saved)]
    .filter(({ command: [program] }) => which(program))
    .map(({ command, selected }) => {
      const name = KNOWN.find((agent) => same(agent.command, command))?.name;
      return { command, selected, name: name ?? command.join(" ") };
    });
}

export type Agents = ReturnType<typeof createAgents>;

export function createAgents(
  saved: readonly Choice[],
  which: Which,
  save: (agents: readonly Choice[]) => void,
) {
  let choices = saved;
  const all = () => installed(choices, which);
  return {
    all,
    selected() {
      const selected = all().filter((agent) => agent.selected);
      return selected.length > 0 ? selected : all();
    },
    // The last one selected stays selected.
    toggle({ command, selected }: Agent) {
      const agents = all();
      if (selected && agents.filter((agent) => agent.selected).length === 1) return;
      const toggled = agents.map((agent) => ({
        command: agent.command,
        selected: same(agent.command, command) ? !selected : agent.selected,
      }));
      choices = [...toggled, ...without(choices, agents)];
      save(choices);
    },
  };
}
