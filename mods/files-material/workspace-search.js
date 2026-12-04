import { exec, window } from "herdr";

export function workspaceSearch(scope) {
  const windows = !scope.on && window()?.platform === "windows";
  const run = args => exec("rg", args, { cwd: scope.cwd, on: scope.on, timeout: 20000 });
  return { windows, run };
}

export function relativePath(path, windows) {
  return (windows ? path.replaceAll("\\", "/") : path).replace(/^\.\//, "");
}

export async function searchRoots(run, windows) {
  const markers = await run(["--no-config", "--files", "--null", "--hidden", "--no-ignore", "--maxdepth", "3",
    "--glob", "**/.git", "--glob", "**/.git/HEAD", "--", "."]);
  const roots = new Set(["."]);
  for (const path of markers.stdout.split("\0")) {
    const checkout = /^([^/]+)\/\.git(?:\/HEAD)?$/.exec(relativePath(path, windows));
    if (checkout) roots.add("./" + checkout[1]);
  }
  return [...roots];
}
