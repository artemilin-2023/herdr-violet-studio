export const GIT_READ = [
  "--literal-pathspecs", "--no-optional-locks", "-c", "core.fsmonitor=false",
  "-c", "diff.autoRefreshIndex=false",
];
const CONTEXT = 3;
const HUNK_CONTEXT = 1;
const MAX_OUTPUT = 7_500_000;
const MAX_ROWS = 100_000;

export function splitStatusBranch(status) {
  const end = status.indexOf("\0");
  if (end < 0 || !status.startsWith("## ")) return { branch: null, entries: status };
  const head = status.slice(3, end);
  const name = head.replace(/^(?:No commits yet on |Initial commit on )/, "").split("...", 1)[0];
  return { branch: head === "HEAD (no branch)" ? "Detached HEAD" : name || null, entries: status.slice(end + 1) };
}

export function changedFiles(status) {
  const files = [];
  for (const entry of status.split("\0")) {
    if (entry.length < 4) continue;
    const [index, worktree] = entry;
    const path = entry.slice(3);
    const fresh = index === "?" && worktree === "?";
    const conflict = index === "U" || worktree === "U" || ["AA", "DD"].includes(entry.slice(0, 2));
    if (fresh || conflict) {
      files.push({ group: "unstaged", path, status: conflict ? "U" : "A", fresh });
      continue;
    }
    if (index !== " ") files.push({ group: "staged", path, status: index });
    if (worktree !== " ") files.push({ group: "unstaged", path, status: worktree });
  }
  return files;
}

export function diffArgs(file) {
  const scope = file.fresh ? ["--no-index"] : file.group === "staged" ? ["--cached"] : [];
  const paths = file.fresh ? ["/dev/null", "./" + file.path] : [file.path];
  return [...GIT_READ, "diff", ...scope, "--patch", "--no-renames", "--no-ext-diff",
    "--no-textconv", "--no-color", "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", "--ignore-submodules=none",
    "--submodule=short", "--no-indent-heuristic", "--unified=10000000",
    "--output-indicator-new=+", "--output-indicator-old=-", "--output-indicator-context= ",
    "--", ...paths];
}

function cell(number, line) {
  return { number, raw: line, text: line.endsWith("\r") ? line.slice(0, -1) : line };
}

export function parseDiff(output) {
  if (output.length >= MAX_OUTPUT || (output && !output.endsWith("\n"))) {
    return { message: "This diff is too large to preview." };
  }
  const lines = output.split("\n");
  lines.pop();
  const start = lines.findIndex(line => line.startsWith("@@ "));
  if (start < 0) {
    if (!output) return { empty: true };
    if (/^(?:Binary files |GIT binary patch)/m.test(output)) return { message: "Binary file changed." };
    const metadata = lines.filter(line => /^(?:old mode|new mode|new file mode|deleted file mode) /.test(line));
    return { message: metadata.length ? metadata.join("\n") : "No text diff available." };
  }
  if (lines.length - start > MAX_ROWS) return { message: "This diff is too large to preview." };
  const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[start]);
  if (!header) return { message: "Cannot read this Git diff." };
  let old = Number(header[1]), next = Number(header[3]);
  const oldEnd = old + Number(header[2] ?? 1), newEnd = next + Number(header[4] ?? 1);
  const rows = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i], kind = line[0], content = line.slice(1);
    if (kind === " ") rows.push({ kind, before: cell(old++, content), after: cell(next++, content) });
    else if (kind === "-") rows.push({ kind, before: cell(old++, content) });
    else if (kind === "+") rows.push({ kind, after: cell(next++, content) });
    else if (kind === "\\" && rows.length) {
      const row = rows.at(-1);
      if (row.before) row.before.noNewline = true;
      if (row.after) row.after.noNewline = true;
    } else return { message: "Cannot read the complete Git diff." };
  }
  if (old !== oldEnd || next !== newEnd) return { message: "Cannot read the complete Git diff." };
  const headers = lines.slice(0, start);
  const created = headers.find(line => line.startsWith("new file mode "));
  const deleted = headers.find(line => line.startsWith("deleted file mode "));
  const modes = headers.filter(line => /^(?:index |(?:old|new|new file|deleted file) mode )/.test(line));
  const mode = modes.find(line => / (?:100644|100755|120000|160000)$/.test(line));
  const special = modes.some(line => / (?:120000|160000)$/.test(line));
  return { rows, created, deleted, mode: (created ?? deleted ?? mode)?.slice(-6) ?? "100644", special,
    digits: Math.max(3, String(Math.max(oldEnd - 1, newEnd - 1)).length) };
}

function quotePath(path) {
  const escapes = { "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t" };
  return '"' + path.replace(/[\\"\n\r\t]/g, character => escapes[character]) + '"';
}

export function selectedPatch(file, model, selected) {
  if (!model?.rows || model.special || !selected.size) throw new Error("Select changed text lines first.");
  const reverse = file.group === "staged";
  const rows = [];
  for (let i = 0; i < model.rows.length; i++) {
    const { kind, before, after } = model.rows[i];
    if (kind === " ") rows.push({ mark: " ", line: reverse ? after : before });
    else {
      const remove = reverse ? kind === "+" : kind === "-";
      const line = before ?? after;
      if (selected.has(i)) rows.push({ mark: remove ? "-" : "+", line });
      else if (remove) rows.push({ mark: " ", line });
    }
  }
  const a = quotePath("a/" + file.path), b = quotePath("b/" + file.path);
  const newCount = rows.filter(row => row.mark !== "-").length;
  const create = reverse ? model.deleted : model.created;
  const remove = !newCount && (reverse ? model.created : model.deleted);
  const patch = [`diff --git ${a} ${b}`];
  if (create) patch.push("new file mode " + model.mode);
  if (remove) patch.push("deleted file mode " + model.mode);
  patch.push("--- " + (create ? "/dev/null" : a), "+++ " + (remove ? "/dev/null" : b));
  const last = rows.findLastIndex(row => row.mark !== "-");
  const body = [];
  for (let i = 0; i < rows.length; i++) {
    const { mark, line } = rows[i];
    if (mark === " " && line.noNewline && i !== last) {
      // Adding after an unterminated line creates a separator in the index.
      body.push({ mark: "-", raw: line.raw, noNewline: true }, { mark: "+", raw: line.raw });
    } else body.push({ mark, raw: line.raw, noNewline: line.noNewline && (mark === "-" || i === last) });
  }
  const ranges = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i].mark === " ") continue;
    const start = Math.max(0, i - CONTEXT), end = Math.min(body.length, i + CONTEXT + 1);
    const previous = ranges.at(-1);
    if (previous && previous.end >= start) previous.end = end;
    else ranges.push({ start, end });
  }
  if (!ranges.length) throw new Error("Select changed text lines first.");
  let old = 0, next = 0, cursor = 0;
  for (const { start, end } of ranges) {
    while (cursor < start) {
      const { mark } = body[cursor++];
      if (mark !== "+") old++;
      if (mark !== "-") next++;
    }
    const hunk = body.slice(start, end);
    const removed = hunk.filter(row => row.mark !== "+").length;
    const added = hunk.filter(row => row.mark !== "-").length;
    patch.push(`@@ -${old + Number(removed > 0)},${removed} +${next + Number(added > 0)},${added} @@`);
    for (const line of hunk) {
      patch.push(line.mark + line.raw);
      if (line.noNewline) patch.push("\\ No newline at end of file");
    }
    old += removed;
    next += added;
    cursor = end;
  }
  return patch.join("\n") + "\n";
}

export function diffHunks(rows) {
  const hunks = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind === " ") continue;
    const start = Math.max(0, i - HUNK_CONTEXT), end = Math.min(rows.length, i + HUNK_CONTEXT + 1);
    const last = hunks.at(-1);
    if (last && last.end >= start) {
      last.end = end;
      last.lines.add(i);
    } else hunks.push({ start, end, lines: new Set([i]) });
  }
  return hunks;
}

export function visibleRows(rows, split, full) {
  const result = [];
  for (let i = 0; i < rows.length;) {
    const start = i, context = rows[i].kind === " ";
    while (i < rows.length && (rows[i].kind === " ") === context) i++;
    const end = i;
    if (context && !full) {
      const left = start > 0 ? Math.min(end, start + CONTEXT) : start;
      const right = end < rows.length ? Math.max(left, end - CONTEXT) : end;
      for (let j = start; j < left; j++) result.push({ ...rows[j], source: j });
      if (right > left) result.push({ omitted: right - left, source: left });
      for (let j = right; j < end; j++) result.push({ ...rows[j], source: j });
    } else if (!context && split) {
      const before = [], after = [];
      for (let j = start; j < end; j++) {
        (rows[j].kind === "-" ? before : after).push(j);
      }
      for (let j = 0; j < Math.max(before.length, after.length); j++) {
        result.push({ kind: "change", before: rows[before[j]]?.before, after: rows[after[j]]?.after,
          source: before[j] ?? after[j], pairedSource: after[j] });
      }
    } else {
      for (let j = start; j < end; j++) result.push({ ...rows[j], source: j });
    }
  }
  return result;
}
