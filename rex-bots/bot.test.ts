import { describe, expect, it } from "bun:test";
import { parseBots } from "./bot.ts";

const SETTINGS = { name: "Check GitHub", schedule: `"0 9,13 * * 1-5"`, folder: "~/work" };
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
