import { div } from "gpui-kit";
import { h_flex, Textarea, TextareaState, v_flex } from "gpui-base";
import { setShared, shared, theme } from "herdr";

const KEY = "files-material.nameSearch.excludedDirectories";
const DEFAULTS = [".bin", "bin", "obj", "node_modules", ".vs", ".cache", ".next", ".nuxt", ".turbo",
  ".venv", "__pycache__", "dist", "build", "coverage"];

export function excludedDirectories() {
  return shared(KEY) ?? DEFAULTS;
}

export class FileSearchSettings {
  constructor() {
    this.input = TextareaState.new({ value: excludedDirectories().join("\n"), rows: 10 });
    this.input.on("change", (_event, cx) => {
      this.error = null;
      this.message = null;
      cx.notify();
    });
  }

  save(cx) {
    const rules = this.input.value().split(/\r?\n/).map(line =>
      line.trim().replaceAll("\\", "/").replace(/^(?:\.\/)+|\/+$/g, "").toLowerCase()).filter(Boolean);
    if (rules.some(rule => /^[a-z]:|^\//.test(rule) || rule.split("/").some(part => part === ".." || part === "." || !part))) {
      this.error = "Use folder names or paths relative to the workspace folder.";
      this.message = null;
      cx.notify();
      return;
    }
    setShared(KEY, [...new Set(rules)]);
    this.error = null;
    this.message = "Saved exclusions";
    cx.notify();
  }

  render() {
    const t = theme();
    const button = (id, text, primary, click) => div().id(id).h(28).px(9).flex_none().flex().items_center()
      .rounded(5).bg(primary ? t.selected : t.chrome).cursor_pointer().hover(s => s.bg(t.hover)).on_click(click).child(text);
    return v_flex().size_full().min_h(0).bg(t.chrome).text_color(t.foreground).text_size(13).p(16).gap(10)
      .child(div().text_color(t.muted).child("Enter one folder name or relative path per line. A name such as node_modules excludes that folder at any depth."))
      .child(div().flex_1().min_h(0).px(8).py(5).border_1().border_color(t.border).rounded(5)
        .child(Textarea.new(this.input).size_full().text_size(13).text_color(t.foreground)))
      .child(h_flex().items_center().gap(6)
        .child(button("reset-file-exclusions", "Restore defaults", false, (_event, cx) => {
          this.input.set_value(DEFAULTS.join("\n"));
          this.error = null;
          this.message = null;
          cx.notify();
        }))
        .child(div().flex_1().text_color(this.error ? t.ansi1 : t.muted).child(this.error ?? this.message ?? ""))
        .child(button("save-file-exclusions", "Save", true, (_event, cx) => this.save(cx))));
  }
}
