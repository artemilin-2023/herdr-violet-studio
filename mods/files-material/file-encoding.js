import { div } from "gpui-kit";
import { h_flex, Input, InputState, v_flex } from "gpui-base";
import { exec, readTextFile, setShared, shared, theme } from "herdr";

const KEY = "files-material.encodings";
const ENCODINGS = {
  "utf-8": "UTF-8",
  "windows-1251": "Windows-1251",
  "windows-1252": "Windows-1252",
  "koi8-r": "KOI8-R",
  "utf-16le": "UTF-16 LE",
  "utf-16be": "UTF-16 BE",
};
const MAX_TEXT_LENGTH = 1024 * 1024;

export function fileExtension(name) {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function encodingRule(extension) {
  const encoding = (shared(KEY) ?? {})[extension];
  return Object.hasOwn(ENCODINGS, encoding) ? encoding : null;
}

export function encodingLabel(encoding) {
  return ENCODINGS[encoding ?? "utf-8"];
}

async function readEncoded(file, encoding) {
  const result = await exec("rg", ["--no-config", "--json", "--text", "--multiline", "--maxdepth", "0",
    "--encoding", encoding, "--regexp", "(?s)\\A.+", "--", file.path], { on: file.on, timeout: 8000 });
  if (result.code === 1) return "";
  if (result.code !== 0) throw new Error("Cannot read file");
  for (const line of result.stdout.split("\n")) {
    if (!line) continue;
    const event = JSON.parse(line);
    if (event.type !== "match") continue;
    const text = event.data.submatches[0].match.text;
    if (typeof text !== "string" || text.length > MAX_TEXT_LENGTH) throw new Error("Invalid or oversized text");
    return text;
  }
  throw new Error("No decoded text");
}

export async function readPreview(file, extension, rule) {
  if (rule && rule !== "utf-8") return { text: await readEncoded(file, rule), encoding: rule };
  try {
    const text = await readTextFile(file.path, { on: file.on });
    if (rule || extension !== "prc" || !text?.includes("\uFFFD")) return { text, encoding: "utf-8" };
  } catch (error) {
    if (rule || extension !== "prc") throw error;
  }
  return { text: await readEncoded(file, "windows-1251"), encoding: "windows-1251" };
}

export class EncodingSettings {
  constructor(extension) {
    this.extension = InputState.new({ value: extension ? "." + extension : "", placeholder: ".prc" });
    this.encoding = encodingRule(extension);
    this.extension.on("change", (_event, cx) => {
      this.error = null;
      this.message = null;
      cx.notify();
    });
  }

  selectRule(extension, encoding, cx) {
    this.extension.set_value("." + extension);
    this.encoding = encoding;
    this.error = null;
    this.message = null;
    cx.notify();
  }

  save(cx) {
    const extension = this.extension.value().trim().replace(/^\./, "").toLowerCase();
    if (!/^[a-z0-9_+-]+$/.test(extension)) {
      this.error = "Enter one extension, for example .prc.";
      cx.notify();
      return;
    }
    const rules = { ...shared(KEY), [extension]: this.encoding };
    if (!this.encoding) delete rules[extension];
    setShared(KEY, rules);
    this.error = null;
    this.message = this.encoding ? "Saved ." + extension : "Restored default for ." + extension;
    cx.notify();
  }

  render() {
    const t = theme();
    const button = (id, label, selected, click) => div().id(id).px(9).h(28).flex_none().flex().items_center()
      .rounded(5).bg(selected ? t.selected : t.chrome).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click(click).child(label);
    const rules = Object.entries(shared(KEY) ?? {}).sort(([a], [b]) => a.localeCompare(b));
    const selected = this.extension.value().trim().replace(/^\./, "").toLowerCase();
    const list = v_flex().flex_1().min_h(0).gap(4)
      .child(div().text_color(t.muted).child(rules.length ? "Saved rules" : "No saved rules"))
      .child(v_flex().id("encoding-rules").flex_1().min_h(0).overflow_y_scrollbar()
        .children(rules.map(([extension, encoding]) => button("rule-" + extension,
          h_flex().w_full().items_center().justify_between().gap(8)
            .child(div().min_w(0).truncate().child("." + extension))
            .child(div().flex_none().text_color(t.muted).child(encodingLabel(encoding))),
          extension === selected, (_event, cx) => this.selectRule(extension, encoding, cx)))));
    return v_flex().id("file-encoding-settings").size_full().min_h(0).bg(t.chrome).text_color(t.foreground).text_size(13).p(16).gap(11)
      .child(div().text_color(t.muted).child("UTF-8 is the default. Set a different encoding for an extension here."))
      .child(list)
      .child(v_flex().gap(4).child("File extension")
        .child(div().h(30).px(8).border_1().border_color(t.border).rounded(5)
          .child(Input.new(this.extension).size_full().text_size(13))))
      .child(v_flex().gap(4).child("Encoding")
        .child(h_flex().gap(4).flex_wrap().children([[null, "Default"], ...Object.entries(ENCODINGS)].map(([value, label]) =>
          button("encoding-" + value, label, value === this.encoding, (_event, cx) => {
            this.encoding = value;
            this.error = null;
            this.message = null;
            cx.notify();
          })))))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().text_color(this.error ? t.ansi1 : t.muted).child(this.error ?? this.message ?? ""))
        .child(button("encoding-save", "Save", true, (_event, cx) => this.save(cx))));
  }
}
