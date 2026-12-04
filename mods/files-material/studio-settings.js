import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, theme } from "herdr";
import { EncodingSettings } from "./file-encoding.js";
import { FileSearchSettings } from "./file-search-settings.js";
import { RepositorySettings } from "./repository-settings.js";

const TABS = [
  ["encodings", "File encodings"],
  ["file-search", "File search exclusions"],
  ["repositories", "Repositories"],
];

export function openStudioSettings(tab = "encodings", extension) {
  openOverlay({ mod: "files-material", kind: "dialog", width: 540, height: 520,
    props: { mode: "studio-settings", tab, extension } });
}

export class StudioSettings {
  constructor({ tab, extension }) {
    this.tab = TABS.some(([id]) => id === tab) ? tab : "encodings";
    this.encodings = new EncodingSettings(extension);
    this.fileSearch = new FileSearchSettings();
    this.repositories = new RepositorySettings();
  }

  select(tab, cx) {
    if (tab === this.tab) return;
    if (this.tab === "encodings") this.encodings.extension.blur();
    else if (this.tab === "file-search") this.fileSearch.input.blur();
    this.tab = tab;
    cx.notify();
  }

  close() {
    this.encodings.extension.release();
    this.fileSearch.input.release();
  }

  render(cx) {
    const t = theme();
    this.repositories.load(cx);
    const panel = this.tab === "encodings" ? this.encodings
      : this.tab === "file-search" ? this.fileSearch : this.repositories;
    return v_flex().id("violet-studio-settings").size_full().min_h(0).bg(t.chrome).text_color(t.foreground)
      .child(h_flex().h(48).flex_none().px(16).items_center().justify_between()
        .child(div().font_semibold().text_size(16).child("Violet Studio Settings"))
        .child(div().id("close-studio-settings").size(26).flex().items_center().justify_center().rounded(5)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
          .role("button").accessibility_label("Close Violet Studio Settings").tooltip("Close")
          .on_click(() => closeOverlay(props().overlay))
          .child(svg("mods/workspace-chrome/x.svg").size(14))))
      .child(h_flex().role("tab_list").flex_none().px(16).pb(8).gap(6).border_b(1).border_color(t.border)
        .children(TABS.map(([id, label]) => {
          const active = id === this.tab;
          return div().id("studio-settings-tab-" + id).role("tab").aria_selected(active)
            .h(30).px(11).flex().items_center().rounded(5).text_size(13).cursor_pointer()
            .bg(active ? t.selected : t.chrome).text_color(active ? t.foreground : t.muted)
            .hover(s => s.text_color(t.foreground))
            .on_click((_event, cx) => this.select(id, cx)).child(label);
        })))
      .child(div().role("tab_panel").flex().flex_1().min_h(0).min_w(0).overflow_hidden()
        .child(panel.render(cx)));
  }
}
