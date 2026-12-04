import { div } from "gpui-kit";
import { h_flex, v_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { checking, exec, layout, nextCommand, openOverlay, run, settings, shared, setShared, theme, watchFolder, window } from "herdr";
import { diffArgs, diffHunks, parseDiff, visibleRows } from "./diff.js";
import { editIndex, indexBusy, INDEX_EVENT, sameRepo, stageLines, wholeFile } from "./index.js";

export const MAIN = "main-content";
export const DIFF = "diff-preview";
export const SELECTION = "studio-changes.selection";
export const identity = ({ space, session, on }) => JSON.stringify([space, session, on]);

export function node(root, id) {
  if (root?.id === id) return root;
  for (const child of root?.children ?? []) {
    const found = node(child, id);
    if (found) return found;
  }
  return null;
}

export function activeDiff() {
  return node(layout(), MAIN)?.active === DIFF ? shared(SELECTION) : null;
}

export function closeDiff() {
  const current = activeDiff();
  if (node(layout(), MAIN)?.active !== DIFF) return;
  run("layout.select", { stack: MAIN, child: current?.returnTo === "file-preview" ? "file-preview" : "main" });
  setShared(SELECTION, null);
}

const rowHeight = size => Math.ceil(size * 1.7);
const mono = text => text.replace(/[^\t]*\t/g, part => part.slice(0, -1).padEnd(Math.ceil(part.length / 4) * 4));
const fileKey = file => file && JSON.stringify([file.scope, file.root, file.group, file.path, file.status, file.fresh]);

export default class DiffPreview {
  constructor(location) {
    this.location = location;
    this.split = localStorage.getItem("diff.style") !== "unified";
    this.full = localStorage.getItem("diff.range") === "full";
    this.rows = [];
    this.selected = new Set();
  }

  init(cx) {
    this.scroll = VirtualListScrollHandle.new();
    if (checking()) return;
    cx.timer.every(500, cx => this.refreshIfDue(cx));
    cx.spawn(async cx => {
      for (;;) {
        if (await nextCommand() !== "discard-hunk") continue;
        const action = this.pendingDiscard;
        this.pendingDiscard = null;
        if (action) this.applyHunk(action, cx, true);
      }
    });
  }

  close() {
    this.stopWatching();
    this.request = null;
    this.scroll.release();
  }

  stopWatching() {
    const watch = this.watch;
    this.watch = null;
    watch?.pending?.cancel();
  }

  watchRepo(file, cx) {
    if (file.on || this.watch?.root === file.root) return;
    this.stopWatching();
    const watch = { root: file.root };
    this.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.watch === watch) {
          watch.pending = watchFolder(watch.root);
          if ((await watch.pending).length && this.watch === watch) this.dirty = true;
        }
      } catch {
        if (this.watch === watch) this.watch = null;
      }
    });
  }

  refreshIfDue(cx) {
    const file = activeDiff();
    if (!file || file.scope !== identity(this.location())) {
      this.stopWatching();
      return;
    }
    if (window()?.active === false || window()?.visible === false || this.loading || indexBusy(file)) return;
    if (this.dirty || Date.now() >= this.refreshAt) this.load(file, cx);
  }

  load(file, cx) {
    const request = { key: fileKey(file) };
    this.request = request;
    this.loading = true;
    this.dirty = false;
    this.refreshAt = Date.now() + 10000;
    const started = Date.now();
    const current = () => this.request === request && fileKey(activeDiff()) === request.key && file.scope === identity(this.location());
    this.watchRepo(file, cx);
    cx.spawn(async cx => {
      try {
        const result = file.status === "U" ? null : await exec("git", diffArgs(file), { cwd: file.root, on: file.on });
        if (!current()) return;
        if (result && result.code !== 0 && !(file.fresh && result.code === 1)) throw new Error(result.stderr);
        const snapshot = result?.stdout ?? null;
        if (snapshot === this.snapshot && this.model && !this.failed) return;
        const anchor = this.anchor();
        this.model = result ? parseDiff(snapshot) : { message: "Resolve the merge conflict to preview this file." };
        this.failed = false;
        this.snapshot = snapshot;
        this.clearSelection();
        this.rebuild(anchor);
      } catch {
        if (!current()) return;
        this.model = { message: "Cannot preview this file. Git could not read the changes." };
        this.failed = true;
        this.rows = [];
      } finally {
        if (this.request === request) {
          this.loading = false;
          const duration = Date.now() - started;
          if (duration >= 500) {
            this.refreshAt = Date.now() + Math.min(60000, Math.max(10000, 5 * duration));
            this.dirty = false;
          }
          if (current()) cx.notify();
        }
      }
    });
  }

  anchor() {
    const index = Math.floor(this.scroll.offset().y / rowHeight(settings().font_size));
    const row = this.rows[index];
    if (row?.omitted) return this.rows[index + 1]?.source ?? this.rows[index - 1]?.source;
    return row?.before ? row.source : row?.pairedSource ?? row?.source;
  }

  rebuild(anchor) {
    this.rows = this.model?.rows ? visibleRows(this.model.rows, this.split, this.full) : [];
    this.hoveredHunk = null;
    const hunks = this.model?.special ? [] : diffHunks(this.model?.rows ?? []);
    let hunkIndex = 0;
    for (let i = 0; i < this.rows.length && hunkIndex < hunks.length; i++) {
      const row = this.rows[i];
      while (hunkIndex < hunks.length && row.source >= hunks[hunkIndex].end) hunkIndex++;
      const hunk = hunks[hunkIndex];
      if (hunk && !row.omitted && row.source >= hunk.start) {
        hunk.first ??= i;
        hunk.last = i;
        row.hunk = hunk;
      }
    }
    this.columns = 0;
    for (const row of this.rows) {
      for (const item of [row.before, row.after]) {
        if (!item) continue;
        item.display ??= mono(item.text) + (item.noNewline ? "  ⏎̸" : "");
        // Count East Asian wide characters and emoji conservatively for the horizontal viewport.
        const extra = item.display.match(/[\p{Ideographic}\p{Emoji_Presentation}\u1100-\u115f\u3000-\u30ff\uff01-\uff60]/gu)?.length ?? 0;
        this.columns = Math.max(this.columns, item.display.length + extra);
      }
    }
    if (!this.rows.length) return;
    const overlap = anchor === undefined ? -1 : this.rows.findIndex(row => row.source === anchor || row.pairedSource === anchor
      || (row.omitted && row.source < anchor && anchor < row.source + row.omitted));
    const next = overlap >= 0 || anchor === undefined ? -1 : this.rows.findIndex(row => row.source > anchor);
    this.scroll.scroll_to_item(overlap >= 0 ? overlap : next >= 0 ? (this.rows[next - 1]?.omitted ? next - 1 : next) : 0);
  }

  setMode(key, value, cx) {
    const anchor = this.anchor();
    if (key === "style") this.split = value === "split";
    else this.full = value === "full";
    localStorage.setItem("diff." + key, value);
    this.rebuild(anchor);
    cx.notify();
  }

  clearSelection() {
    this.selected.clear();
    this.selectionAnchor = undefined;
  }

  // The list owns all row handlers. The enclosing viewport supplies the
  // column and modifier keys from the press that began the click.
  selectLine(index, press, cx) {
    if (!this.model?.rows || this.model.special) return;
    const row = this.rows[index];
    if (!row || row.omitted || row.kind === " ") return;
    const right = press?.right ?? !row.before;
    const source = this.split && right ? row.pairedSource
      : this.split && !row.before ? undefined : row.source;
    if (source === undefined) return;
    const modifiers = press?.modifiers;
    if (modifiers?.shift && this.selectionAnchor !== undefined) {
      if (!modifiers.control && !modifiers.platform) this.selected.clear();
      const start = Math.min(source, this.selectionAnchor), end = Math.max(source, this.selectionAnchor);
      const kind = this.model.rows[source].kind;
      for (let i = start; i <= end; i++) {
        const item = this.model.rows[i];
        if (item.kind !== " " && (!this.split || item.kind === kind)) this.selected.add(i);
      }
    } else {
      if (!modifiers?.control && !modifiers?.platform) {
        const deselect = this.selected.size === 1 && this.selected.has(source);
        this.selected.clear();
        if (!deselect) this.selected.add(source);
      } else if (this.selected.has(source)) this.selected.delete(source);
      else this.selected.add(source);
      this.selectionAnchor = source;
    }
    cx.notify();
  }

  stage(file, lines, cx) {
    if (fileKey(activeDiff()) !== fileKey(file) || indexBusy(file) || (lines && (!this.selected.size || this.loading))) return;
    const snapshot = this.snapshot, model = this.model, selected = new Set(this.selected);
    const stillSelected = () => fileKey(activeDiff()) === fileKey(file) && snapshot === this.snapshot;
    editIndex(file, cx, lines
      ? () => stageLines(file, model, snapshot, selected, stillSelected)
      : () => wholeFile(file), () => this.clearSelection());
  }

  hoverHunk(hunk, cx) {
    if ((hunk ?? null) === this.hoveredHunk) return;
    this.hoveredHunk = hunk ?? null;
    cx.notify();
  }

  applyHunk({ file, model, snapshot, hunk }, cx, discard = false) {
    const current = () => fileKey(activeDiff()) === fileKey(file) && this.snapshot === snapshot;
    if (!current() || indexBusy(file)) return;
    editIndex(file, cx, () => stageLines(file, model, snapshot, hunk.lines, current, discard),
      () => { this.clearSelection(); this.hoveredHunk = null; }, discard ? "Could not discard" : undefined);
  }

  hunkActions(file, t, height, top) {
    const hunk = this.hoveredHunk;
    const action = { file, model: this.model, snapshot: this.snapshot, hunk };
    const staged = file.group === "staged";
    const busy = indexBusy(file) || this.loading;
    const first = Math.max(0, hunk.first * height - this.scroll.offset().y);
    return h_flex().absolute().top(top + first).right(12).gap(3).p(3).rounded(6)
      .border_1().border_color(t.accent).bg(t.popover)
      .child(this.indexButton("diff-hunk-stage", staged ? "Unstage" : "Stage",
        staged ? "Unstage this block" : "Stage this block", !busy, cx => this.applyHunk(action, cx), t))
      .when(!staged, el => el.child(this.indexButton("diff-hunk-discard", "Discard…", "Discard this block from the working file",
        !busy, () => {
          this.pendingDiscard = action;
          openOverlay({ mod: "confirm", kind: "dialog", width: 420, height: 165, props: {
            title: "Discard this block?",
            detail: file.path + "\nThe selected block will be removed from the working file.",
            command: { name: "studio-changes.discard-hunk" },
          } });
        }, t)));
  }

  indexButton(id, label, caption, enabled, action, t) {
    return div().id(id).h(23).px(7).flex_none().flex().items_center().rounded(4)
      .bg(t.raised).text_color(enabled ? t.foreground : t.dim).accessibility_label(label).tooltip(caption)
      .when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.selected)).on_click((_event, cx) => action(cx)))
      .child(label);
  }

  controls(key, options, t) {
    return h_flex().flex_none().gap(2).p(2).rounded(6).bg(t.chrome)
      .children(options.map(([value, label, active]) => div().id("diff-" + value).h(23).px(7).flex().items_center().rounded(4)
        .bg(active ? t.selected : t.chrome).text_color(active ? t.foreground : t.muted).cursor_pointer()
        .hover(s => s.bg(t.hover)).accessibility_label(label).on_click((_e, cx) => this.setMode(key, value, cx)).child(label)));
  }

  number(value, width, t) {
    return div().w(width).flex_none().pr(7).text_right().text_color(t.dim).child(value === undefined ? "" : String(value));
  }

  codeCell(item, mark, selected, height, gutter, t) {
    return h_flex().flex_1().min_w(0).h(height).items_center()
      .when(Boolean(mark), el => el.bg((mark === "+" ? t.ansi2 : t.ansi1) + "20"))
      .when(!item, el => el.bg(t.chrome))
      .when(Boolean(mark) && !this.model.special, el => el.cursor_pointer())
      .when(selected, el => el.bg(t.selected))
      .child(this.number(item?.number, gutter, t))
      .child(div().w(14).flex_none().text_color(mark === "+" ? t.ansi2 : t.ansi1).child(mark || ""))
      .child(div().whitespace_nowrap().child(item?.display || " "));
  }

  row(row, i, height, gutter, t) {
    const body = this.rowContent(row, height, gutter, t);
    const hunk = row.hunk;
    if (!hunk || hunk !== this.hoveredHunk) return body;
    return div().relative().w_full().h(height).flex_none().child(body)
      .child(div().absolute().inset_0().bg(t.accent).opacity(0.12))
      .child(div().absolute().left(0).top(0).bottom(0).w(2).bg(t.accent))
      .when(i === hunk.first || i === hunk.last, el => el.child(div().absolute().left(0).right(0)
        .when(i === hunk.first, line => line.top(0)).when(i !== hunk.first, line => line.bottom(0)).h(1).bg(t.accent)));
  }

  rowContent(row, height, gutter, t) {
    if (row.omitted) return div().w_full().h(height).flex_none().flex().items_center().px(12)
      .bg(t.raised).text_color(t.muted).child(`⋯ ${row.omitted} unchanged ${row.omitted === 1 ? "line" : "lines"}`);
    if (this.split) {
      return h_flex().w_full().h(height).flex_none()
        .child(this.codeCell(row.before, row.kind === "change" && row.before ? "-" : "", row.kind === "change" && row.before && this.selected.has(row.source), height, gutter, t))
        .child(div().w(1).h_full().flex_none().bg(t.border))
        .child(this.codeCell(row.after, row.kind === "change" && row.after ? "+" : "", this.selected.has(row.pairedSource), height, gutter, t));
    }
    const changed = row.kind === "+" || row.kind === "-";
    const color = row.kind === "+" ? t.ansi2 : t.ansi1;
    return h_flex().w_full().h(height).flex_none().items_center()
      .when(changed, el => el.bg(color + "20"))
      .when(changed && !this.model.special, el => el.cursor_pointer())
      .when(changed && this.selected.has(row.source), el => el.bg(t.selected))
      .child(this.number(row.before?.number, gutter, t)).child(this.number(row.after?.number, gutter, t))
      .child(div().w(14).flex_none().text_color(color).child(changed ? row.kind : ""))
      .child(div().whitespace_nowrap().child((row.after ?? row.before).display || " "));
  }

  renderRows(t, font, file) {
    const compare = file.group === "staged" ? ["HEAD", "Index"] : ["Index", "Working tree"];
    const group = file.fresh ? ["New file", "Working tree"] : compare;
    const height = rowHeight(font.font_size);
    const char = font.font_size * 0.66, gutter = Math.ceil((this.model.digits + 2) * char);
    const width = Math.ceil(this.split ? 2 * (this.columns * char + gutter + 28) : this.columns * char + 2 * gutter + 28);
    return div().flex_1().min_h(0).relative()
      .id("studio-diff-hunks").on_hover((hovered, cx) => { if (!hovered) this.hoverHunk(null, cx); })
      .on_scroll_wheel((_event, cx) => this.hoverHunk(null, cx))
      .child(div().id("studio-diff-horizontal").size_full().overflow_x_scroll()
        .child(v_flex().w_full().min_w(width).h_full()
          .when(this.split, el => el.child(h_flex().h(25).flex_none().items_center().border_b(1).border_color(t.border).text_color(t.muted)
            .child(div().flex_1().px(12).child(group[0]))
            .child(div().w(1).h_full().flex_none().bg(t.border))
            .child(div().flex_1().px(12).child(group[1]))))
          .child(div().id("studio-diff-selection").relative().flex_1().min_h(0).font_family(font.font_family ?? "JetBrains Mono").text_size(font.font_size)
            .on_mouse_move((event, cx) => {
              const y = event.local_position?.y;
              if (y === undefined) return;
              const index = Math.floor((y / font.zoom + this.scroll.offset().y) / height);
              this.hoverHunk(this.rows[index]?.hunk, cx);
            })
            .on_mouse_down("left", event => {
              const x = event.local_position?.x, width = event.bounds?.width;
              this.press = { right: width && x !== undefined ? x > width / 2 : undefined, modifiers: event.modifiers };
            })
            .child(v_virtual_list("studio-diff-rows", this.rows.length, height, i => String(i),
              range => this.rows.slice(range.start, range.end).map((row, i) => this.row(row, range.start + i, height, gutter, t)))
              .size_full().track_scroll(this.scroll).on_item_click((key, cx) => this.selectLine(Number(key), this.press, cx))))))
      .child(Scrollbar.vertical("studio-diff-rows").viewport_from_layout().absolute().top(this.split ? 25 : 0).bottom(0).left(0).right(0))
      .child(Scrollbar.horizontal("studio-diff-horizontal").viewport_from_layout().absolute().bottom(0).left(0).right(0).h(8))
      .when(Boolean(this.hoveredHunk), el => el.child(this.hunkActions(file, t, height, this.split ? 25 : 0)));
  }

  render(cx) {
    const file = activeDiff(), key = fileKey(file), t = theme();
    if (!checking() && (!file || file.scope !== identity(this.location()))) {
      this.stopWatching();
      this.request = null;
      if (node(layout(), MAIN)?.active === DIFF) closeDiff();
      return div();
    }
    if (!checking() && key !== this.request?.key) {
      this.stopWatching();
      this.model = this.snapshot = null;
      this.rows = [];
      this.hoveredHunk = null;
      this.pendingDiscard = null;
      this.clearSelection();
      this.scroll.scroll_to_item(0);
      this.load(file, cx);
    }
    if (!file) return div();
    const edit = shared(INDEX_EVENT);
    if (edit?.token !== this.indexEvent && sameRepo(file, edit)) {
      this.indexEvent = edit.token;
      this.dirty = true;
    }
    const label = file.group === "staged" ? "Staged" : "Unstaged";
    const verb = file.group === "staged" ? "Unstage" : "Stage";
    const busy = indexBusy(file);
    return v_flex().id("studio-diff").size_full().min_h(0).min_w(0).rounded(10).overflow_hidden()
      .border_1().border_color(t.border).bg(t.background).text_color(t.foreground).text_size(12)
      .child(h_flex().h(32).px(10).gap(8).items_center().flex_none()
        .child(div().text_color(t.muted).flex_none().child(label))
        .child(div().flex_1().min_w(0).truncate().tooltip(file.path).child(file.path))
        .when(this.selected.size > 0, el => el.child(this.indexButton("diff-index-lines",
          `${verb} ${this.selected.size} ${this.selected.size === 1 ? "line" : "lines"}`, verb + " only the highlighted lines",
          !busy && !this.loading, cx => this.stage(file, true, cx), t)))
        .child(this.indexButton("diff-index-file", verb + " file", verb + " all changes in this file", !busy, cx => this.stage(file, false, cx), t))
        .child(div().id("close-diff").size(22).flex_none().flex().items_center().justify_center().rounded(4)
          .text_color(t.dim).cursor_pointer().hover(s => s.bg(t.raised).text_color(t.foreground))
          .tooltip("Close diff").accessibility_label("Close diff").on_click(() => closeDiff()).child("×")))
      .child(h_flex().h(35).px(10).gap(8).items_center().flex_none().border_b(1).border_color(t.border)
        .child(this.controls("style", [["split", "Split", this.split], ["unified", "Unified", !this.split]], t))
        .child(this.controls("range", [["changes", "Changes only", !this.full], ["full", "Full file", this.full]], t))
        .when(Boolean(this.rows.length && !this.model.special && !this.selected.size), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim)
          .child("Click changed lines to select"))))
      .child(this.rows.length ? this.renderRows(t, settings(), file) : div().p(12).text_color(t.muted)
        .child(this.model?.message || (this.model?.empty ? "No text changes in this version." : "Loading diff…")));
  }
}
