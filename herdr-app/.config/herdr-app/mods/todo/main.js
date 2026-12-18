// A todo list, kept as a Markdown checklist in the Obsidian vault
// (~/Documents/ht-vault/todo_list.md), one line per task:
//
//   - [ ] Backlog task | created: 2026-12-07 11:20
//   - [ ] In-progress task | created: 2026-12-07 11:20 | started: 2026-12-07 11:30
//   - [x] Done task | created: 2026-12-07 11:20 | started: 2026-12-07 11:30 | completed: 2026-12-07 11:45
//
// "started" is when the task was moved to In progress, and is what marks an
// open task as in progress (Obsidian draws any other checkbox mark as ticked);
// a task moved back to the backlog loses it.
//
// Drag a task between the In progress and Backlog sections to move it.
//
// The file is the only store: every change reads it fresh, edits that one
// line and writes it back, so edits made in Obsidian are kept, as are any
// other lines in the note. cmd-shift-t ("mod.open:todo" in keys.json) opens
// this as a dialog; mods/status-bar shows the counts in the footer.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, props, closeOverlay, home, readTextFile, writeTextFile, notify, checking } from "herdr";

const FILE = () => `${home()}/Documents/ht-vault/todo_list.md`;
const HEADER = "# Todo list\n\n";
const TASK = /^- \[( |x|X|\/)\] (.*?)(?: \| created: ([^|]*?))?(?: \| started: ([^|]*?))?(?: \| completed: ([^|]*?))?\s*$/;

const pad = (n) => String(n).padStart(2, "0");
const day = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const stamp = (d) => `${day(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

// "2026-12-06 12:00" -> "Dec 06 | 12:00"; anything else is shown as written.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function short(time) {
  const m = /^\d{4}-(\d\d)-(\d\d) (\d\d:\d\d)$/.exec(time);
  return m && MONTHS[m[1] - 1] ? `${MONTHS[m[1] - 1]} ${m[2]} | ${m[3]}` : time;
}

function parse(line) {
  const m = TASK.exec(line);
  if (!m) return null;
  const done = m[1] === "x" || m[1] === "X";
  // "[/]" is how in-progress tasks were first written; read it as started.
  const started = m[4] ?? (m[1] === "/" ? m[3] || stamp(new Date()) : "");
  return { done, doing: !done && !!started, name: m[2], created: m[3] ?? "", started, completed: m[5] ?? "" };
}

function format(task) {
  return `- [${task.done ? "x" : " "}] ${task.name}`
    + (task.created ? ` | created: ${task.created}` : "")
    + (task.started ? ` | started: ${task.started}` : "")
    + (task.done && task.completed ? ` | completed: ${task.completed}` : "");
}

const split = (text) => (text ?? HEADER).replace(/\n$/, "").split("\n");

export default class Todo extends View {
  init(_props, cx) {
    this.tasks = [];
    this.showDone = false;
    this.editing = null; // { task, input } while a name is being edited
    this.drag = null; // { task, y, moved, over } while a row is pressed or dragged
    this.dragged = false; // the last press ended as a drag, so it is not a click
    this.input = InputState.new({ placeholder: "Add a task…" });
    this.input.on("submit", (_e, cx) => {
      const name = this.input.value().trim().replaceAll("|", "/");
      if (!name) return;
      this.input.set_value("");
      this.change(cx, (lines) => {
        const last = lines.findLastIndex((l) => parse(l));
        lines.splice(last >= 0 ? last + 1 : lines.length, 0, format({ done: false, name, created: stamp(new Date()) }));
      });
    });
    this.inputFocused = false;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.handle = cx.focus_handle();
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    this.change(cx, null);
  }

  // Reads the file, applies `edit` to its lines (null: just load) and writes
  // it back. Changes run one after another; a write that lost a race with
  // another editor is retried once on the newer text.
  change(cx, edit) {
    const work = async (cx) => {
      for (let attempt = 0; ; attempt++) {
        const text = await readTextFile(FILE());
        const lines = split(text);
        if (edit && !checking()) {
          edit(lines);
          try {
            await writeTextFile(FILE(), lines.join("\n") + "\n", text);
          } catch (e) {
            if (attempt === 0) continue;
            throw e;
          }
        }
        this.tasks = lines.map((line, at) => ({ ...parse(line), line, at })).filter((t) => t.name !== undefined);
        return;
      }
    };
    const run = (this.queue ?? Promise.resolve()).then(() => new Promise((resolve) => {
      cx.spawn(async (cx) => {
        try { await work(cx); } catch (e) { notify({ title: "Todo", body: String(e?.message ?? e), level: "error" }); }
        cx.notify();
        resolve();
      });
    }));
    this.queue = run;
  }

  // The task's line now: where it was, or wherever the same text moved to.
  edit(cx, task, apply) {
    this.change(cx, (lines) => {
      const at = lines[task.at] === task.line ? task.at : lines.indexOf(task.line);
      if (at >= 0) apply(lines, at);
    });
  }

  toggle(cx, task) {
    this.edit(cx, task, (lines, at) => {
      const done = !task.done;
      lines[at] = format({ ...task, done, started: done ? task.started : "", completed: done ? stamp(new Date()) : "" });
    });
  }

  // Dragging: a press on a row arms it, moving a few pixels starts the drag,
  // and releasing over a section moves the task there.
  drop(cx, doing) {
    const drag = this.drag;
    this.drag = null;
    if (!drag?.moved) return;
    this.dragged = true;
    if (drag.task.doing !== doing) {
      this.edit(cx, drag.task, (lines, at) => { lines[at] = format({ ...drag.task, doing, started: doing ? stamp(new Date()) : "" }); });
    }
    cx.notify();
  }

  // Click a task's name to edit it in place: Enter or clicking away saves,
  // Esc keeps the old name.
  rename(cx, task) {
    if (this.drag?.moved || this.dragged) return; // the release that ends a drag
    this.finish(cx, true);
    const input = InputState.new({ value: task.name });
    input.on("submit", (_e, cx) => this.finish(cx, true));
    input.on("blur", (_e, cx) => this.finish(cx, true));
    this.editing = { task, input };
    input.focus();
    cx.notify();
  }

  finish(cx, save) {
    const editing = this.editing;
    if (!editing) return;
    this.editing = null;
    const name = editing.input.value().trim().replaceAll("|", "/");
    if (save && name && name !== editing.task.name) {
      this.edit(cx, editing.task, (lines, at) => { lines[at] = format({ ...editing.task, name }); });
    }
    this.input.focus();
    cx.notify();
  }

  dismiss() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  row(task, t) {
    const time = short(task.done ? task.completed : task.created);
    const editing = this.editing && this.editing.task.at === task.at && this.editing.task.line === task.line;
    const dragging = this.drag?.moved && this.drag.task.at === task.at;
    return h_flex().id(`todo-${task.at}`).w_full().px(10).py(5).gap(8).items_start()
      .hover((s) => s.bg(t.hover))
      .when(dragging, (el) => el.opacity(0.4))
      .when(!task.done && !editing, (el) => el.on_mouse_down("left", (e) => {
        this.dragged = false;
        this.drag = { task, y: e.position.y, moved: false, over: null };
      }))
      .child(h_flex().id(`todo-check-${task.at}`).flex_shrink_0().mt(2).w(14).h(14).items_center().justify_center().rounded(3)
        .border_1().border_color(task.done ? t.done : t.input).bg(task.done ? t.done : t.background)
        .text_size(10).text_color(t.background).cursor_pointer()
        .on_click((_e, cx) => this.toggle(cx, task)).child(task.done ? "✓" : ""))
      .child(editing
        ? div().flex_1().min_w(0).child(Input.new(this.editing.input).h(22).px(4).rounded(4).border_1()
          .border_color(t.accent).bg(t.background).text_color(t.foreground))
        : div().id(`todo-name-${task.at}`).flex_1().min_w(0).cursor_text().text_color(task.done ? t.dim : t.foreground)
          .when(task.done, (el) => el.line_through())
          .on_click((_e, cx) => this.rename(cx, task)).child(task.name))
      .child(div().flex_shrink_0().text_size(11).text_color(t.dim).child(time))
      .child(div().id(`todo-x-${task.at}`).flex_shrink_0().px(4).rounded(3).text_color(t.dim)
        .hover((s) => s.bg(t.raised).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); this.edit(cx, task, (lines, at) => lines.splice(at, 1)); })
        .child("×"));
  }

  render() {
    const t = theme();
    // Open tasks oldest first. Done tasks stay in the file but are hidden
    // until asked for, then listed below, most recently completed first.
    const by = (key, dir) => (a, b) => (a[key] || "9").localeCompare(b[key] || "9") * dir || a.at - b.at;
    const open = this.tasks.filter((i) => !i.done).sort(by("created", 1));
    const doing = open.filter((i) => i.doing);
    const backlog = open.filter((i) => !i.doing);
    const done = this.tasks.filter((i) => i.done).sort(by("completed", -1));
    const moving = this.drag?.moved ? this.drag : null;
    // A section: its heading and rows, and where a dragged task is dropped.
    const section = (id, title, isDoing, rows, empty) => {
      const target = moving && moving.task.doing !== isDoing;
      const over = target && moving.over === id;
      return v_flex().id(`todo-${id}`).flex_shrink_0().w_full().pb(6)
        .border_1().border_color(over ? t.accent : t.popover).when(over, (el) => el.bg(t.hover))
        .on_mouse_move((_e, cx) => { if (this.drag?.moved && this.drag.over !== id) { this.drag.over = id; cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => this.drop(cx, isDoing))
        .child(div().px(10).pt(6).pb(2).text_size(11).font_semibold().text_color(t.dim).child(`${title} · ${rows.length}`))
        .children(rows.map((i) => this.row(i, t)))
        .when(rows.length === 0, (el) => el.child(div().px(10).py(5).text_color(t.dim).child(target ? "Drop here" : empty)));
    };
    return v_flex().id("todo").relative().track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        if (this.drag) { this.drag = null; cx.notify(); }
        else if (this.editing) this.finish(cx, false);
        else this.dismiss();
        cx.stop_propagation();
      })
      .on_window_mouse_move((e, cx) => {
        const drag = this.drag;
        if (!drag) return;
        if (e.pressed_button !== "left") { this.drag = null; if (drag.moved) cx.notify(); return; }
        if (!drag.moved && Math.abs(e.position.y - drag.y) <= 4) return;
        drag.moved = true;
        drag.at = e.local_position; // where the pointer is in the dialog, for the row that follows it
        cx.notify();
      })
      .size_full().min_h(0).bg(t.popover).text_size(12.5).text_color(t.foreground)
      .child(h_flex().flex_shrink_0().h(34).px(10).gap(8).items_center()
        .child(div().font_semibold().child("Todo"))
        .child(div().flex_1().text_color(t.dim).child(open.length ? `${open.length} open` : this.tasks.length ? "all done" : ""))
        .when(done.length > 0, (el) => el.child(div().id("todo-done").px(6).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_click((_e, cx) => { this.showDone = !this.showDone; cx.notify(); })
          .child(this.showDone ? "Hide done" : `Show done (${done.length})`)))
        .child(div().id("todo-close").px(6).rounded(4).text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.raised).text_color(t.foreground)).on_click(() => this.dismiss()).child("×")))
      .child(div().flex_shrink_0().px(10).pb(8)
        .child(Input.new(this.input).h(30).px(8).rounded(6).border_1()
          .border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_color(t.foreground)))
      .child(v_flex().id("todo-list").flex_1().min_h(0).overflow_y_scrollbar()
        .child(section("doing", "In progress", true, doing, "Drag a task here to start it."))
        .child(section("backlog", "Backlog", false, backlog, "Nothing waiting."))
        .when(this.showDone, (el) => el
          .child(div().px(10).pt(6).pb(2).text_size(11).font_semibold().text_color(t.dim).child(`Done · ${done.length}`))
          .children(done.map((i) => this.row(i, t)))))
      // The dragged task, following the pointer. No id or handlers, so the
      // section underneath still gets the release.
      .when(!!moving?.at, (el) => el.child(h_flex().absolute().left(Math.max(4, Math.min(moving.at.x - 20, 150))).top(moving.at.y + 6)
        .w(260).px(10).py(5).gap(8).items_center().rounded(6).border_1().border_color(t.accent).bg(t.raised).shadow_lg()
        .child(div().flex_shrink_0().w(14).h(14).rounded(3).border_1().border_color(t.input).bg(t.background))
        .child(div().flex_1().min_w(0).truncate().child(moving.task.name))));
  }
}
