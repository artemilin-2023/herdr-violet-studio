import { closeOverlay, exec, notify, run } from "herdr";

export async function appendSession({ space, argv, overlay } = {}) {
  if (!space) {
    if (overlay) closeOverlay(overlay);
    run("tab.new", argv ? { argv } : {});
    return;
  }

  const args = ["do", "tab.new", "--space", space, "--focus", "false"];
  if (argv) args.push("--argv", JSON.stringify(argv));

  try {
    const result = await exec("herdr-app", args);
    if (result.code !== 0) throw new Error((result.stderr || result.stdout).trim() || `Herdr exited with code ${result.code}`);
    const created = JSON.parse(result.stdout);
    if (typeof created.tab !== "string" || !created.tab) throw new Error("Herdr did not return the new tab ID.");
    if (overlay) closeOverlay(overlay);
    run("tab.select", { id: created.tab });
  } catch (error) {
    notify({ title: "Could not open the new session", body: error.message, level: "error" });
  }
}
