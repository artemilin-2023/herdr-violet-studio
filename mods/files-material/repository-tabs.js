import { div, svg } from "gpui-kit";
import { h_flex, Scrollbar, ScrollHandle, v_flex } from "gpui-base";
import { run, shared, theme } from "herdr";
import { activeRepository, currentInventory, includedRepositories, location, moveRepository, selectRepository } from "./repositories.js";
import { openStudioSettings } from "./studio-settings.js";
import { TabDrag } from "./tab-drag.js";

const TAB_WIDTH = 144;
const GAP = 4;
const dragScope = (place, inventory) => JSON.stringify([place.space, place.on, inventory?.root]);

export class RepositoryTabs {
  constructor() {
    this.scroll = ScrollHandle.new();
    this.drag = new TabDrag(this.scroll, GAP, TAB_WIDTH);
  }

  close() {
    this.scroll.release();
  }

  wheel(event, cx, count) {
    const delta = event.delta_lines ?? event.delta;
    const width = this.scroll.viewport_size().width;
    if (!delta.y || Math.abs(delta.x) >= Math.abs(delta.y) || this.scroll.content_size().width <= width) return;
    const x = this.scroll.offset().x, stride = TAB_WIDTH + GAP;
    const next = delta.y > 0 ? Math.ceil(x / stride) - 1 : Math.floor((x + width) / stride);
    this.scroll.scroll_to_item(Math.max(0, Math.min(count - 1, next)));
    cx.stop_propagation();
    cx.notify();
  }

  render() {
    const t = theme(), place = location(), inventory = currentInventory(place), repos = includedRepositories(inventory);
    const scope = dragScope(place, inventory);
    this.drag.sync(scope, repos.map(repo => repo.id));
    const scan = shared("studio-changes.repository-marks");
    const marks = inventory && scan?.key === JSON.stringify([inventory.on ?? null, inventory.root]) ? scan.marks : {};
    const selected = activeRepository(inventory);
    const active = repos.findIndex(repo => repo === selected);
    const shouldReveal = this.selectedRoot !== selected?.root || this.activeIndex !== active;
    this.selectedRoot = selected?.root;
    this.activeIndex = active;
    if (shouldReveal && active >= 0) this.scroll.scroll_to_item(active);

    const button = (id, icon, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center()
      .rounded(5).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer().role("button").accessibility_label(label).tooltip(label)
      .on_click(action).child(svg(icon).size(14));
    return h_flex().id("repository-strip").size_full().min_w(0).px(10).gap(7).items_center()
      .bg(t.chrome).border_b(1).border_color(t.border)
      .child(repos.length
        ? v_flex().relative().flex_1().min_w(0).h_full().pt(8)
          .child(this.drag.observe(h_flex().id("repository-tabs").role("tab_list").flex_1().min_w(0).min_h(0).items_center().gap(GAP)
          .overflow_x_scroll().track_scroll(this.scroll)
          .on_scroll_wheel((event, cx) => this.wheel(event, cx, repos.length))
          .on_size_change((_size, cx) => {
            if (active < 0 || this.drag.press) return;
            this.scroll.scroll_to_item(active);
            cx.notify();
          })
          .children(repos.map((repo, index) => {
            const active = repo === selected;
            const changed = marks[repo.root] === true;
            return this.drag.tab(h_flex().id("repository-tab-" + repo.id).role("tab").aria_selected(active)
              .relative().w(TAB_WIDTH).h(26).flex_none().items_center().justify_center().px(21).rounded(6)
              .bg(active ? t.selected : t.chrome).text_size(12).text_color(active ? t.foreground : t.muted)
              .hover(s => s.bg(t.hover)).tooltip(changed ? repo.root + "\nUncommitted changes" : repo.root)
              .accessibility_label(changed ? repo.label + ", uncommitted changes" : repo.label), repo.id)
              .when(index > 0, el => el.child(div().absolute().left(-2).top(6).w(1).h(14).bg(t.accent).opacity(0.25)))
              .when(changed, el => el.child(div().absolute().left(8).top(9).size(8).rounded(4).bg(t.accent)))
              .child(div().min_w(0).truncate().child(repo.label));
          })), id => {
            const currentPlace = location(), current = currentInventory(currentPlace);
            if (dragScope(currentPlace, current) !== scope) return;
            const repo = includedRepositories(current).find(repo => repo.id === id);
            if (!repo || id === activeRepository(current)?.id) return;
            globalThis[Symbol.for("herdr.studio-changes.focus")] = true;
            selectRepository(current, repo);
          }, (id, index, ids) => {
            const currentPlace = location(), current = currentInventory(currentPlace);
            if (dragScope(currentPlace, current) === scope && moveRepository(current, id, index, ids)) {
              this.scroll.scroll_to_item(index);
            }
          }))
          .child(Scrollbar.horizontal("repository-tabs").viewport_from_layout().mt(2).h(6).flex_none())
          .when(this.drag.marker != null, el => el.child(this.drag.indicator(t.accent)))
        : div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted)
          .child(inventory?.error ?? (inventory ? "No repositories included" : "Finding repositories…")))
      .when(Boolean(inventory?.warning && repos.length), el => el.child(div().flex_none().text_size(12)
        .text_color(t.blocked).tooltip(inventory.warning).child("Scan incomplete")))
      .child(div().w(1).h(16).flex_none().bg(t.accent).opacity(0.35))
      .child(button("refresh-repositories", "mods/files-material/search-refresh.svg", "Refresh repositories",
        () => run("studio-changes.refresh-repositories")))
      .child(button("repository-settings", "mods/workspace-chrome/settings.svg", "Repository settings",
        () => openStudioSettings("repositories")));
  }
}
