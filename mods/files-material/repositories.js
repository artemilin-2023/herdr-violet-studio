import { exec, focused, panes, setShared, shared, spaces } from "herdr";

const INVENTORY = "studio-changes.repositories";
const ACTIVE = "studio-changes.active-repository";
const EXCLUDED = "studio-changes.excluded-repositories";
const ORDER = "studio-changes.repository-order";
const pendingScans = new Map();

export function location() {
  const space = spaces().find(s => s.active), focus = focused();
  const allPanes = panes(), pane = allPanes.find(p => p.pane === focus?.pane);
  const session = focus?.tab ?? space?.tabs.find(tab => tab.active)?.id;
  const firstTab = space?.tabs[0]?.id;
  const firstFolder = allPanes.find(p => p.tab === firstTab && p.cwd)?.cwd;
  const on = focus?.pane === null ? (focus.terminal?.split("/").slice(0, -1).join("/") || null) : space?.machine ?? null;
  return {
    cwd: pane?.cwd || focus?.cwd || allPanes.find(p => p.tab === session && p.cwd)?.cwd || firstFolder || space?.folder,
    folder: on === (space?.machine ?? null) ? firstFolder || space?.folder : null,
    on, space: space?.id, session,
  };
}

export const locationKey = (place = location()) => JSON.stringify(place);
const workspaceKey = ({ root, on }) => JSON.stringify([on ?? null, root]);

function pathKey(path) {
  return /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(path) ? path.replaceAll("\\", "/").toLowerCase() : path;
}

function contains(root, path) {
  const base = pathKey(root).replace(/\/$/, "");
  const candidate = pathKey(path);
  return candidate === base || candidate.startsWith(base + "/");
}

async function gitRoot(cwd, on) {
  const result = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on, timeout: 10000 });
  return result.code === 0 ? result.stdout.replace(/\r?\n$/, "") : null;
}

export async function discoverRepositories(place) {
  const { cwd, folder, on } = place;
  if (!cwd) return { root: null, on, repos: [], error: "No folder" };
  let root = folder && contains(folder, cwd) ? await gitRoot(folder, on) : null;
  root ??= await gitRoot(cwd, on);
  if (!root) return { root, on, repos: [], error: "Not a Git repository" };
  const repos = [{ id: ".", root, label: root.replace(/\/$/, "").split("/").at(-1) || root }];
  try {
    // Git's shell supplies find on Git for Windows as well as on Unix.
    const scan = await exec("git", ["-c",
      "alias.herdr-repositories=!find . -name .git -prune \\( -type d -o -type f \\) -print0",
      "herdr-repositories"], { cwd: root, on, timeout: 30000 });
    if (scan.code !== 0 || (scan.stdout && !scan.stdout.endsWith("\0"))) {
      throw new Error(scan.stderr.trim() || "Repository scan did not finish.");
    }
    const ids = scan.stdout.split("\0").filter(p => p !== "./.git" && p.startsWith("./") && p.endsWith("/.git"))
      .map(p => p.slice(2, -5)).sort();
    for (let i = 0; i < ids.length; i += 4) {
      const batch = await Promise.all(ids.slice(i, i + 4).map(async id => {
        const candidate = root.replace(/\/$/, "") + "/" + id;
        const top = await gitRoot(candidate, on);
        return top && pathKey(top) === pathKey(candidate) ? { id, root: top, label: id } : null;
      }));
      repos.push(...batch.filter(Boolean));
    }
    return { root, on, repos };
  } catch (error) {
    return { root, on, repos, warning: String(error) };
  }
}

function inventoryScope(place) {
  return JSON.stringify([place.on ?? null, place.space ?? null]);
}

function savedInventories() {
  const saved = shared(INVENTORY) ?? {};
  if (typeof saved.key !== "string") return saved;
  // Reuse the last list saved before scans became manual.
  return { [inventoryScope(JSON.parse(saved.key))]: saved };
}

export function currentInventory(place = location()) {
  const snapshot = savedInventories()[inventoryScope(place)];
  if (!snapshot) return null;
  if (snapshot.root && place.cwd && contains(snapshot.root, place.cwd)) return snapshot;
  return snapshot.key === locationKey(place) ? snapshot : null;
}

export function scanRepositories(place) {
  const key = locationKey(place);
  let pending = pendingScans.get(key);
  if (!pending) {
    pending = saveRepositoryScan(place).finally(() => pendingScans.delete(key));
    pendingScans.set(key, pending);
  }
  return pending;
}

async function saveRepositoryScan(place) {
  const previous = currentInventory(place);
  let inventory;
  try {
    // Reordering sessions can change which terminal supplies the space's first folder.
    const scanPlace = previous?.root && place.cwd && contains(previous.root, place.cwd)
      ? { ...place, folder: previous.root }
      : place;
    inventory = await discoverRepositories(scanPlace);
  } catch (error) {
    inventory = previous?.root ? { ...previous, warning: String(error) }
      : { root: null, on: place.on, repos: [], error: String(error) };
  }
  if (inventory.warning && previous?.root === inventory.root) inventory.repos = previous.repos;
  const snapshot = { ...inventory, key: locationKey(place) };
  const all = savedInventories(), scope = inventoryScope(place);
  if (shared(INVENTORY)?.key || JSON.stringify(all[scope]) !== JSON.stringify(snapshot)) {
    setShared(INVENTORY, { ...all, [scope]: snapshot });
  }
  if (snapshot.root) {
    const orders = shared(ORDER), key = workspaceKey(snapshot);
    if (orders?.[key]) {
      const order = repositoryOrder(snapshot);
      if (order.length !== orders[key].length) setShared(ORDER, { ...orders, [key]: order });
    }
  }
  return snapshot;
}

export function excludedRepositories(inventory) {
  return new Set(shared(EXCLUDED)?.[workspaceKey(inventory)] ?? []);
}

export function saveRepositoryChoices(inventory, choices) {
  const all = shared(EXCLUDED) ?? {}, key = workspaceKey(inventory);
  const active = activeRepository(inventory);
  const excluded = new Set(all[key] ?? []);
  for (const [id, include] of choices) {
    if (include) excluded.delete(id);
    else excluded.add(id);
  }
  setShared(EXCLUDED, { ...all, [key]: [...excluded].sort() });
  if (active && excluded.has(active.id)) selectRepository(inventory, inventory.repos.find(repo => !excluded.has(repo.id)));
}

export function includedRepositories(inventory) {
  if (!inventory?.root) return [];
  const excluded = excludedRepositories(inventory);
  const byId = new Map(inventory.repos.map(repo => [repo.id, repo]));
  return repositoryOrder(inventory).filter(id => byId.has(id) && !excluded.has(id)).map(id => byId.get(id));
}

function repositoryOrder(inventory) {
  const saved = shared(ORDER)?.[workspaceKey(inventory)] ?? [];
  return [...new Set([...saved, ...inventory.repos.map(repo => repo.id)])];
}

export function moveRepository(inventory, id, index, ids) {
  const current = includedRepositories(inventory);
  if (current.length !== ids.length || !current.every((repo, i) => repo.id === ids[i])) return false;
  const reordered = [...ids];
  reordered.splice(ids.indexOf(id), 1);
  reordered.splice(index, 0, id);
  const visible = new Set(ids);
  let next = 0;
  const order = repositoryOrder(inventory).map(repo => visible.has(repo) ? reordered[next++] : repo);
  setShared(ORDER, { ...shared(ORDER), [workspaceKey(inventory)]: order });
  return true;
}

export function activeRepository(inventory) {
  const repos = includedRepositories(inventory);
  if (!repos.length) return null;
  const id = repositorySelections()[workspaceKey(inventory)];
  const included = new Set(repos);
  return repos.find(repo => repo.id === id) ?? inventory.repos.find(repo => included.has(repo));
}

export function selectRepository(inventory, repo) {
  const key = workspaceKey(inventory), selections = { ...repositorySelections() };
  if (repo) selections[key] = repo.id;
  else delete selections[key];
  setShared(ACTIVE, selections);
}

function repositorySelections() {
  const selections = shared(ACTIVE) ?? {};
  return typeof selections.workspace === "string" ? { [selections.workspace]: selections.id } : selections;
}

export function repositoryPathspec(inventory, repo) {
  const prefix = repo.id === "." ? "" : repo.id + "/";
  const nested = inventory.repos.filter(other => other.id !== repo.id && other.id !== "." && other.id.startsWith(prefix));
  return nested.length ? ["--", ".", ...nested.map(other => ":(exclude,literal)" + other.id.slice(prefix.length))] : [];
}

export function registerRepositoryModel() {
  const bridge = globalThis[Symbol.for("herdr.studio-violet.repositories")] ??= {};
  bridge.model = { activeRepository, currentInventory, includedRepositories, location, locationKey, scanRepositories, repositoryPathspec };
  bridge.ready?.(bridge.model);
  delete bridge.ready;
}
