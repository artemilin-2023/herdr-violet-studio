import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, theme } from "herdr";
import { currentInventory, excludedRepositories, location, saveRepositoryChoices, scanRepositories } from "./repositories.js";

export class RepositorySettings {
  constructor() {
    this.place = location();
    this.inventory = currentInventory();
    this.choices = new Map();
  }

  load(cx) {
    if (this.requested || checking()) return;
    this.requested = true;
    this.loading = true;
    cx.spawn(async cx => {
      try {
        const inventory = await scanRepositories(this.place);
        if (inventory.root !== this.inventory?.root) this.choices.clear();
        this.inventory = inventory;
      } catch (error) {
        this.error = String(error);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  save(cx) {
    saveRepositoryChoices(this.inventory, this.choices);
    this.choices.clear();
    this.message = "Saved repository choices";
    cx.notify();
  }

  render() {
    const t = theme(), inventory = this.inventory, repos = inventory?.repos ?? [];
    const excluded = inventory?.root ? excludedRepositories(inventory) : new Set();
    const notice = this.error || inventory?.warning || inventory?.error || this.message;
    return v_flex().id("repository-preferences").size_full().min_h(0).bg(t.chrome)
      .text_color(t.foreground).text_size(13).p(16).gap(10)
      .when(Boolean(inventory?.root), el => el.child(div().flex_none().truncate().text_color(t.muted)
        .tooltip(inventory.root).child(inventory.root)))
      .child(v_flex().id("repository-preference-list").flex_1().min_h(0).overflow_y_scrollbar()
        .children(repos.map(repo => {
          const include = this.choices.get(repo.id) ?? !excluded.has(repo.id);
          return h_flex().id("include-repository-" + repo.id).role("button")
            .accessibility_label((include ? "Exclude " : "Include ") + repo.label)
            .h(32).flex_none().min_w(0).px(8).gap(8).items_center().rounded(5)
            .cursor_pointer().hover(s => s.bg(t.hover)).tooltip(repo.root)
            .on_click((_event, cx) => {
              if (include === excluded.has(repo.id)) this.choices.delete(repo.id);
              else this.choices.set(repo.id, !include);
              this.message = null;
              cx.notify();
            })
            .child(div().flex_1().min_w(0).truncate().child(repo.label))
            .child(div().w(72).h(23).flex_none().flex().items_center().justify_center().rounded(4)
              .bg(include ? t.selected : t.raised).text_color(include ? t.foreground : t.muted)
              .text_size(12).child(include ? "Include" : "Exclude"));
        }))
        .when(this.loading && !repos.length, el => el.child(div().text_color(t.muted).child("Finding repositories…"))))
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w(0).text_color(t.muted).child(notice ?? ""))
        .child(div().id("save-repositories").h(28).px(12).flex_none().flex().items_center().rounded(5)
          .role("button").bg(this.choices.size ? t.solid : t.raised)
          .text_color(this.choices.size ? t.solid_foreground : t.dim)
          .when(this.choices.size > 0, el => el.cursor_pointer().hover(s => s.opacity(0.85))
            .on_click((_event, cx) => this.save(cx))).child("Save")));
  }
}
