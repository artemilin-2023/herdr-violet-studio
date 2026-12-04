import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, props, run, theme } from "herdr";
import { appendSession } from "./append-session.js";
import { shortcut } from "./session-new-menu.js";

const ITEMS = [
  { label: "Rename", command: "tab.rename", icon: "square-pen" },
  { label: "New tab", command: "tabs-activity.append-session", icon: "plus" },
  { label: "Close", command: "tab.close", icon: "x" },
];

export default class SessionTabMenu {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(i, cx) {
    const { target, overlay } = props();
    if (ITEMS[i].command === "tabs-activity.append-session") {
      if (this.creating) return;
      this.creating = true;
      cx.spawn(async () => {
        try { await appendSession({ space: target.space, overlay }); }
        finally { this.creating = false; }
      });
      return;
    }
    closeOverlay(overlay);
    run(ITEMS[i].command, { id: target.id });
  }

  render() {
    const t = theme();
    return v_flex().id("session-tab-menu").track_focus(this.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % ITEMS.length;
        else if (e.key === "up") this.at = (this.at + ITEMS.length - 1) % ITEMS.length;
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(ITEMS.map(({ label, command, icon }, i) => v_flex()
        .when(command === "tab.close", el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
        .child(h_flex().id(`session-tab-action-${i}`).h(31).px(8).gap(9).rounded(7).items_center().text_color(t.foreground)
          .when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
          .on_click((_e, cx) => this.choose(i, cx))
          .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14).flex_none().text_color(t.muted))
          .child(div().flex_1().child(label))
          .child(div().text_size(11).text_color(t.dim).child(shortcut(command))))));
  }
}
