import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, run, theme } from "herdr";

export default class SettingsMenu extends View {
  open(section) {
    closeOverlay(props().overlay);
    if (section === "general") {
      run("app.settings");
      return;
    }
    openOverlay({ mod: "files-material", kind: "dialog", width: 540, height: 520,
      props: { mode: "studio-settings", tab: "encodings" } });
  }

  render() {
    const t = theme();
    const item = (section, icon, label) => h_flex().id("settings-" + section).h(34).px(8).gap(8)
      .items_center().rounded(6).cursor_pointer().hover(style => style.bg(t.hover))
      .on_click(() => this.open(section))
      .child(svg("mods/workspace-chrome/" + icon + ".svg").size(15).text_color(t.muted))
      .child(label);

    return v_flex().size_full().bg(t.chrome).text_color(t.foreground).text_size(13).p(10).gap(4)
      .child(div().px(8).pb(4).font_weight(600).child("Herdr settings"))
      .child(item("general", "settings", "Settings"))
      .child(item("studio", "file-text", "Violet Studio Settings"));
  }
}
