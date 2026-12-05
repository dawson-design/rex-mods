import { describe, expect, it } from "bun:test";
import { scheduleInWords } from "./words.ts";

describe("schedules in plain words", () => {
  it("describes common schedules", () => {
    expect(scheduleInWords("0 9 * * 1-5")).toBe("Weekdays at 09:00");
    expect(scheduleInWords("30 9,17 * * *")).toBe("Every day at 09:30, 17:30");
    expect(scheduleInWords("5 14 * * 1,3")).toBe("Mon, Wed at 14:05");
    expect(scheduleInWords("0 * * * *")).toBe("Every hour");
    expect(scheduleInWords("*/15 * * * *")).toBe("Every 15 minutes");
  });

  it("leaves out unusual ones rather than describe them wrongly", () => {
    const unusual = ["0 9 1 * *", "*/45 * * * *", "0 9-17 * * 1-5", "0 * * * 1-5", "@daily"];
    expect(unusual.map(scheduleInWords)).toEqual(unusual.map(() => null));
  });
});
