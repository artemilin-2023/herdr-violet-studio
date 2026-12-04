import { exec, setShared, shared, watchFolder, window } from "herdr";

const MARKS = "studio-changes.repository-marks";
const keyFor = ({ on, root }) => JSON.stringify([on ?? null, root]);

function pathKey(path) {
  return /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(path) ? path.replaceAll("\\", "/").toLowerCase() : path;
}

function contains(root, path) {
  return path === root || path.startsWith(root.replace(/\/$/, "") + "/");
}

export class RepositoryMarks {
  update(inventory, model, active, cx) {
    const repos = model.includedRepositories(inventory);
    if (!repos.length) {
      this.close();
      return;
    }
    const key = keyFor(inventory);
    const signature = JSON.stringify([key, repos, inventory.repos]);
    if (signature !== this.scope?.signature) {
      this.close();
      const previous = shared(MARKS);
      const marks = previous?.key === key ? { ...previous.marks } : {};
      const scope = { key, signature, repos, marks, readVersions: new Map(), dirty: new Set(repos), next: 0 };
      this.scope = scope;
      if (!inventory.on) this.watch(scope, inventory.root, cx);
    }
    const scope = this.scope;
    if (active && !scope.running && scope.dirty.size && Date.now() >= scope.next) {
      this.read(scope, inventory, model, cx);
    }
  }

  invalidate() {
    for (const repo of this.scope?.repos ?? []) this.scope.dirty.add(repo);
  }

  close() {
    const old = this.scope;
    this.scope = null;
    old?.watch?.cancel();
  }

  watch(scope, root, cx) {
    cx.spawn(async () => {
      try {
        while (this.scope === scope) {
          scope.watch = watchFolder(root);
          const paths = await scope.watch;
          if (this.scope !== scope) return;
          for (const path of paths) {
            const changed = pathKey(path);
            let nearest = null;
            for (const repo of scope.repos) {
              const folder = pathKey(repo.root);
              if (contains(changed, folder)) scope.dirty.add(repo);
              if (contains(folder, changed) && (!nearest || repo.root.length > nearest.root.length)) nearest = repo;
            }
            if (nearest) scope.dirty.add(nearest);
          }
        }
      } catch {
        // A later panel visit or manual refresh still reads every mark.
      }
    });
  }

  record(inventory, root, changed) {
    const scope = this.scope;
    if (!inventory?.root || scope?.key !== keyFor(inventory) || !scope.repos.some(repo => repo.root === root)) return;
    scope.readVersions.set(root, (scope.readVersions.get(root) ?? 0) + 1);
    this.publish(scope, { [root]: changed });
  }

  publish(scope, batch) {
    const marks = { ...scope.marks, ...batch };
    scope.marks = marks;
    const next = { key: scope.key, marks };
    if (JSON.stringify(shared(MARKS)) !== JSON.stringify(next)) setShared(MARKS, next);
  }

  read(scope, inventory, model, cx) {
    scope.running = true;
    cx.spawn(async () => {
      const results = [];
      try {
        for (const repo of [...scope.dirty]) {
          if (scope !== this.scope || window()?.active === false || window()?.visible === false) break;
          scope.dirty.delete(repo);
          const version = scope.readVersions.get(repo.root);
          try {
            const args = ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1",
              "-z", "--no-renames", "--untracked-files=normal", ...model.repositoryPathspec(inventory, repo)];
            const result = await exec("git", args, { cwd: repo.root, on: inventory.on, timeout: 10000 });
            if (result.code === 0 && (result.stdout === "" || result.stdout.endsWith("\0"))) {
              results.push([repo.root, version, Boolean(result.stdout)]);
            }
          } catch {
            // An unavailable worktree should not stop updates for the others.
          }
        }
        const batch = Object.fromEntries(results.filter(([root, version]) => version === scope.readVersions.get(root))
          .map(([root, , changed]) => [root, changed]));
        if (scope === this.scope && Object.keys(batch).length) this.publish(scope, batch);
      } finally {
        scope.running = false;
        scope.next = Date.now() + 2000;
      }
    });
  }
}
