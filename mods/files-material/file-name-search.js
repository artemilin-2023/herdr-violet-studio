import { div, svg } from "gpui-kit";
import { h_flex, Input, InputState, v_flex } from "gpui-base";
import { checking } from "herdr";
import { excludedDirectories } from "./file-search-settings.js";
import { listFileTree } from "./file-tree-scan.js";
import { openFile } from "./file-workspace.js";
import { location } from "./workspace-location.js";
import { openStudioSettings } from "./studio-settings.js";

const LIMIT = 1000;
const CACHE_MS = 5000;

function matchingTree(entries, query) {
  const nodes = new Map();
  const roots = [];
  let count = 0, firstFile = null;

  function add(path, dir) {
    if (nodes.has(path)) return nodes.get(path);
    const slash = path.lastIndexOf("/");
    const name = path.slice(slash + 1);
    const node = { path, name, dir, children: [] };
    nodes.set(path, node);
    (slash < 0 ? roots : add(path.slice(0, slash), true).children).push(node);
    return node;
  }

  for (const { path, dir } of entries) {
    if (!path.slice(path.lastIndexOf("/") + 1).toLowerCase().includes(query)) continue;
    if (++count > LIMIT) continue;
    add(path, dir);
  }
  function order(rows) {
    rows.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    for (const node of rows) {
      if (node.dir) order(node.children);
      else firstFile ??= node.path;
    }
  }
  order(roots);
  return { roots, count, firstFile };
}

function highlight(name, query, t) {
  const lower = name.toLowerCase();
  if (!lower.includes(query)) return div().flex_1().min_w(0).truncate().child(name);
  const label = h_flex().flex_1().min_w(0).overflow_hidden().whitespace_nowrap();
  let start = 0, index;
  while ((index = lower.indexOf(query, start)) !== -1) {
    if (index > start) label.child(div().min_w(0).truncate().child(name.slice(start, index)));
    start = index + query.length;
    label.child(div().flex_none().bg(t.selected).text_color(t.foreground).child(name.slice(index, start)));
  }
  if (start < name.length) label.child(div().min_w(0).truncate().child(name.slice(start)));
  return label;
}

export class FileNameSearch {
  constructor() {
    this.input = InputState.new({ placeholder: "Search files and folders" });
    this.collapsed = new Set();
    this.input.on("change", (_event, cx) => this.search(cx));
    this.input.on("submit", (_event, cx) => {
      const result = this.results;
      if (result?.firstFile && result.query === this.query()) this.open(result.scope, result.firstFile);
      else if (this.query() && !this.loading) this.search(cx, 0);
    });
  }

  query() {
    return this.input.value().trim().toLowerCase();
  }

  sync(cx) {
    const key = JSON.stringify([location(), excludedDirectories()]);
    if (key !== this.key) this.search(cx, 0, false);
  }

  async list(scope, exclusions, key) {
    if (this.cache?.key === key && Date.now() < this.cache.until) return this.cache;
    const scan = await listFileTree(scope, exclusions);
    this.cache = { ...scan, key, until: Date.now() + CACHE_MS };
    return this.cache;
  }

  search(cx, delay = 180, redraw = true) {
    if (checking()) return;
    const query = this.query(), scope = location(), exclusions = excludedDirectories();
    const key = JSON.stringify([scope, exclusions]), request = {};
    this.request = request;
    this.key = key;
    this.results = null;
    this.error = null;
    this.collapsed.clear();
    this.loading = Boolean(query && scope.cwd);
    if (redraw) cx.notify();
    if (!this.loading) return;

    cx.spawn(async cx => {
      if (delay) await cx.sleep(delay);
      while (this.running && this.request === request) await cx.sleep(50);
      if (this.request !== request || this.key !== key) return;
      this.running = true;
      try {
        const { entries, incomplete } = await this.list(scope, exclusions, key);
        if (this.request !== request || this.key !== key) return;
        this.results = { scope, query, incomplete, ...matchingTree(entries, query) };
      } catch {
        if (this.request === request) this.error = "Could not search files and folders.";
      } finally {
        this.running = false;
        if (this.request === request) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  open(scope, path) {
    if (JSON.stringify(scope) === JSON.stringify(location())) openFile(scope.cwd, path, scope.on);
  }

  toggle(path, cx) {
    if (!this.collapsed.delete(path)) this.collapsed.add(path);
    cx.notify();
  }

  field(t) {
    const button = (id, label, content, action) => div().id(id).size(20).flex_none()
      .flex().items_center().justify_center().rounded(4).cursor_pointer().text_color(t.muted)
      .hover(s => s.bg(t.hover)).tooltip(label).accessibility_label(label).on_click(action).child(content);
    return h_flex().flex_none().mx(10).mt(8).h(29).min_w(0).px(8).gap(4)
      .items_center().border_1().border_color(t.border).rounded(5)
      .child(Input.new(this.input).flex_1().min_w(0).h_full().text_size(13).text_color(t.foreground))
      .when(Boolean(this.input.value()), el => el.child(button("clear-file-name-search", "Clear search", "×", (_event, cx) => {
        this.input.set_value("");
        this.input.focus();
        this.search(cx, 0);
      })))
      .child(button("file-search-exclusions", "File search exclusions",
        svg("mods/workspace-brand-left/settings.svg").size(14), () => openStudioSettings("file-search")));
  }

  render(t, treeRow) {
    const { cwd } = location(), result = this.results, count = result?.count ?? 0;
    const message = this.error || (!cwd ? "No folder to search."
      : this.loading ? "Searching…"
      : !count ? (result?.incomplete ? "No matches in the folders scanned." : "No matching files or folders.")
      : (count > LIMIT ? "Showing " + LIMIT + " of " : "") + count + (count === 1 ? " match" : " matches"));
    const rows = [div().px(8).py(4).flex_none().text_size(12).text_color(t.muted)
      .child(message + (result?.incomplete && count ? " · partial results" : ""))];
    const append = (nodes, depth) => {
      for (const node of nodes) {
        const expandable = node.children.length > 0;
        const expanded = expandable && !this.collapsed.has(node.path);
        rows.push(treeRow(node, node.path, Math.min(depth, 8), expanded, expandable, highlight(node.name, result.query, t),
          (_event, cx) => {
            if (expandable) this.toggle(node.path, cx);
            else if (!node.dir) this.open(result.scope, node.path);
          }));
        if (expanded) append(node.children, depth + 1);
      }
    };
    if (result) append(result.roots, 0);
    return rows;
  }
}
