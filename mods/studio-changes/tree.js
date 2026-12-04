const byName = (a, b) => a.toLowerCase().localeCompare(b.toLowerCase()) || a.localeCompare(b);

export const treeKey = ({ group, path, dir }) => JSON.stringify([group, path, Boolean(dir)]);

export function changeTree(files, folded) {
  const rows = [];
  for (const [label, group] of [["Unstaged", "unstaged"], ["Staged", "staged"]]) {
    const root = { dirs: new Map(), files: [] };
    let count = 0;
    for (const file of files) {
      if (file.group !== group) continue;
      count++;
      let parent = root, prefix = "";
      const parts = file.path.split("/"), name = parts.pop();
      for (const part of parts) {
        prefix = prefix ? prefix + "/" + part : part;
        if (!parent.dirs.has(part)) parent.dirs.set(part, {
          path: prefix, name: part, group, dir: true, dirs: new Map(), files: [],
        });
        parent = parent.dirs.get(part);
      }
      parent.files.push({ ...file, name });
    }
    rows.push({ label, group, count });
    function append(parent, depth) {
      for (const folder of [...parent.dirs.values()].sort((a, b) => byName(a.name, b.name))) {
        const open = !folded.has(treeKey(folder));
        rows.push({ path: folder.path, dir: true, name: folder.name, group, depth, open });
        if (open) append(folder, depth + 1);
      }
      for (const file of parent.files.sort((a, b) => byName(a.name, b.name))) rows.push({ ...file, depth });
    }
    append(root, 0);
  }
  return rows;
}
