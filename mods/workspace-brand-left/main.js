// Adapted from the Herdr App workspace-chrome mod for Violet Studio.
import { View, div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, theme, window } from "herdr";

export default class WorkspaceBrand extends View {
  render() {
    const t = theme();
    const w = window();
    return h_flex().size_full().pl(w?.platform === "macos" && !w.fullscreen ? 76 : 14).gap(6).items_center()
      .bg(t.chrome).border_b(1).border_color(t.border).text_size(13.5)
      .child(image("frame/welcome/herdr.png").size(20).rounded(5).flex_none())
      .child(div().font_semibold().text_color(t.foreground).child("Herdr"))
      .child(div().id("workspace-search").size(26).flex_none().flex().items_center().justify_center().rounded(6)
        .cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Search").accessibility_label("Search")
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click(() => run("mod.open", { name: "picker" }))
        .child(svg("mods/workspace-brand-left/search.svg").size(15)));
  }
}
