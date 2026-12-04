// Adapted from the Herdr App changes mod for Violet Studio.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { exec, watchFolder, theme, settings, window, props, checking, layout, run, shared, setShared, openOverlay, closeOverlay, nextCommand } from "herdr";

import DiffPreview, { DIFF, MAIN, SELECTION, activeDiff, closeDiff, identity, node } from "./preview.js";
import { changedFiles, splitStatusBranch } from "./diff.js";
import { changeTree, treeKey } from "./tree.js";
import { discardFile, editIndex, indexBusy, INDEX_EVENT, lockIndex, sameRepo, wholeFile } from "./index.js";
import { RepositoryMarks } from "./repository-marks.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v3")] ??= new Map();

const repositoryBridge = () => globalThis[Symbol.for("herdr.studio-violet.repositories")] ??= {};

async function repoStatus(root, on, pathspec, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify(pathspec.length ? [on, root, pathspec] : [on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--branch", "--no-renames", "--untracked-files=all", ...pathspec], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function changesShown() {
  const root = layout();
  return node(root, "panel")?.hidden !== true && node(root, "panel-body")?.active === "changes";
}

export default class Changes extends View {
  init(_props, cx) {
    if (props()?.mode === "discard-confirm") {
      this.handle = cx.focus_handle();
      this.handle.focus();
      return;
    }
    if (props()?.mode === "file-menu") return;
    if (props()?.mode === "preview") {
      this.preview = new DiffPreview(() => repositoryBridge().model?.location() ?? {});
      this.preview.init(cx);
      return;
    }
    this.files = [];
    this.marks = new RepositoryMarks();
    this.folds = new Map();
    this.indexEvent = shared(INDEX_EVENT);
    this.handledEdit = this.indexEvent?.token;
    this.message = "";
    this.handle = cx.focus_handle();
    this.scroll = VirtualListScrollHandle.new();
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    if (checking()) return;
    globalThis[Symbol.for("herdr.studio-changes.close-diff")] = closeDiff;
    const bridge = repositoryBridge();
    if (!bridge.model) {
      bridge.pending ??= new Promise(resolve => { bridge.ready = resolve; });
      cx.spawn(async cx => { await bridge.pending; cx.notify(); });
    }
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "refresh-repositories") {
          this.refreshInventory(cx);
          continue;
        }
        if (command !== "discard-file" && command !== "cancel-discard") continue;
        const pending = this.pendingDiscard;
        this.pendingDiscard = null;
        this.focusFiles(cx);
        if (command !== "discard-file" || !pending || !this.current(pending.context)) continue;
        const { file } = pending;
        editIndex(file, cx, () => discardFile(file), undefined, "Could not discard");
      }
    });
    const icons = globalThis[Symbol.for("herdr.files-material.icons")] ??= {};
    if (!icons.resolve) {
      icons.ready ??= new Promise(resolve => { icons.publish = resolve; });
      cx.spawn(async cx => { await icons.ready; cx.notify(); });
    }
    cx.timer.every(500, cx => this.update(cx));
  }

  // Reconcile selection and publish state after the native render has ended.
  update(cx) {
    this.refreshIfDue(cx);
    if (!changesShown()) {
      this.marks.close();
      if (!activeDiff()) return;
    } else {
      const model = repositoryBridge().model;
      if (model) this.marks.update(this.workspace?.inventory, model, this.windowActive, cx);
    }
    const edit = shared(INDEX_EVENT);
    if (edit?.token !== this.indexEvent?.token && this.current(this.context) && sameRepo(edit, this.context)) {
      this.indexEvent = edit;
      this.context.catchUp = true;
      this.refresh(cx, true);
    }
  }

  refreshIfDue(cx) {
    const model = repositoryBridge().model;
    if (!model) return;
    const active = window()?.active !== false && window()?.visible !== false;
    if (!changesShown() && !activeDiff()) {
      this.windowActive = false;
      this.wasShown = false;
      this.stopWatching();
      return;
    }
    const opening = !this.wasShown;
    this.wasShown = true;
    const place = model.location(), key = model.locationKey(place);
    const visiting = this.workspace?.key !== key;
    if (visiting) this.workspace = { key };
    this.workspace.inventory = model.currentInventory(place);
    if ((opening || visiting) && !this.workspace.inventory?.repos.length) this.refreshInventory(cx);
    this.syncRepository(cx);
    const context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading || indexBusy(context)) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  refreshInventory(cx) {
    const model = repositoryBridge().model;
    if (!model) return;
    const { currentInventory, location, locationKey, scanRepositories } = model;
    const place = location(), key = locationKey(place);
    if (this.workspace?.key !== key) {
      this.workspace = { key, inventory: currentInventory(place) };
      this.syncRepository(cx);
    }
    const scope = this.workspace;
    if (scope.scanning) return;
    scope.scanning = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const inventory = await scanRepositories(place);
        if (this.workspace === scope && locationKey() === key) {
          scope.inventory = inventory;
          this.marks.invalidate();
          const previous = this.context;
          this.syncRepository(cx);
          if (this.context === previous && previous?.root) {
            previous.catchUp = true;
            this.refresh(cx, true);
          }
        }
      } finally {
        scope.scanning = false;
        if (this.workspace === scope) cx.notify();
      }
    });
  }

  stopWatching() {
    const watch = this.context?.watch;
    if (!watch) return;
    this.context.watch = null;
    watch.pending?.cancel();
  }

  syncRepository(cx) {
    const { activeRepository, locationKey, repositoryPathspec } = repositoryBridge().model;
    const scope = this.workspace;
    if (!scope || scope.key !== locationKey()) return;
    const repo = activeRepository(scope.inventory);
    const pathspec = repo ? repositoryPathspec(scope.inventory, repo) : [];
    const sameVisit = this.context?.scope === scope && this.root === (repo?.root ?? null);
    if (sameVisit && JSON.stringify(pathspec) === JSON.stringify(this.context.pathspec)) return;
    this.stopWatching();
    if (!sameVisit && (this.context || activeDiff())) closeDiff();
    const root = repo?.root ?? null, on = scope.inventory?.on ?? null;
    this.context = { scope, root, on, pathspec, visiting: true, dirtyAt: 0, pollAt: root ? 0 : Infinity };
    this.root = root;
    this.on = on;
    this.files = [];
    this.message = "";
    this.input.set_value("");
    this.note = null;
    this.error = null;
    this.loading = false;
    this.pendingDiscard = null;
    this.scroll.scroll_to_item(0, "top");
    if (root) this.refresh(cx);
    cx.notify();
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  // One visit to a folder: results from an earlier visit to the same folder are stale too.
  current(context) {
    const model = repositoryBridge().model;
    return Boolean(model && context && this.context === context && model.locationKey() === context.scope.key
      && (model.activeRepository(context.scope.inventory)?.root ?? null) === context.root);
  }

  refresh(cx, force = false) {
    const context = this.context;
    if (!this.current(context) || !context.root || this.loading || indexBusy(context)) return;
    const place = repositoryBridge().model.location();
    const { root, on, pathspec, visiting } = context;
    const now = Date.now();
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: force || visiting || context.catchUp,
      allowInactive: force || visiting,
    };
    context.catchUp = false;
    context.visiting = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        if (!this.current(context)) return;
        this.watch(root, context, cx);
        const scan = await repoStatus(root, on, pathspec, request, cx, () => this.current(context));
        if (!scan || !this.current(context)) return;
        const { status, started, pollAt, watchAt } = scan;
        context.lastStatus = started;
        context.pollAt = pollAt;
        context.watchAt = watchAt;
        // A failed scan still answers the edit that asked for it: retrying at once would spin.
        if (context.dirtyAt <= started) context.dirtyAt = 0;
        if (scan.error) throw scan.error;
        if (status.code !== 0) throw new Error(status.stderr);
        if (request.urgent && request.after > started) context.catchUp = true;
        if (status.stdout && !status.stdout.endsWith("\0")) throw new Error("Git status output is incomplete");
        const { branch, entries } = splitStatusBranch(status.stdout);
        context.branch = branch;
        const files = changedFiles(entries);
        this.marks.record(context.scope.inventory, root, files.length > 0);
        this.root = root;
        this.files = files;
        this.error = null;
        const selected = activeDiff();
        if (selected) {
          const current = files.find(file => file.group === selected.group && file.path === selected.path);
          const edited = this.indexEvent?.token !== this.handledEdit && sameRepo(selected, this.indexEvent)
            && selected.path === this.indexEvent.path && selected.group === this.indexEvent.group;
          const moved = !current && edited && files.find(file => file.path === selected.path);
          if (selected.root !== root || selected.scope !== identity(place)) closeDiff();
          else if (moved) this.pick(moved);
          else if (!current) closeDiff();
          else if (selected.status !== current.status || selected.fresh !== current.fresh) {
            setShared(SELECTION, { ...selected, ...current });
          }
        }
        this.handledEdit = this.indexEvent?.token;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  pick(file) {
    if (!this.root || !this.current(this.context)) return;
    const place = repositoryBridge().model.location(), previous = node(layout(), MAIN)?.active;
    setShared(SELECTION, { ...file, root: this.root, on: place.on, scope: identity(place),
      returnTo: previous === DIFF ? activeDiff()?.returnTo : previous });
    if (previous !== DIFF) run("layout.select", { stack: MAIN, child: DIFF });
  }

  focusFiles(cx) {
    cx.spawn(async cx => {
      // Let the panel relayout or the dialog release its native focus first.
      await cx.sleep(35);
      if (changesShown()) this.handle.focus();
    });
  }

  fileKeyDown(event, cx, rows, context) {
    const { key, is_held, modifiers } = event;
    if (key === "escape" && this.typing) {
      this.handle.focus();
      cx.stop_propagation();
      return;
    }
    if (this.typing || !this.handle.is_focused() || !this.current(context) || !changesShown()
      || Object.values(modifiers).some(Boolean)) return;
    if (!["up", "down", "enter", "delete"].includes(key)) return;
    cx.stop_propagation();

    const selected = activeDiff();
    const files = rows.filter(row => row.path && !row.dir);
    const at = selected?.root === this.root && selected?.scope === identity(repositoryBridge().model.location())
      ? files.findIndex(row => treeKey(row) === treeKey(selected)) : -1;
    if (key === "up" || key === "down") {
      const target = at < 0 ? (key === "down" ? 0 : files.length - 1) : at + (key === "down" ? 1 : -1);
      if (files[target]) this.pick(files[target]);
      return;
    }
    if (at < 0 || is_held || this.loading || indexBusy(selected)) return;
    if (key === "enter") {
      editIndex(selected, cx, () => wholeFile(selected));
    } else if (selected.group === "unstaged" && selected.status !== "U") {
      this.pendingDiscard = { file: selected, context: this.context };
      openOverlay({ mod: "studio-changes", kind: "dialog", width: 400, height: 172,
        props: { mode: "discard-confirm", file: selected },
      });
    }
  }

  close() {
    if (props()?.mode === "discard-confirm") {
      run(this.discardConfirmed ? "studio-changes.discard-file" : "studio-changes.cancel-discard");
      return;
    }
    if (this.preview) this.preview.close();
    this.marks?.close();
    this.stopWatching();
    this.workspace = null;
    this.context = null;
    this.input?.release();
    this.scroll?.release();
  }

  commit(cx) {
    const context = this.context, message = this.message.trim();
    if (!message || !this.root || this.loading || !this.current(context)) return;
    const { root, on, pathspec } = context;
    const lease = lockIndex({ root, on });
    if (!lease) return;
    this.committing = context;
    this.note = null;
    lease.task = cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A", ...pathspec], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.current(context)) this.note = `Commit failed: ${e}`; }
      finally {
        lease.release();
        if (this.committing === context) this.committing = null;
        if (this.current(context)) this.refresh(cx, true);
        cx.notify();
      }
    });
    cx.notify();
  }

  fileRow(file, selected, t, materialIcon, light) {
    const { path, group, status, name, depth, dir, open } = file;
    const active = selected?.path === path && selected?.group === group && selected?.root === this.root;
    const color = status === "A" ? t.ansi2 : ["D", "U"].includes(status) ? t.ansi1 : t.blocked;
    const icon = materialIcon?.(file, open, light)
      ?? `mods/files-material/icons/${dir ? (open ? "folder-open" : "folder") : "file"}.svg`;
    return h_flex().w_full().h(28).pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(6)
      .cursor_pointer().bg(active ? t.selected : "#00000000").hover(s => s.bg(t.hover))
      .accessibility_label(`${group} ${path}`)
      .child(dir ? svg(`mods/files-material/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim)
        : div().w(12).flex_none())
      .child(image(icon).size(16).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(!dir, el => el.child(div().w(14).flex_none().text_size(11).text_color(color).child(status)));
  }

  fileMenu() {
    const { file, overlay } = props(), t = theme();
    const label = file.group === "staged" ? "Unstage file" : "Stage file";
    const enabled = !indexBusy(file);
    return v_flex().p(5).text_size(12).text_color(t.foreground)
      .child(div().id("index-file-action").h(26).px(8).flex().items_center().rounded(5)
        .text_color(enabled ? t.foreground : t.dim).child(label)
        .when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_event, cx) => editIndex(file, cx, () => wholeFile(file), () => closeOverlay(overlay)))));
  }

  finishDiscard(confirmed) {
    this.discardConfirmed = confirmed;
    closeOverlay(props().overlay);
  }

  discardConfirmation() {
    const { file } = props(), t = theme();
    const button = (label, primary) => div().id(label).h(32).px(14).flex().items_center().rounded(6)
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .cursor_pointer().hover(s => s.opacity(0.85)).on_click(() => this.finishDiscard(primary)).child(label);
    return v_flex().id("discard-file-confirm").size_full().p(18).gap(12).bg(t.popover)
      .text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "enter" && e.key !== "escape") return;
        cx.stop_propagation();
        if (!e.is_held) this.finishDiscard(e.key === "enter");
      })
      .child(div().text_size(15).font_semibold().child(file.fresh ? "Delete untracked file?" : "Discard unstaged changes?"))
      .child(div().flex_1().min_h(0).overflow_y_scrollbar().text_color(t.muted).child(file.path))
      .child(h_flex().justify_end().gap(8).child(button("Cancel", false)).child(button("Discard", true)));
  }

  render(cx) {
    if (props()?.mode === "discard-confirm") return this.discardConfirmation();
    if (props()?.mode === "file-menu") return this.fileMenu();
    if (this.preview) return this.preview.render(cx);
    if (!checking() && !this.updateQueued) {
      this.updateQueued = true;
      cx.timer.after(0, cx => {
        this.updateQueued = false;
        this.update(cx);
      });
    }
    const t = theme(), selected = activeDiff(), context = this.context;
    const materialIcon = globalThis[Symbol.for("herdr.files-material.icons")]?.resolve;
    const light = settings().dark === false;
    const foldKey = JSON.stringify([this.on, this.root]);
    if (!this.folds.has(foldKey)) this.folds.set(foldKey, new Set());
    const folded = this.folds.get(foldKey);
    const valid = this.current(context);
    const branch = valid ? context.branch : null;
    const files = valid ? this.files : [];
    const rows = changeTree(files, folded);
    const byKey = new Map(rows.filter(row => row.path).map(row => [treeKey(row), row]));
    const focusSignal = Symbol.for("herdr.studio-changes.focus");
    if (globalThis[focusSignal] && changesShown()) {
      delete globalThis[focusSignal];
      this.focusFiles(cx);
    }
    const selectedKey = selected && selected.root === this.root
      && selected.scope === identity(repositoryBridge().model?.location() ?? {}) ? treeKey(selected) : null;
    const selectedIndex = selectedKey ? rows.findIndex(row => treeKey(row) === selectedKey) : -1;
    if (selectedKey !== this.selectedKey || selectedIndex !== this.selectedIndex) {
      this.selectedKey = selectedKey;
      this.selectedIndex = selectedIndex;
      const offset = this.scroll.offset().y, height = this.scroll.viewport_size().height;
      if (selectedIndex >= 0 && (selectedIndex * 28 < offset || (selectedIndex + 1) * 28 > offset + height)) {
        this.scroll.scroll_to_item(selectedIndex, "center");
      }
    }
    const enabled = Boolean(this.message.trim() && this.root && this.current(this.context) && !this.loading
      && !indexBusy({ root: this.root, on: this.on }));
    const inventory = this.workspace?.inventory;
    const empty = !valid || this.loading ? "Loading changes…" : this.error || (this.root ? "No uncommitted changes"
      : inventory?.error ?? (inventory ? "No repositories included" : "Finding repositories…"));
    return v_flex().id("studio-changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.fileKeyDown(e, cx, rows, context))
      .child(h_flex().h(32).flex_none().px(14).gap(12).items_center().text_size(12.5).font_medium()
        .child(div().flex_none().child("Changes"))
        .when(Boolean(branch), el => el.child(h_flex().id("changes-branch").min_w(0).items_center().gap(5)
          .text_color(t.muted).tooltip(branch)
          .child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none())
          .child(div().min_w(0).truncate().child(branch)))))
      .child(div().id("changes-file-list").flex_1().min_h(0).relative().overflow_hidden()
        .on_mouse_down("left", () => this.handle.focus())
        .child(files.length
          ? v_virtual_list("studio-changes-files", rows.length, 28, i => treeKey(rows[i]),
            range => rows.slice(range.start, range.end).map(row => row.path
              ? this.fileRow(row, selected, t, materialIcon, light)
              : h_flex().relative().w_full().h(28).flex_none().px(14).gap(7).items_center().text_size(11).font_semibold().text_color(t.muted)
                .when(row.group === "staged", el => el.child(div().absolute().top(0).left(14).right(14).h(1).bg(t.accent).opacity(0.48)))
                .child(div().flex_1().child(row.label)).child(div().text_color(t.dim).child(String(row.count)))))
            .size_full().track_scroll(this.scroll).on_item_click((key, cx) => {
              this.handle.focus();
              const row = byKey.get(key);
              if (!row || !this.current(context)) return;
              if (row.dir) {
                if (folded.has(key)) folded.delete(key);
                else folded.add(key);
                cx.notify();
              } else this.pick(row);
            })
            .on_item_secondary_click((key, event, cx) => {
              const row = byKey.get(key);
              if (!row || row.dir || !context?.root || !this.current(context)) return;
              cx.stop_propagation();
              openOverlay({ mod: "studio-changes", kind: "popup", width: 162, height: 36, at: event.position,
                props: { mode: "file-menu", file: { path: row.path, group: row.group, root: context.root, on: context.on } } });
            })
          : div().px(14).py(8).text_color(t.dim).child(empty))
        .when(files.length > 0, el => el.child(Scrollbar.vertical("studio-changes-files").viewport_from_layout().absolute().inset_0())))
      .when(valid && Boolean(this.note || (files.length && this.error)),
        el => el.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note || this.error)))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border)
          .cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised)
          .text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, el => el.cursor_pointer())
          .on_click(() => this.commit(cx)).child(this.committing && this.committing === this.context ? "Committing…" : "Commit")));
  }
}
