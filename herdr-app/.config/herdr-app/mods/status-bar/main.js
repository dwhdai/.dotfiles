// Herdr's workspace-status, cloned to add the todo list's counts (mods/todo)
// in the middle of the bar: open tasks and those completed today, read from
// the list's Markdown file. A click there opens the todo dialog.
import { View, div, svg } from "gpui-kit";
import { usageCard, fetchUsage } from "./usage.js";
import { checking } from "herdr";
import { h_flex } from "gpui-base";
import { spaces, agents, theme, run, window, keys, home, readTextFile, watchFolder } from "herdr";

// The todo list's file (mods/todo writes it; Obsidian may too).
const VAULT = () => `${home()}/Documents/ht-vault`;
const TODO_FILE = () => `${VAULT()}/todo_list.md`;

function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

export default class WorkspaceStatus extends View {
  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const key = formatShortcut(b?.keys, window()?.platform === "macos");
    return key ? `${key}  commands` : "commands";
  }

  init(_props, cx) {
    this.usage = {};
    this.hoverState = {};
    if (!checking()) {
      for (const provider of ["claude", "codex"]) {
        cx.spawn(async (cx) => {
          for (;;) {
            if (window()?.visible) {
              this.usage[provider] = await fetchUsage(provider);
              cx.notify();
            }
            await cx.sleep(60000);
          }
        });
      }
    }
    this.open = 0;
    this.doing = 0;
    this.completed = []; // each done task's completed date, "" when unknown
    cx.spawn(async (cx) => {
      for (;;) {
        await this.count();
        cx.notify();
        try { await watchFolder(VAULT()); } catch { await cx.sleep(10000); }
      }
    });
  }

  async count() {
    const text = (await readTextFile(TODO_FILE()).catch(() => null)) ?? "";
    this.open = 0;
    this.doing = 0;
    this.completed = [];
    for (const line of text.split("\n")) {
      // An open task with a started time is in progress ("[/]" is the older mark).
      if (line.startsWith("- [/] ") || (line.startsWith("- [ ] ") && line.includes(" | started: "))) this.doing++;
      else if (line.startsWith("- [ ] ")) this.open++;
      else if (/^- \[[xX]\] /.test(line)) this.completed.push(/ \| completed: (\d{4}-\d\d-\d\d)/.exec(line)?.[1] ?? "");
    }
  }

  todo(t) {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const done = this.completed.filter(d => d === today).length;
    const open = this.open;
    const doing = this.doing;
    return h_flex().id("todo").gap(6).items_center().cursor_pointer().hover(s => s.text_color(t.foreground))
      .on_click(() => run("mod.open", { name: "todo" }))
      .child(div().text_color(open || doing ? t.accent : t.dim).child("☑"))
      .child(`${doing} in progress · ${open} backlog`)
      .when(done > 0, el => el.child(div().text_color(t.dim).child(`· ${done} done today`)));
  }

  render() {
    const t = theme();
    const usage = usageCard(t, this.usage, this.hoverState);
    const space = spaces().find(s => s.active);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    // Two equal sides keep the todo counts centered whatever each side holds.
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(h_flex().flex_1().min_w(0).gap(16).items_center().overflow_hidden()
        .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
        .when(Boolean(space?.branch), el => el.child(label("branch", space.branch)))
        .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
          .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`)))))
      .child(this.todo(t))
      .child(h_flex().flex_1().min_w(0).justify_end().items_center().gap(14)
        .when(Boolean(usage), el => el.child(usage))
        .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t))));
  }
}
