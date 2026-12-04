import { exec, notify, setShared } from "herdr";
import { changedFiles, diffArgs, GIT_READ, selectedPatch } from "./diff.js";

export const INDEX_EVENT = "studio-changes.index-event";
const busy = new Map();
const repoKey = ({ root, on }) => JSON.stringify([on ?? null, root]);
export const sameRepo = (a, b) => Boolean(a && b && repoKey(a) === repoKey(b));

export function indexBusy(file) {
  const key = repoKey(file), lease = busy.get(key);
  if (lease?.task?.is_done()) { busy.delete(key); return false; }
  return Boolean(lease);
}

export function lockIndex(file) {
  if (indexBusy(file)) return null;
  const key = repoKey(file);
  const lease = { release() { if (busy.get(key) === lease) busy.delete(key); } };
  busy.set(key, lease);
  return lease;
}

export function editIndex(file, cx, action, finished, failureTitle) {
  const lease = lockIndex(file);
  if (!lease) return;
  lease.task = cx.spawn(async cx => {
    try {
      await action();
      setShared(INDEX_EVENT, { root: file.root, on: file.on, path: file.path, group: file.group,
        token: Date.now() + ":" + Math.random() });
      finished?.(cx);
    } catch (error) {
      notify({ title: failureTitle ?? (file.group === "staged" ? "Could not unstage" : "Could not stage"),
        body: error.message || String(error), level: "error" });
    } finally {
      lease.release();
      cx.notify();
    }
  });
  cx.notify();
}

export async function wholeFile(file) {
  const operation = file.group === "staged" ? ["reset", "-q"] : ["add", "-A"];
  const result = await exec("git", ["--literal-pathspecs", ...operation, "--", file.path], { cwd: file.root, on: file.on });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Git could not update the index.");
}

export async function discardFile(file) {
  const opts = { cwd: file.root, on: file.on };
  const status = await exec("git", [...GIT_READ, "status", "--porcelain=v1", "-z",
    "--no-renames", "--untracked-files=all", "--", file.path], opts);
  if (status.code !== 0) throw new Error(status.stderr.trim() || "Git could not read the file status.");
  const current = changedFiles(status.stdout).find(row => row.path === file.path && row.group === "unstaged");
  if (!current || current.status === "U" || Boolean(current.fresh) !== Boolean(file.fresh)) {
    throw new Error("The file status changed. Review the diff again.");
  }
  // Git restore can remove an untracked directory that obstructs a tracked path.
  const discard = `!f() {
    if [ -d "./$2" ] && [ ! -L "./$2" ]; then
      printf '%s\\n' 'A directory occupies this path.' >&2
      return 1
    fi
    if [ "$1" = untracked ]; then
      rm -f -- "./$2"
    else
      git --literal-pathspecs restore --worktree --no-recurse-submodules -- "$2"
    fi
  }; f`;
  const result = await exec("git", ["-c", "alias.herdr-discard=" + discard, "herdr-discard",
    current.fresh ? "untracked" : "tracked", file.path], opts);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Git could not discard the file changes.");
}

// The mod API runs argv only. Feed a patch through Git's own shell on both
// Windows and Unix, keeping the patch bytes out of the shell program.
const APPLY = "git -c apply.ignoreWhitespace=no apply --whitespace=nowarn";
const SHELL = `!f() { case "$1" in
  apply) printf '%b' "$3" | ${APPLY} ${"$2"} - ;;
  temp) mktemp -d "${"${TMPDIR:-/tmp}"}/herdr-index.XXXXXXXX" ;;
  append) printf '%b' "$3" >> "$2/patch" ;;
  finish) ${APPLY} ${"$2"} "$3/patch" ;;
  clean) rm -f -- "$2/patch"; rmdir -- "$2" ;;
esac; }; f`;

function patchChunks(patch) {
  const uri = encodeURIComponent(patch), chunks = [];
  let chunk = "";
  for (let i = 0; i < uri.length; i++) {
    if (uri[i] === "%") {
      chunk += "\\0" + parseInt(uri.slice(i + 1, i + 3), 16).toString(8).padStart(3, "0");
      i += 2;
    } else chunk += uri[i];
    // Git for Windows truncates very long shell-alias arguments.
    if (chunk.length >= 6000) { chunks.push(chunk); chunk = ""; }
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

export async function stageLines(file, model, snapshot, selected, stillSelected, discard = false) {
  const patch = selectedPatch(discard ? { ...file, group: "staged" } : file, model, selected);
  const applyMode = discard ? "" : "--cached";
  const opts = { cwd: file.root, on: file.on };
  const validate = async () => {
    if (!stillSelected()) throw new Error("The selected diff changed. Select the lines again.");
    const current = await exec("git", diffArgs(file), opts);
    if ((!file.fresh && current.code !== 0) || (file.fresh && current.code !== 1)
      || current.stdout !== snapshot || !stillSelected()) {
      throw new Error("The file or index changed. Refresh the diff and select the lines again.");
    }
  };
  const shell = async (action, ...args) => {
    const result = await exec("git", [...GIT_READ, "-c", "alias.herdr-index=" + SHELL, "herdr-index", action, ...args], opts);
    if (result.code !== 0) throw new Error(result.stderr.trim() || "Git could not apply the selected lines.");
    return result.stdout.trim();
  };
  const chunks = patchChunks(patch);
  if (chunks.length === 1) {
    await validate();
    await shell("apply", applyMode, chunks[0]);
    return;
  }
  const temp = await shell("temp");
  if (!/[\\/]herdr-index\.[A-Za-z0-9]+$/.test(temp)) throw new Error("Git could not create the patch file.");
  try {
    for (const chunk of chunks) await shell("append", temp, chunk);
    await validate();
    await shell("finish", applyMode, temp);
  } finally {
    await shell("clean", temp).catch(() => {});
  }
}
