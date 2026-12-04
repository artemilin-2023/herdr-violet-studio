import { div, image } from "gpui-kit";
import { Editor, EditorState, h_flex, Scrollbar, ScrollHandle, v_flex } from "gpui-base";
import { checking, layout, run, setShared, settings, shared, spaces, theme } from "herdr";
import { materialIcon } from "./material-icon.js";
import { encodingLabel, encodingRule, fileExtension, readPreview } from "./file-encoding.js";
import { openStudioSettings } from "./studio-settings.js";
import { RepositoryTabs } from "./repository-tabs.js";
import { TabDrag } from "./tab-drag.js";

const MAIN = "main-content";
const TERMINAL = "main";
const PREVIEW = "file-preview";
const TAB_WIDTH = 156;
const TAB_GAP = 4;
let jumpSequence = 0;
const LANG = { prc: "sql", ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function workspace() {
  const space = spaces().find(space => space.active);
  const key = space ? "files-material.workspace." + space.id : null;
  const session = space?.tabs.find(tab => tab.active)?.id;
  const state = key ? shared(key) : null;
  return {
    key,
    session,
    files: state?.files ?? [],
    active: session === state?.session ? state?.active ?? null : null,
    target: session === state?.session ? state?.target ?? null : null,
  };
}

function selectFile(work, files, active, target = null) {
  if (!work.key) return;
  setShared(work.key, { files, active, session: work.session, target });
  run("layout.select", { stack: MAIN, child: active ? PREVIEW : TERMINAL });
}

export function openFile(root, relative, on, position = null) {
  const work = workspace();
  if (!root || !work.key) return;
  const path = root.replace(/[\\/]$/, "") + "/" + relative;
  const name = relative.split("/").pop();
  const id = JSON.stringify([on, path]);
  const files = work.files.some(file => file.id === id) ? work.files : [...work.files, { id, path, name, on }];
  selectFile(work, files, id, position && { ...position, revision: Date.now() + ":" + ++jumpSequence });
}

function closeFile(work, id) {
  const index = work.files.findIndex(file => file.id === id);
  if (index < 0) return;
  const files = work.files.filter(file => file.id !== id);
  if (work.active === id && findNode(layout(), MAIN)?.active === PREVIEW) {
    selectFile(work, files, files[index]?.id ?? files[index - 1]?.id ?? null);
    return;
  }
  setShared(work.key, { files, active: work.active === id ? null : work.active, session: work.session, target: work.active === id ? null : work.target });
}

export class FileTabs {
  constructor() {
    this.scroll = ScrollHandle.new();
    this.drag = new TabDrag(this.scroll, TAB_GAP, TAB_WIDTH);
    this.repositories = new RepositoryTabs();
  }

  close() {
    this.scroll.release();
    this.repositories.close();
  }

  wheel(event, cx, count) {
    const delta = event.delta_lines ?? event.delta;
    if (!delta.y || Math.abs(delta.x) >= Math.abs(delta.y)) return;
    const width = this.scroll.viewport_size().width;
    if (this.scroll.content_size().width <= width) return;
    const x = this.scroll.offset().x;
    const stride = TAB_WIDTH + TAB_GAP;
    const index = delta.y > 0 ? Math.ceil(x / stride) - 1 : Math.floor((x + width) / stride);
    this.scroll.scroll_to_item(Math.max(0, Math.min(count - 1, index)));
    cx.stop_propagation();
    cx.notify();
  }

  render() {
    const root = layout();
    if (!findNode(root, "panel")?.hidden && findNode(root, "panel-body")?.active === "changes") {
      this.drag.reset();
      return this.repositories.render();
    }
    this.repositories.drag.reset();
    const work = workspace();
    this.drag.sync(JSON.stringify([work.key, work.session]), work.files.map(file => file.id));
    const t = theme(), light = settings().dark === false;
    const main = findNode(root, MAIN);
    const preview = main?.active === PREVIEW;
    const terminal = !main || main.active === TERMINAL;
    const active = preview ? work.files.findIndex(file => file.id === work.active) : -1;
    if (preview && active < 0 && !checking()) run("layout.select", { stack: MAIN, child: TERMINAL });
    const selected = active < 0 ? null : work.files[active].id;
    const spaceChanged = this.space !== work.key;
    if (this.selected !== selected || spaceChanged) {
      this.selected = selected;
      this.space = work.key;
      if (active >= 0 || spaceChanged) this.scroll.scroll_to_item(Math.max(0, active));
    }

    return h_flex().size_full().min_w(0).px(10).gap(7).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().id("file-tabs-terminal").h(26).px(8).flex_none().flex().items_center().rounded(6)
        .bg(terminal ? t.selected : t.chrome).text_size(12).text_color(terminal ? t.foreground : t.muted)
        .cursor_pointer().hover(s => s.bg(t.hover)).on_click(() => { const current = workspace(); selectFile(current, current.files, null); }).child("Terminal"))
      .when(work.files.length > 0, el => el.child(div().w(1).h(14).flex_none().bg(t.accent).opacity(0.22)))
      .child(v_flex().relative().flex_1().min_w(0).h_full().pt(8)
        .child(this.drag.observe(h_flex().id("open-file-tabs").flex_1().min_w(0).min_h(0).items_center().gap(TAB_GAP)
        .overflow_x_scroll().track_scroll(this.scroll)
        .on_scroll_wheel((event, cx) => this.wheel(event, cx, work.files.length))
        .on_size_change((_size, cx) => { if (active >= 0 && !this.drag.press) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children(work.files.map((file, i) => {
          const isActive = file.id === selected;
          return this.drag.tab(h_flex().id("file-tab-" + file.id).relative().w(TAB_WIDTH).h(26).flex_none().items_center().px(7).gap(6).rounded(6)
            .bg(isActive ? t.selected : t.chrome).text_size(12).text_color(isActive ? t.foreground : t.muted)
            .hover(s => s.bg(t.hover)).tooltip(file.path), file.id)
            .on_mouse_down("middle", () => closeFile(workspace(), file.id))
            .when(i > 0, el => el.child(div().absolute().left(-2).top(6).w(1).h(14).bg(t.accent).opacity(0.22)))
            .child(image(materialIcon({ name: file.name, dir: false }, false, light)).size(14).flex_none())
            .child(div().flex_1().min_w(0).truncate().child(file.name))
            .child(div().id("close-file-tab-" + file.id).size(18).flex_none().flex().items_center().justify_center()
              .rounded(4).text_color(t.dim).hover(s => s.bg(t.raised).text_color(t.foreground)).tooltip("Close " + file.name)
              .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
              .on_click((_event, cx) => { cx.stop_propagation(); closeFile(workspace(), file.id); }).child("×"));
        })), id => {
          const current = workspace();
          if (current.key === work.key && current.session === work.session && current.files.some(file => file.id === id)) {
            selectFile(current, current.files, id);
          }
        }, (id, index, ids) => {
          const current = workspace();
          if (current.key !== work.key || current.session !== work.session ||
              current.files.length !== ids.length || !current.files.every((file, i) => file.id === ids[i])) return;
          const files = [...current.files];
          const [file] = files.splice(ids.indexOf(id), 1);
          files.splice(index, 0, file);
          setShared(current.key, { ...shared(current.key), files });
          this.scroll.scroll_to_item(index);
        }))
        .child(work.files.length > 0
          ? Scrollbar.horizontal("open-file-tabs").viewport_from_layout().mt(2).h(6).flex_none()
          : div().h(8).flex_none())
        .when(this.drag.marker != null, el => el.child(this.drag.indicator(t.accent))));
  }
}

export class FilePreview {
  load(file, target, extension, rule, cx) {
    this.code?.release();
    this.code = null;
    this.error = null;
    this.encoding = rule;
    const request = { file, target, rule };
    this.request = request;
    if (!file || checking()) return;
    cx.spawn(async cx => {
      try {
        const { text, encoding } = await readPreview(file, extension, rule);
        if (this.request !== request) return;
        this.encoding = encoding;
        if (text === null) { this.error = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.error = "Binary file · no text preview"; return; }
        const t = theme();
        const content = text.startsWith("\uFEFF") ? text.slice(1) : text;
        const value = !target && content.length > 400000 ? content.slice(0, 400000) + "\n… (file truncated)" : content;
        this.lines = value.split(/\r\n|\n|\r/);
        this.code = EditorState.new({ language: LANG[extension] ?? extension, readonly: true,
          value,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      } catch {
        if (this.request === request) this.error = "Cannot preview this file. Check its encoding or file size.";
      } finally {
        if (this.request === request) cx.notify();
      }
    });
  }

  renderEditor(font) {
    const editor = Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0);
    // The native editor can hide its horizontal bar when all rows fit vertically.
    // Let a dedicated viewport handle that case while the editor still owns the text.
    if (!this.editorHeight || this.lines.length * font.font_size * 1.65 > this.editorHeight) return editor;
    return h_flex().id("preview-horizontal-" + this.request.file.id).flex_1().min_w(0).min_h(0).overflow_x_scrollbar().mode("always")
      .child(div().min_w_full().h_full().flex_none().relative()
        .child(v_flex().items_start().invisible().font_family(font.font_family).text_size(font.font_size).pl(56).pr(14)
          .children(this.lines.map(line => div().whitespace_nowrap().child(line.replaceAll("\t", "  ")))))
        .child(editor.absolute().inset_0().size_full()));
  }

  render(cx) {
    const work = workspace(), t = theme(), font = settings();
    const file = work.files.find(file => file.id === work.active);
    const target = work.target;
    const extension = file ? fileExtension(file.name) : "";
    const rule = encodingRule(extension);
    if (file?.id !== this.request?.file?.id || (file && rule !== this.request?.rule)
      || (target && target.revision !== this.request?.target?.revision)) {
      this.load(file, target, extension, rule, cx);
    }
    if (this.code && this.request.target && this.jumpApplied !== this.request) {
      const request = this.request;
      this.jumpApplied = request;
      cx.spawn(async cx => {
        // Selection also scrolls the native editor, after its first layout.
        await cx.sleep(40);
        if (this.request !== request || !this.code) return;
        const { line, start, end } = request.target;
        const value = this.code.value();
        const breaks = /\r\n|\n|\r/g;
        let base = 0;
        for (let row = 1; row < line; row++) {
          if (!breaks.exec(value)) return;
          base = breaks.lastIndex;
        }
        const next = breaks.exec(value)?.index ?? value.length;
        this.code.focus();
        this.code.set_selected_range({ start: Math.min(base + start, next), end: Math.min(base + end, next) });
        cx.notify();
      });
    }

    return v_flex().id("file-preview").size_full().min_w(0).min_h(0).rounded(10).overflow_hidden()
      .bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .when(Boolean(file), el => el
        .child(h_flex().h(32).flex_none().items_center().gap(8).px(12).border_b(1).border_color(t.border)
          .text_color(t.muted)
          .child(div().flex_1().min_w(0).truncate().tooltip(file.path).child(file.path + (target ? ":" + target.line : "")))
          .child(div().id("preview-encoding").h(24).flex_none().flex().items_center().px(7).rounded(4)
            .tooltip("Configure file encodings").cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click(() => openStudioSettings("encodings", extension))
            .child(encodingLabel(this.encoding))))
        .child(this.code
          ? div().id("preview-editor-space").flex().flex_col().flex_1().min_h(0).min_w(0)
            .on_size_change((size, cx) => { this.editorHeight = size.height / settings().zoom; cx.notify(); })
            .child(this.renderEditor(font))
          : div().p(12).text_color(t.muted).child(this.error || "Loading file…")));
  }
}
