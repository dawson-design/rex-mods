// Draws the list. `show` takes what view.js describes, and every click calls an action in `on`.

import { BoxRenderable, InputRenderable, ScrollBoxRenderable, StyledText, TextRenderable, bold, fg, t, underline } from "@opentui/core";

export const COLOR = {
  background: "#0d1117", text: "#f0f6fc", seen: "#b1bac4", muted: "#9198a1", border: "#3d444d", line: "#2a313c", accent: "#58a6ff",
  bot: "#d2a8ff", bad: "#ff9492", row: "#13233a",
};
const TONE = { bad: COLOR.bad, warn: "#e3b341", good: "#56d364", quiet: COLOR.muted, claude: COLOR.accent };

// How a button is filled, and the color of its text.
const PLAIN = { fill: COLOR.background, hover: "#21262d", color: COLOR.muted };
const SELECTED = { fill: "#2a313c", hover: "#2a313c", color: COLOR.text };
export const STRONG = { fill: "#1f3a5f", hover: "#2f5c94", color: COLOR.text };
const WAITING = { fill: "#1b2638", hover: "#1b2638", color: COLOR.muted };

// A line along the bottom edge of its cells, so the rest of each cell pads the row above it.
const BOTTOM_LINE = Object.fromEntries(
  ["topLeft", "topRight", "bottomLeft", "bottomRight", "horizontal", "vertical", "topT", "bottomT", "leftT", "rightT", "cross"].map((part) => [part, "▁"]));

// Wide enough for the buttons, which take the time's place. The badges beside it stay put.
const SLOT_WIDTH = 20;

export function createScreen(renderer, on) {
  const header = createHeader(renderer, on);
  const offer = createOffer(renderer, on);
  const note = label(renderer, "", COLOR.muted, { visible: false, marginX: 2, marginY: 1, wrapMode: "word" });
  const list = new ScrollBoxRenderable(renderer, {
    flexGrow: 1, width: "100%", border: ["top"], customBorderChars: BOTTOM_LINE, borderColor: COLOR.line,
    scrollbarOptions: { trackOptions: { backgroundColor: COLOR.background, foregroundColor: COLOR.line } },
  });
  const footer = createFooter(renderer, on);
  const rows = new Map(); // by PR id
  list.add(note);

  const page = new BoxRenderable(renderer, { width: "100%", height: "100%", alignItems: "center", backgroundColor: COLOR.background });
  const column = new BoxRenderable(renderer, { width: "100%", maxWidth: 124, flexGrow: 1, paddingX: 1 });
  for (const part of [header.box, offer, list, footer.box]) column.add(part);
  page.add(column);
  renderer.root.add(page);

  function showRows(items) {
    const ids = new Set(items.map((item) => item.id));
    for (const [id, row] of rows) if (!ids.has(id)) { row.box.destroyRecursively(); rows.delete(id); }
    items.forEach((item, at) => {
      if (!rows.has(item.id)) rows.set(item.id, createRow(renderer, item.id, on));
      const row = rows.get(item.id);
      row.update(item);
      if (list.getChildren()[at] !== row.box) list.add(row.box, at);
    });
  }

  return {
    show(view) {
      header.update(view);
      showRows(view.rows);
      note.visible = view.note !== null;
      note.content = view.note ?? "";
      offer.visible = view.asking;
      footer.update(view);
    },
    remove: () => page.destroyRecursively(),
    reveal: (id) => list.scrollChildIntoView(rows.get(id).box),
    toTop: () => { list.scrollTop = 0; },
    ...header.search,
  };
}

// Text can't be selected, so a drag that starts on a row doesn't turn into a selection.
export const label = (renderer, content, color, options) =>
  new TextRenderable(renderer, { content, fg: color, selectable: false, wrapMode: "none", ...options });

const across = (renderer, options) => new BoxRenderable(renderer, { flexDirection: "row", flexShrink: 0, ...options });

function createHeader(renderer, on) {
  const box = across(renderer, { flexWrap: "wrap", alignItems: "center", columnGap: 1, paddingX: 1 });
  const tabs = Object.fromEntries(["review", "tagged", "opened"].map((view) => [view, button(renderer, () => on.show(view))]));
  const seeAll = button(renderer, on.seeAll);
  const refresh = button(renderer, on.refresh);
  const search = createSearch(renderer, on);
  const parts = [
    label(renderer, "To review:", COLOR.muted), tabs.review.box, tabs.tagged.box, label(renderer, "│", COLOR.border), tabs.opened.box,
    new BoxRenderable(renderer, { flexGrow: 1 }), seeAll.box, search.box, refresh.box,
  ];
  for (const part of parts) box.add(part);
  seeAll.set("Mark all seen", PLAIN);

  return {
    box,
    search: search.actions,
    update(view) {
      for (const [name, tab] of Object.entries(view.tabs)) {
        tabs[name].set(tab.label, tab.shown ? SELECTED : PLAIN, { text: String(tab.count), color: tab.fresh ? COLOR.accent : COLOR.muted });
      }
      seeAll.box.visible = view.anyNew;
      refresh.set(view.refreshing ? "Refreshing" : "Refresh", PLAIN);
    },
  };
}

function createSearch(renderer, on) {
  const input = new InputRenderable(renderer, {
    width: 18, placeholder: "Search", placeholderColor: COLOR.muted, textColor: COLOR.text, focusedTextColor: COLOR.text,
    backgroundColor: COLOR.background, focusedBackgroundColor: "#21262d",
  });
  const box = across(renderer, { gap: 1, onMouseDown: () => input.focus(), onMouseOver: () => renderer.setMousePointer("text"), onMouseOut: () => renderer.setMousePointer("default") });
  box.add(label(renderer, "/", COLOR.accent));
  box.add(input);
  input.on("input", (value) => on.search(value));
  return {
    box,
    actions: {
      search: () => input.focus(),
      searching: () => input.focused,
      leaveSearch: () => input.blur(),
      clearSearch: () => { input.value = ""; on.search(""); },
    },
  };
}

// Asks whether to add this list to Rex.
function createOffer(renderer, on) {
  const box = across(renderer, { alignItems: "center", gap: 1, paddingX: 1, visible: false });
  const [add, notNow] = [button(renderer, on.addToRex), button(renderer, on.notNow)];
  const text = "Add this list to Rex, so it's in the command palette and comes back after a restart?";
  add.set("Add", STRONG, { text: "y", color: COLOR.muted });
  notNow.set("Not now", PLAIN, { text: "n", color: COLOR.muted });
  for (const part of [label(renderer, text, COLOR.text, { wrapMode: "word", flexShrink: 1, flexGrow: 1 }), add.box, notNow.box]) box.add(part);
  return box;
}

function createFooter(renderer, on) {
  const box = across(renderer, { justifyContent: "space-between", gap: 2, paddingX: 1 });
  const left = across(renderer, { maxWidth: "100%", gap: 2 });
  const account = link(renderer, on.switchAccount, { flexShrink: 0 });
  const message = label(renderer, "", COLOR.muted, { flexShrink: 1, truncate: true });
  left.add(account.text);
  left.add(message);
  const keys = [["↑↓", "Move"], ["←→", "List"], ["enter", "Open"], ["space", "Seen"], ["a", "Ack"], ["c", "Claude"], ["/", "Search"], ["r", "Refresh"], ["s", "Account"]];
  box.add(left);
  const help = label(renderer, "", COLOR.muted, { flexShrink: 1 });
  box.add(help);
  return {
    box,
    update({ message: { text, bad }, account: host }) {
      message.content = text;
      message.fg = bad ? COLOR.bad : COLOR.muted;
      message.wrapMode = bad ? "word" : "none"; // an error is shown in full, in place of the keys
      message.truncate = !bad;
      help.visible = !bad;
      account.text.visible = host !== null;
      account.set(host ?? "", COLOR.muted);
      const shown = host === null ? keys.slice(0, -1) : keys;
      help.content = new StyledText(shown.flatMap(([key, does]) => [fg(COLOR.text)(key), fg(COLOR.muted)(` ${does}  `)]));
    },
  };
}

function createRow(renderer, id, on) {
  const dot = label(renderer, "", COLOR.accent, { width: 2, flexShrink: 0 });
  const name = link(renderer, () => on.open(id), { flexShrink: 1, truncate: true }); // cut in the middle, so the number stays
  const author = label(renderer, "", COLOR.muted, { flexShrink: 100, truncate: true });
  const badges = label(renderer, "", COLOR.muted, { flexShrink: 0 });
  const time = label(renderer, "", COLOR.muted);
  const title = link(renderer, () => on.open(id), { flexShrink: 1, truncate: true });
  const room = new BoxRenderable(renderer, { width: SLOT_WIDTH, flexShrink: 0 }); // so the title stops before the buttons
  const ack = button(renderer, () => on.ack(id));
  const claude = button(renderer, () => on.claude(id));
  ack.set("Ack", STRONG);

  const slot = new BoxRenderable(renderer, { width: SLOT_WIDTH, flexShrink: 0, alignItems: "flex-end" });
  const buttons = across(renderer, { position: "absolute", top: 0, right: 2, gap: 1 });
  const box = new BoxRenderable(renderer, {
    flexShrink: 0, paddingX: 2, paddingTop: 1, border: ["bottom"], customBorderChars: BOTTOM_LINE, borderColor: COLOR.line,
    onMouseOver: () => { on.hover(id); renderer.setMousePointer("pointer"); },
    onMouseOut: () => renderer.setMousePointer("default"),
    onMouseDown: () => on.pick(id),
  });
  slot.add(time);
  buttons.add(ack.box);
  buttons.add(claude.box);
  box.add(line(renderer, [dot, name.text, author], [badges, slot]));
  box.add(line(renderer, [label(renderer, "", COLOR.muted, { width: 2, flexShrink: 0 }), title.text], [room]));
  box.add(buttons);

  let drawn = "";
  return {
    box,
    update(item) {
      if (JSON.stringify(item) === drawn) return;
      drawn = JSON.stringify(item);
      const ink = item.fresh ? COLOR.text : COLOR.seen;
      dot.content = item.fresh ? "●" : "";
      name.set(`${item.repo} #${item.number}`, ink);
      author.content = item.author ? `  ${item.author.name}` : "";
      author.fg = item.author?.bot ? COLOR.bot : COLOR.muted;
      title.set(item.title, ink, item.fresh);
      badges.content = badgeText(item.badges);
      time.content = item.time;
      claude.box.visible = item.action !== null;
      if (item.action) claude.set(item.action.label, item.action.kind === "busy" || item.action.kind === "waiting" ? WAITING : STRONG);
      box.backgroundColor = item.current ? COLOR.row : "transparent";
      time.visible = !item.current;
      buttons.visible = room.visible = item.current;
    },
  };
}

function badgeText(badges) {
  const parts = badges.map((badge) => fg(TONE[badge.tone])(badge.text));
  return new StyledText(parts.flatMap((part, at) => (at ? [fg(COLOR.muted)("  "), part] : [part])));
}

function line(renderer, left, right) {
  const box = across(renderer, { justifyContent: "space-between", gap: 2, height: 1 });
  const start = across(renderer, { flexShrink: 1, flexGrow: 1 });
  const end = across(renderer, { gap: 2 });
  for (const part of left) start.add(part);
  for (const part of right) end.add(part);
  box.add(start);
  box.add(end);
  return box;
}

// Underlined under the pointer. Its click must not reach the row, which would mark the PR seen.
function link(renderer, open, options) {
  let [content, color, strong, hovered] = ["", COLOR.text, false, false];
  const draw = () => {
    const styled = fg(color)(strong ? bold(content) : content);
    text.content = t`${hovered ? underline(styled) : styled}`;
  };
  const text = label(renderer, "", COLOR.text, {
    ...options,
    onMouseOver: () => { hovered = true; draw(); },
    onMouseOut: () => { hovered = false; draw(); },
    onMouseDown: (event) => { event.stopPropagation(); open(); },
  });
  return { text, set(next, ink, isStrong = false) { [content, color, strong] = [next, ink, isStrong]; draw(); } };
}

// Half blocks above and below the text make the button two lines tall. Its click must not
// reach the row, which would mark the PR seen.
export function button(renderer, action) {
  let [style, hovered] = [PLAIN, false];
  const middle = label(renderer, "", COLOR.text);
  const edges = ["▄", "▀"].map(() => label(renderer, "", COLOR.text));
  const paint = () => {
    const fill = hovered ? style.hover : style.fill;
    middle.bg = fill;
    middle.fg = style.color;
    for (const edge of edges) edge.fg = fill;
  };
  const box = new BoxRenderable(renderer, {
    flexShrink: 0,
    onMouseOver: () => { hovered = true; paint(); renderer.setMousePointer("pointer"); },
    onMouseOut: () => { hovered = false; paint(); renderer.setMousePointer("default"); },
    onMouseDown: (event) => { event.stopPropagation(); action(); },
  });
  for (const part of [edges[0], middle, edges[1]]) box.add(part);
  return {
    box,
    set(text, next, count) {
      style = next;
      const width = text.length + (count ? count.text.length + 1 : 0) + 4;
      middle.content = count ? t`  ${text} ${fg(count.color)(count.text)}  ` : `  ${text}  `;
      edges[0].content = "▄".repeat(width);
      edges[1].content = "▀".repeat(width);
      paint();
    },
  };
}
