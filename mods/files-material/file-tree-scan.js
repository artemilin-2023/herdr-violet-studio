import { exec, window } from "herdr";

const WINDOWS_SCAN = [
  "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)",
  "$root = $PWD.ProviderPath",
  "$pending = [Collections.Generic.Stack[string]]::new()",
  "$pending.Push($root)",
  "$output = [Text.StringBuilder]::new()",
  "$partial = $false",
  "while ($pending.Count) {",
  "  try {",
  "    foreach ($entry in [IO.DirectoryInfo]::new($pending.Pop()).EnumerateFileSystemInfos()) {",
  "      if ($entry.Name -eq '.git') { continue }",
  "      $path = $entry.FullName",
  "      $attributes = $entry.Attributes",
  "      $relative = $path.Substring($root.TrimEnd([char]92).Length + 1).Replace([char]92, [char]47)",
  "      $directory = $attributes -band [IO.FileAttributes]::Directory",
  "      if ($directory) {",
  "        if ($excluded -contains $entry.Name -or $excluded -contains $relative) { continue }",
  "        if (-not ($attributes -band [IO.FileAttributes]::ReparsePoint)) { $pending.Push($path) }",
  "      }",
  "      $kind = if ($directory) { 'd' } else { 'f' }",
  "      [void]$output.Append($kind).Append($relative).Append([char]0)",
  "      if ($output.Length -ge 8192) { [Console]::Write($output.ToString()); [void]$output.Clear() }",
  "    }",
  "  } catch { $partial = $true }",
  "}",
  "[Console]::Write($output.ToString())",
  "if ($partial) { exit 2 }",
].join("\n");

const psString = value => "'" + value.replace(/['’‛]/g, "$&$&") + "'";
const findLiteral = value => value.replace(/[\\*?[\]]/g, "\\$&");

export async function listFileTree(scope, exclusions) {
  const rules = [".git", ...exclusions];
  const options = { cwd: scope.cwd, on: scope.on, timeout: 20000 };
  const scanWindows = () => exec("powershell", ["-NoProfile", "-NonInteractive", "-Command",
    "$excluded = @(" + rules.map(psString).join(",") + ")\n" + WINDOWS_SCAN], options);
  let result, windows = !scope.on && window()?.platform === "windows";
  if (!windows) {
    const prune = rules.flatMap((rule, i) => [
      ...(i ? ["-o"] : []), rule.includes("/") ? "-ipath" : "-iname",
      (rule.includes("/") ? "./" : "") + findLiteral(rule),
    ]);
    try {
      result = await exec("sh", ["-c", 'exec find "$@"', "herdr-files", ".", "-iname", ".git", "-prune", "-o",
        "-type", "d", "(", ...prune, ")", "-prune", "-o",
        "-type", "d", "-exec", "printf", "d%s\\0", "{}", "+",
        "-o", "-exec", "printf", "f%s\\0", "{}", "+"], options);
    } catch (error) {
      if (!scope.on || !String(error).includes("program not found")) throw error;
      windows = true;
    }
  }
  if (windows) result = await scanWindows();
  const records = result.stdout.split("\0");
  const incomplete = Boolean(records.pop()) || result.code !== 0;
  const entries = records.map(record => ({ dir: record[0] === "d",
    path: windows ? record.slice(1) : record.slice(1).replace(/^\.\//, "") }))
    .filter(({ path }) => path && path !== ".");
  if (result.code !== 0 && !entries.length) throw new Error(result.stderr || "Cannot list files");
  return { entries, incomplete };
}
