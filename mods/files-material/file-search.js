import { div, image, svg } from "gpui-kit";
import { h_flex, Input, InputState, ScrollHandle, v_flex } from "gpui-base";
import { checking, props, settings, theme } from "herdr";
import { openFile } from "./file-workspace.js";
import { location } from "./workspace-location.js";
import { relativePath, searchRoots, workspaceSearch } from "./workspace-search.js";
import { materialIcon } from "./material-icon.js";

const LIMIT = 300;

function globs(value) {
  // Split commas between patterns, preserving ripgrep's {one,two} alternatives.
  const patterns = [];
  let start = 0, depth = 0, escaped = false, bracket = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (escaped) { escaped = false; continue; }
    if (c === "\\") { escaped = true; continue; }
    if (c === "[") bracket = true;
    if (c === "]") bracket = false;
    if (bracket) continue;
    if (c === "{") depth++;
    if (c === "}") depth = Math.max(0, depth - 1);
    if (c === "," && depth === 0) { patterns.push(value.slice(start, i)); start = i + 1; }
  }
  return [...patterns, value.slice(start)].map(pattern => pattern.trim()).filter(Boolean);
}

function searchArgs(include, exclude, options) {
  return [
    "--no-config", "--hidden", "--no-require-git", "--crlf", "--max-filesize", "1M",
    options.caseSensitive ? "--case-sensitive" : "--ignore-case",
    ...(options.includeIgnored ? ["--no-ignore"] : []),
    ...(options.wholeWord ? ["--word-regexp"] : []),
    ...(options.regex ? [] : ["--fixed-strings"]),
    ...globs(include).flatMap(pattern => ["--glob", pattern]),
    ...globs(exclude).flatMap(pattern => {
      const path = pattern.replace(/^!/, "").replace(/\/$/, "");
      return ["--glob", "!" + path, "--glob", "!" + path + "/**"];
    }),
    "--glob", "!**/.git",
  ];
}

function utf16Offsets(text, matches) {
  let bytes = 0, units = 0;
  function offset(target) {
    while (bytes < target && units < text.length) {
      const point = text.codePointAt(units);
      bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
      units += point < 0x10000 ? 1 : 2;
    }
    return units;
  }
  return matches.map(match => [offset(match.start), offset(match.end)]);
}

function parseResults(stdout, windows, limit) {
  const files = new Map();
  let count = 0, limited = false, complete = false;
  for (const raw of stdout.split("\n")) {
    if (!raw) continue;
    let entry;
    try { entry = JSON.parse(raw); }
    catch { limited = true; break; } // The Herdr exec buffer can cut off the last record.
    if (entry.type === "summary") complete = true;
    if (entry.type !== "match") continue;
    const data = entry.data;
    const path = relativePath(data.path.text ?? "", windows);
    if (!path || typeof data.lines.text !== "string") continue;
    const text = data.lines.text.replace(/\r?\n$/, "");
    const offsets = utf16Offsets(text, data.submatches.slice(0, limit + 1 - count));
    for (const [start, end] of offsets) {
      if (count === limit) { limited = true; break; }
      if (!files.has(path)) files.set(path, []);
      const left = Math.max(0, start - 28), right = Math.min(text.length, Math.max(start + 80, Math.min(end, start + 140)));
      files.get(path).push({
        line: data.line_number, start, end,
        before: (left ? "…" : "") + text.slice(left, start),
        match: text.slice(start, Math.min(end, right)),
        after: text.slice(Math.min(end, right), right) + (right < text.length ? "…" : ""),
      });
      count++;
    }
    if (limited) break;
  }
  return { files: [...files], count, limited: limited || !complete };
}

export class FileSearch {
  constructor() {
    this.query = InputState.new({ placeholder: "Search file contents" });
    this.include = InputState.new({ placeholder: "e.g. **/*.{cs,md}" });
    this.exclude = InputState.new({ placeholder: "e.g. **/bin/**" });
    this.options = { caseSensitive: false, wholeWord: false, regex: false, includeIgnored: false };
    this.collapsed = new Set();
    this.scroll = ScrollHandle.new();
    for (const input of [this.query, this.include, this.exclude]) {
      input.on("change", (_event, cx) => this.search(cx));
      input.on("submit", (_event, cx) => this.search(cx, 0));
    }
    if (!checking()) this.query.focus();
  }

  search(cx, delay = 250) {
    if (checking()) return;
    const scope = location();
    this.scope = JSON.stringify(scope);
    const query = this.query.value();
    const args = searchArgs(this.include.value(), this.exclude.value(), this.options);
    const includeIgnored = this.options.includeIgnored;
    const request = {};
    this.request = request;
    this.results = null;
    this.error = null;
    this.loading = Boolean(query && scope.cwd);
    cx.notify();
    if (!this.loading) return;

    cx.spawn(async cx => {
      if (delay) await cx.sleep(delay);
      // Only one ripgrep runs for this view. Keep just the latest query queued.
      while (this.running && this.request === request) await cx.sleep(80);
      if (this.request !== request) return;
      this.running = true;
      try {
        const { run, windows } = workspaceSearch(scope);
        // Explicit checkout roots bypass the enclosing workspace's entry for the
        // directory. Each checkout still applies its own ignore files.
        const roots = includeIgnored ? ["."] : await searchRoots(run, windows);
        if (this.request !== request) return;
        const listed = await run([...args, "--files-with-matches", "--null", "--", query, ...roots]);
        if (this.request !== request) return;
        const paths = [...new Set(listed.stdout.split("\0").slice(0, -1).map(path => relativePath(path, windows)))];
        let error = listed.code > 1 || listed.code < 0 ? listed.stderr.trim() || "Search failed." : null;
        const files = [];
        let count = 0, limited = Boolean(listed.stdout && !listed.stdout.endsWith("\0"));
        // Find matching files first, then fetch match lines in batches. This
        // keeps common queries from flooding Herdr's output buffer with JSON.
        for (let index = 0; index < paths.length;) {
          if (count === LIMIT) { limited = true; break; }
          const batch = [];
          let length = 0;
          while (index < paths.length && batch.length < 24 && length < 12000) {
            const path = paths[index++];
            batch.push("./" + path);
            length += path.length + 8;
          }
          const remaining = LIMIT - count;
          const detail = await run([...args, "--json", "--max-count", String(remaining + 1), "--", query, ...batch]);
          if (this.request !== request) return;
          if (detail.code > 1 || detail.code < 0) error ??= detail.stderr.trim() || "Search failed.";
          const matches = parseResults(detail.stdout, windows, remaining);
          files.push(...matches.files);
          count += matches.count;
          limited ||= matches.limited;
        }
        if (error && !count) {
          this.error = error;
          return;
        }
        files.sort(([a], [b]) => a.localeCompare(b));
        this.results = { files, count, limited, scope, incomplete: Boolean(error) };
        this.collapsed.clear();
        this.scroll.scroll_to_item(0);
      } catch (error) {
        if (this.request === request) this.error = "Could not run ripgrep: " + String(error);
      } finally {
        this.running = false;
        if (this.request === request) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  openResult(scope, path, position) {
    if (JSON.stringify(scope) === JSON.stringify(location())) openFile(scope.cwd, path, scope.on, position);
  }

  renderGroup(path, rows, scope, t) {
    const slash = path.lastIndexOf("/");
    const name = path.slice(slash + 1);
    const expanded = !this.collapsed.has(path);
    return v_flex().min_w(0).flex_none()
      .child(h_flex().id("search-file-" + path).h(26).min_w(0).px(8).items_center().gap(6)
        .cursor_pointer().hover(s => s.bg(t.hover)).tooltip(path)
        .on_click((_event, cx) => { if (expanded) this.collapsed.add(path); else this.collapsed.delete(path); cx.notify(); })
        .child(svg("mods/workspace-brand-left/chevron-" + (expanded ? "down" : "right") + ".svg").size(12).flex_none().text_color(t.muted))
        .child(image(materialIcon({ name, dir: false }, false, settings().dark === false)).size(14).flex_none())
        .child(div().min_w(0).truncate().child(name))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(slash < 0 ? "" : path.slice(0, slash)))
        .child(div().flex_none().text_color(t.muted).child(String(rows.length))))
      .when(expanded, element => element.children(rows.map(({ line, start, end, before, match, after }) =>
        h_flex().id("search-match-" + JSON.stringify([path, line, start])).h(24).min_w(0).pl(24).pr(8).items_center().gap(7)
          .cursor_pointer().hover(s => s.bg(t.hover)).tooltip(path + ":" + line)
          .on_click(() => this.openResult(scope, path, { line, start, end }))
          .child(div().flex_none().text_color(t.muted).child(String(line)))
          .child(h_flex().min_w(0).overflow_hidden().whitespace_nowrap().font_family(settings().font_family).text_size(12)
            .child(div().flex_none().text_color(t.muted).child(before))
            .child(div().flex_none().bg(t.selected).child(match))
            .child(div().flex_none().text_color(t.muted).child(after))))));
  }

  render(cx) {
    const scope = location(), t = theme();
    const bare = props()?.bare === true;
    const scopeKey = JSON.stringify(scope);
    if (scopeKey !== this.scope && !checking()) {
      this.scope = scopeKey;
      const request = this.request;
      cx.spawn(async cx => {
        if (this.scope === scopeKey && this.request === request) this.search(cx, 0);
      });
    }

    const button = (id, content, title, active, action) => div().id(id).size(25).flex_none().flex().items_center().justify_center()
      .rounded(5).cursor_pointer().bg(active ? t.selected : t.chrome).text_color(active ? t.foreground : t.muted)
      .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(title).accessibility_label(title).on_click(action).child(content);
    const toggle = (option, label, title) => button("search-" + option, label, title, this.options[option], (_event, cx) => {
      this.options[option] = !this.options[option];
      this.search(cx, 0);
    });
    const input = state => div().h(29).w_full().min_w(0).px(8).border_1().border_color(t.border).rounded(5)
      .child(Input.new(state).size_full().text_size(13).text_color(t.foreground));
    const filter = (label, state, option) => v_flex().gap(3).text_color(t.muted)
      .child(h_flex().h(18).items_center().justify_between().child(label).when(Boolean(option), el => el.child(option)))
      .child(input(state));
    const results = this.results;
    const message = this.error || (!scope.cwd ? "No folder to search."
      : !this.query.value() ? "Enter text to search this folder."
      : this.loading ? "Searching…"
      : !results ? "" : results.count === 0 ? (results.limited ? "Output limit reached. Narrow the search." : "No matches.")
      : (results.limited ? "First " : "") + results.count + (results.count === 1 ? " match in " : " matches in ") + results.files.length + (results.files.length === 1 ? " file" : " files")
        + (results.incomplete ? " · some files could not be read" : ""));

    return v_flex().id("file-content-search").size_full().min_w(0).min_h(0).overflow_hidden()
      .text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).border_1().border_color(t.border).bg(t.chrome))
      .on_size_change((size) => {
        const visible = size.width > 0 && size.height > 0;
        if (visible && !this.visible) this.query.focus();
        this.visible = visible;
      })
      .child(h_flex().h(bare ? 32 : 35).px(bare ? 14 : 10).items_center().justify_between().flex_none()
        .child((bare ? div().font_medium().text_size(12.5) : div().font_semibold()).child("Search"))
        .child(button("search-refresh", svg("mods/files-material/search-refresh.svg").size(15), "Refresh search", false, (_event, cx) => this.search(cx, 0))))
      .child(v_flex().flex_none().px(10).pb(8).gap(7)
        .child(h_flex().items_center().min_w(0).gap(2)
          .child(div().flex_1().min_w(0).child(input(this.query)))
          .child(toggle("caseSensitive", "Aa", "Match case"))
          .child(toggle("wholeWord", "ab", "Match whole word"))
          .child(toggle("regex", ".*", "Use regular expression")))
        .child(filter("Files to include", this.include))
        .child(filter("Files to exclude", this.exclude,
          toggle("includeIgnored", svg("mods/workspace-brand-left/settings.svg").size(14), "Include files excluded by ignore rules")))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).tooltip(scope.cwd ?? "").child(scope.cwd ?? "")))
      .when(Boolean(message), element => element.child(div().px(10).py(7).flex_none().border_t(1).border_color(t.border)
        .text_color(this.error ? t.ansi1 : t.muted).child(message)))
      .child(v_flex().id("search-results").flex_1().min_h(0).min_w(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .children((results?.files ?? []).map(([path, rows]) => this.renderGroup(path, rows, results.scope, t))));
  }
}
