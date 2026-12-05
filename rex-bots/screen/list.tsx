// The list of bots.

import type { ParentProps } from "solid-js";
import { For, Show } from "solid-js";
import { Across, BOTTOM_LINE, COLOR, Label } from "../../shared/screen/parts.tsx";
import type { BotFile } from "../bot.ts";
import type { Checked } from "../check.ts";
import { nextRun } from "../schedule.ts";
import { scheduleInWords, when } from "../words.ts";

type PageProps = { checked: Checked | null; error: string | null };

export function BotsPage(props: PageProps) {
  return (
    <box width="100%" height="100%" alignItems="center" backgroundColor={COLOR.background}>
      <box width="100%" maxWidth={124} flexGrow={1} padding={1}>
        <Show when={props.error}>
          <Label content={props.error ?? ""} fg={COLOR.bad} wrapMode="word" paddingX={2} />
        </Show>
        <scrollbox
          flexGrow={1}
          width="100%"
          scrollbarOptions={{
            trackOptions: { backgroundColor: COLOR.background, foregroundColor: COLOR.line },
          }}
        >
          <For each={props.checked?.files}>
            {(file) => (
              <Row>
                {file.ok ? <Bot {...file} checked={props.checked} /> : <Broken {...file} />}
              </Row>
            )}
          </For>
          <Show when={props.checked?.files.length === 0}>
            <Label content="No bots yet." paddingX={2} />
          </Show>
        </scrollbox>
      </box>
    </box>
  );
}

const Row = (props: ParentProps) => (
  <box
    flexShrink={0}
    paddingX={2}
    paddingTop={1}
    border={["bottom"]}
    customBorderChars={BOTTOM_LINE}
    borderColor={COLOR.line}
  >
    {props.children}
  </box>
);

type Ready = Extract<BotFile, { ok: true }>;
type Mistaken = Extract<BotFile, { ok: false }>;

const Bot = (props: Ready & { checked: Checked | null }) => (
  <>
    <Across gap={2}>
      <Label content={props.bot.name} fg={COLOR.text} />
      <Label content={scheduleInWords(props.bot.schedule) ?? ""} />
    </Across>
    <Label content={times(props, props.checked)} />
  </>
);

const Broken = (props: Mistaken) => (
  <>
    <Label content={props.file} fg={COLOR.text} />
    <Label content={props.error} fg={COLOR.bad} wrapMode="word" />
  </>
);

// A bot stays due while its last run is unfinished.
function times({ file, bot }: Ready, checked: Checked | null) {
  const run = checked?.runs[file];
  const next = run && nextRun(bot.schedule, new Date(run.since));
  if (!checked || !next) return "";
  const last = run.lastRun ? when(new Date(run.lastRun)) : "never";
  return `Next: ${next <= checked.at ? "due now" : when(next)}   Last: ${last}`;
}
