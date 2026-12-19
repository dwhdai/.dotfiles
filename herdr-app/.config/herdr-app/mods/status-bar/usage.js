import { div } from "gpui-kit";
import { h_flex, v_flex, Popup } from "gpui-base";
import { exec, home } from "herdr";

export async function fetchUsage(provider) {
  try {
    const result = await exec(home() + "/.dotfiles/scripts/herdr-usage", [provider], { timeout: 15000 });
    return result.code === 0 ? JSON.parse(result.stdout) : null;
  } catch {
    return null;
  }
}

function remaining(seconds) {
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return minutes + "m";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h " + minutes % 60 + "m";
  return Math.floor(minutes / 1440) + "d " + Math.floor(minutes % 1440 / 60) + "h";
}

const color = (t, used) => used >= 90 ? t.blocked : used >= 75 ? t.working : t.muted;
const percent = used => Math.round(used) + "%";

function meter(t, label, row, now) {
  const ink = color(t, row.used);
  return h_flex().items_center().gap(10).text_size(12).text_color(t.muted)
    .child(div().w(52).child(label))
    .child(div().w(100).h(5).rounded(3).bg(t.raised)
      .when(row.used > 0, el => el.child(div().w(row.used).h(5).rounded(3).bg(row.used >= 75 ? ink : t.accent))))
    .child(div().w(36).text_right().text_color(ink).child(percent(row.used)))
    .child(div().w(62).text_right().child(remaining(row.end - now)));
}

export function usageCard(t, data, state) {
  const now = Date.now() / 1000;
  const trigger = h_flex().items_center().gap(12).px(4).h(24).rounded(4).hover(s => s.bg(t.hover));
  const card = v_flex().w(314).p(16).gap(10).rounded(9).bg(t.popover).border_1().border_color(t.border);
  let count = 0;
  for (const [key, icon, name] of [["claude", "✳", "Claude Code"], ["codex", "◎", "Codex"]]) {
    const rows = data[key];
    const session = rows?.session?.end > now ? rows.session : null;
    const week = rows?.week?.end > now ? rows.week : null;
    const primary = session ?? week;
    if (!primary) continue;
    const suffix = session ? (key === "claude" ? " 5h" : "") : " wk";
    trigger.child(h_flex().items_center().gap(5).text_color(color(t, primary.used))
      .child(icon).child(percent(primary.used) + suffix));
    if (count++) card.child(div().h(1).w_full().bg(t.border));
    card.child(h_flex().items_center().justify_between().text_size(13).text_color(t.foreground)
      .child(icon + "  " + name)
      .child(div().text_size(11).text_color(t.muted).child("Resets in")));
    if (session) card.child(meter(t, "Session", session, now));
    if (week) card.child(meter(t, "Weekly", week, now));
  }
  if (!count) {
    state.open = false;
    state.pending = null;
    return null;
  }
  // Both surfaces share the delay so the pointer can cross the gap.
  const hover = (on, cx) => {
    const pending = state.pending = {};
    cx.spawn(async cx => {
      await cx.sleep(on ? 250 : 200);
      if (pending !== state.pending || state.open === on) return;
      state.open = on;
      cx.notify();
    });
  };
  trigger.id("usage-trigger").on_hover(hover);
  return Popup.new("usage", trigger).anchor("bottom_right")
    .when(state.open, el => el.content(card.id("usage-card").on_hover(hover)));
}
