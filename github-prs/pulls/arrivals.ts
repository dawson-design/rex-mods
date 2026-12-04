// What there is to announce about PRs.

import { isNew } from "./marks.ts";
import { type Marks, type Pull, shortRepo } from "./pull.ts";

// key: changes with each thing worth saying.
export type Announcement = Readonly<{ key: string; title: string; body: string }>;

const REVIEWED: Readonly<Record<string, string>> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "requested changes on",
};

// The person's own pushes and comments update a PR they opened, so only reviews of it are announced.
export const announcements = (items: readonly Pull[]): Announcement[] =>
  items.flatMap((item) => {
    const name = `${shortRepo(item.repo)}#${item.number}`;
    const body = item.title;
    if (item.reason === "review") {
      return [{ key: `${item.id}@${item.updatedAt}`, title: `Review · ${name}`, body }];
    }
    return item.reviews.map(({ by, state, at }) => ({
      key: `${item.id}@${at}@${by}`,
      title: `${by} ${REVIEWED[state] ?? "reviewed"} ${name}`,
      body,
    }));
  });

// Announcements about new PRs that were not made before.
export const arrivals = (before: ReadonlySet<string>, items: readonly Pull[], marks: Marks) =>
  announcements(items.filter((item) => isNew(item, marks))).filter(({ key }) => !before.has(key));
