import { describe, expect, it } from "bun:test";
import { DEFAULT_AGENT } from "../shared/agents/agents.ts";
import { parseBots } from "./bot.ts";

const SETTINGS: Record<string, string> = {
  name: "Check GitHub",
  schedule: `"0 9,13 * * 1-5"`,
  folder: "~/work",
};
const PROMPT = "Check my PRs.\n\n---\n\nOnly read.";

function text(changes: Partial<typeof SETTINGS> = {}, prompt = PROMPT) {
  const settings = Object.entries({ ...SETTINGS, ...changes });
  return ["---", ...settings.map(([key, value]) => `${key}: ${value}`), "---", prompt, ""].join(
    "\n",
  );
}
const parse = (...texts: string[]) =>
  parseBots(
    texts.map((text, i) => ({ file: `${i + 1}.md`, text })),
    "/home/alex",
  );
function errorIn(text: string) {
  const [file] = parse(text);
  return file?.ok === false ? file.error : null;
}

describe("reading bots", () => {
  it("reads the settings, and everything below them as the prompt", () => {
    const bot = {
      name: "Check GitHub",
      schedule: "0 9,13 * * 1-5",
      folder: "/home/alex/work",
      agent: DEFAULT_AGENT,
      tab: "new" as const,
      color: "auto" as const,
      prompt: PROMPT,
    };
    expect(parse(text())).toEqual([{ file: "1.md", ok: true, bot }]);
  });

  it("says what's wrong with a file", () => {
    expect(errorIn("Check my PRs.")).toMatch(/must start with its settings/);
    expect(errorIn(text({ schedule: "*/10 * * * *" }))).toMatch(/settings can't be read/);
    expect(errorIn(text({ name: "" }))).toMatch(/"name" must be/);
    expect(errorIn(text({ folder: "work" }))).toMatch(/"folder" must start with/);
    expect(errorIn(text({}, " "))).toMatch(/needs a prompt/);
  });

  it("gives each run a tab of its own, unless the bot keeps one", () => {
    const tabOf = (file: ReturnType<typeof parse>[number] | undefined) =>
      file?.ok ? file.bot.tab : null;
    expect(tabOf(parse(text())[0])).toBe("new");
    expect(tabOf(parse(text({ tab: "same" }))[0])).toBe("same");
    expect(errorIn(text({ tab: "reuse" }))).toBe(`"tab" must be new or same.`);
  });

  it("has its stripe's color picked for it, unless it chooses one", () => {
    const colorOf = (file: ReturnType<typeof parse>[number] | undefined) =>
      file?.ok ? file.bot.color : null;
    expect(colorOf(parse(text())[0])).toBe("auto");
    expect(colorOf(parse(text({ color: "auto" }))[0])).toBe("auto");
    expect(colorOf(parse(text({ color: "violet" }))[0])).toBe("violet");
    expect(errorIn(text({ color: "red" }))).toBe(
      `"color" must be auto, orange, pink, violet, blue, green or yellow.`,
    );
  });

  it("is run by Claude, unless it chooses another agent", () => {
    const agentOf = (file: ReturnType<typeof parse>[number] | undefined) =>
      file?.ok ? file.bot.agent.name : null;
    expect(agentOf(parse(text())[0])).toBe("Claude");
    expect(agentOf(parse(text({ agent: "codex" }))[0])).toBe("Codex");
    expect(agentOf(parse(text({ agent: `["my-agent", "--fast"]` }))[0])).toBe("my-agent");
    expect(errorIn(text({ agent: "hal" }))).toStartWith(`"agent" must be one of claude, codex`);
  });

  it("keeps one tab only with an agent that says when it has finished", () => {
    expect(errorIn(text({ agent: "codex", tab: "same" }))).toBeNull();
    expect(errorIn(text({ agent: "gemini", tab: "same" }))).toStartWith(
      `"tab: same" needs an agent`,
    );
    expect(errorIn(text({ agent: `["my-agent"]`, tab: "same" }))).toStartWith(`"tab: same" needs`);
  });

  it("rejects a name that rex would read as an option", () => {
    expect(errorIn(text({ name: `"--focus"` }))).toMatch(/"name" must be/);
  });

  it("rejects schedules that can't be read or never happen", () => {
    expect(errorIn(text({ schedule: "weekdays" }))).toMatch(/"schedule" can't be read/);
    expect(errorIn(text({ schedule: `"0 9 30 2 *"` }))).toMatch(/"schedule" never happens/);
  });

  it("rejects a second bot with the same name, and keeps the first", () => {
    const [first, second] = parse(text(), text({ folder: "/other" }));
    expect(first?.ok).toBe(true);
    expect(second).toEqual({
      file: "2.md",
      ok: false,
      error: `1.md already has a bot named "Check GitHub".`,
    });
  });
});
