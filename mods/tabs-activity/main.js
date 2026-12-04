// Adapted from the Herdr App tabs mod for Violet Studio.
import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { checking, nextCommand, spaces, panes, run, openOverlay, theme, window, layout, settings, props } from "herdr";
import { appendSession } from "./append-session.js";
import SessionNewMenu from "./session-new-menu.js";
import SessionTabMenu from "./session-tab-menu.js";
import { TabDrag } from "./tab-drag.js";

const TAB_GAP = 5;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export default class Tabs extends View {
  init(_props, cx) {
    const mode = props()?.mode;
    if (mode === "activity-rail") return;
    if (mode === "session-new-menu" || mode === "session-tab-menu") {
      this.menu = mode === "session-new-menu" ? new SessionNewMenu() : new SessionTabMenu();
      this.menu.init(_props, cx);
      return;
    }
    this.scroll = ScrollHandle.new();
    this.drag = new TabDrag(this.scroll, TAB_GAP);
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    if (!checking()) cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand();
        if (command === "append-session") await appendSession({ space: spaces().find(space => space.active)?.id });
      }
    });
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (this.drag.press) return;
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.has(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  togglePanel(id) {
    const root = layout();
    const panel = find(root, "panel"), body = find(root, "panel-body");
    if (!panel || !body) return;
    if (!panel.hidden && body.active === "changes") globalThis[Symbol.for("herdr.studio-changes.close-diff")]?.();
    if (!panel.hidden && body.active === id) {
      run("layout.hide", { id: "panel" });
    } else {
      if (id === "changes") globalThis[Symbol.for("herdr.studio-changes.focus")] = true;
      run("layout.select", { stack: "panel-body", child: id });
      run("layout.show", { id: "panel" });
    }
  }

  renderActivityRail(t) {
    const root = layout();
    const panel = find(root, "panel");
    const active = panel && !panel.hidden ? find(root, "panel-body")?.active : null;
    const button = (id, label, icon) => div().id("activity-" + id).size(30).flex_none().flex().items_center().justify_center().rounded(6)
      .cursor_pointer().bg(active === id ? t.selected : t.chrome).text_color(active === id ? t.foreground : t.muted)
      .hover(style => style.bg(t.hover).text_color(t.foreground)).tooltip(label).accessibility_label(label)
      .on_click(() => this.togglePanel(id)).child(svg(icon).size(18));
    return v_flex().size_full().pt(7).gap(7).items_center().bg(t.chrome).border_r(1).border_color(t.border)
      .child(button("files", "Files", "mods/files/file.svg"))
      .child(button("search", "Search file contents", "mods/workspace-brand-left/search.svg"))
      .child(button("changes", "Changes", "mods/studio-changes/changes.svg"));
  }

  render() {
    const t = theme();
    if (props()?.mode === "activity-rail") return this.renderActivityRail(t);
    if (this.menu) return this.menu.render();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    this.drag.sync(space?.id, shown.map(tab => tab.id));
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      return this.drag.tab(h_flex().id(`tab-${c.id}`).relative().h(26).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .on_size_change((size, cx) => {
          this.drag.widths.set(c.id, size.width / settings().zoom);
          if (i <= active && !this.drag.press) {
            this.scroll.scroll_to_item(active);
            cx.notify();
          }
        })
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)), c.id, () => run("tab.rename", { id: c.id }))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "tabs-activity", kind: "popup", width: 200, props: { mode: "session-tab-menu", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(i > 0, el => el.child(div().absolute().left(-3).top(5).w(1).h(14).bg(t.accent).opacity(0.22)))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).size(18).flex_none().flex().items_center().justify_center()
          .rounded(4).text_color(t.dim).hover(s => s.bg(t.raised).text_color(t.foreground)).tooltip("Close tab").accessibility_label("Close tab")
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = new Set(["files", "search", "changes"]);
    this.syncPanel(space, panel, body, enabled);
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_scroll_wheel(e => this.wheel(e))
      .child(v_flex().relative().flex_initial().min_w(0).h_full().pt(8)
        .child(this.drag.observe(h_flex().id("tab-scroll").flex_1().min_w(0).min_h(0).items_center().gap(TAB_GAP).overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0 && !this.drag.press) { this.scroll.scroll_to_item(active); cx.notify(); } })
          .children(shown.map(item)), id => {
            const current = spaces().find(space => space.active);
            if (current?.id === space?.id && current?.tabs.some(tab => tab.id === id)) run("tab.select", { id });
          }, (id, index, ids) => {
            const current = spaces().find(space => space.active);
            if (current?.id !== space?.id || current?.tabs.length !== ids.length ||
                !current.tabs.every((tab, i) => tab.id === ids[i])) return;
            run("tab.move", { id, index: index + 1 });
          }))
        .child(shown.length > 0
          ? Scrollbar.horizontal("tab-scroll").viewport_from_layout().mt(2).h(6).flex_none()
          : div().h(8).flex_none())
        .when(this.drag.marker != null, el => el.child(this.drag.indicator(t.accent))))
      .child(button("tab-new", "+", () => openOverlay({ mod: "tabs-activity", kind: "popup", width: 250, height: 512, props: { mode: "session-new-menu" } })))
      .child(div().flex_1().min_w(0))
      .when(w?.buttons, el => el.child(div().ml(5).mr(5).w(1).h(18).flex_none().bg(t.accent).opacity(0.4))
        .child(button("minimize", w.platform === "windows" ? svg("mods/tabs-activity/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs-activity/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/tabs-activity/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
