// Marks the list's own tab in Rex when PRs arrive.

import type { CliRenderer } from "@opentui/core";
import { type Announcement, announcements, arrivals } from "../pulls/arrivals.ts";
import { isNew } from "../pulls/marks.ts";
import type { Marks, Pull } from "../pulls/pull.ts";
import { untrusted } from "../untrusted.ts";

type Status = Parameters<CliRenderer["setProgramStatus"]>[0];
export type Report = (status: Status) => void;

// Rex picks the tab's icon from `app`. OpenTUI throws on control characters, which a PR's
// title can have.
export function tabStatus([latest, ...others]: readonly Announcement[]): Status {
  if (!latest) return { state: "idle", app: "github" };
  const message =
    others.length > 0
      ? `${latest.title} and ${others.length} more`
      : `${latest.title}: ${latest.body}`;
  return { state: "done", app: "github", message: untrusted(message) };
}

export function createNews(report: Report) {
  const known = new Set<string>(); // keys since the start, so nothing is announced twice
  let started = false;
  let news: readonly Announcement[] = []; // about PRs that are still new, latest first

  // Rex marks the tab until you look at it, so only arrivals may mark it again.
  function update(items: readonly Pull[], marks: Marks, arrived: readonly Announcement[] = []) {
    if (arrived.length === 0 && news.length === 0) return;
    const fresh = announcements(items.filter((item) => isNew(item, marks)));
    const current = new Set(fresh.map(({ key }) => key));
    news = [...arrived, ...news].filter(({ key }) => current.has(key));
    if (arrived.length > 0 || news.length === 0) report(tabStatus(news));
  }

  return {
    // The first PRs after a start are the baseline, so only later arrivals are announced.
    loaded(items: readonly Pull[], marks: Marks) {
      const arrived = started ? arrivals(known, items, marks) : [];
      started = true;
      for (const { key } of announcements(items)) known.add(key);
      update(items, marks, arrived);
    },
    marked: (items: readonly Pull[], marks: Marks) => update(items, marks),
  };
}
