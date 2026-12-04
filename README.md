# Violet Studio

Violet Studio is a Herdr desktop layout inspired by Visual Studio and VS Code. It brings file browsing, workspace search, Git review and nested repository tabs into the same window as your terminals and agents. Nine palettes are included.

![Violet Studio reviewing a change in a demo workspace](preview.png)

## Install

1. Install [Herdr desktop](https://herdr.dev/) and open it once. Violet Studio was tested with Herdr App 0.1.20 on Windows.
2. Make Git and [ripgrep](https://github.com/BurntSushi/ripgrep#installation) available on `PATH` on the machines where you want to use Git and search. On Windows, `winget install BurntSushi.ripgrep.MSVC` is one way to install `rg`. Restart Herdr if it was running before the PATH change.
3. From this repository, copy the contents of `layouts/`, `mods/`, and `themes/` into the matching directories under `~/.config/herdr-app/` (`%USERPROFILE%\.config\herdr-app` on Windows). Use your configured `HERDR_APP_HOME` if you set one. If a destination name already exists, back up or merge your local copy before replacing it.
4. Optionally merge the `layout:violet-studio` section from `keys.json` into your existing bindings. From the command palette or **Settings → Look**, select **Violet Studio**. The same layout can be selected with `herdr-app do layout.switch --name violet-studio`.

The left rail opens **Files**, **Search**, and **Changes**. Changes groups files by folder and stage state, with repository tabs above it. Use the refresh button to discover new repositories and the gear to choose which ones appear. In the focused change tree, use **↑ / ↓** to change files, **Enter** to stage or unstage, and **Delete** to open the discard confirmation for a supported unstaged file. In the diff, select individual changed lines or hover over a change group for its actions.

## Screenshots

### File preview

Browse the folder tree and read a file in a syntax-highlighted tab. The preview shows the current encoding.

![File tree with open tabs and a TypeScript preview](docs/screenshots/file-preview.png)

### Workspace search

Search file contents with include and exclude globs. Matches are grouped by file and open at the matching line.

![Workspace search for magnitude with highlighted matches across four files](docs/screenshots/file-search.png)

### Compact sidebar

Collapse the right sidebar to keep the space shortcuts visible while giving split terminals more room.

![Two terminal panes beside a compact rail with three space shortcuts](docs/screenshots/compact-sidebar.png)

## Themes only

Copy any of these JSON files from [`themes/`](themes/) into your Herdr profile’s `themes/` folder, then choose it in **Settings → Look**. The themes work independently of the layout.

| Palette | Character |
| --- | --- |
| Violet Studio Dark | Neutral graphite with a purple accent |
| Violet Paper | Light violet-tinted surfaces |
| Violet Graphite | Cool dark gray with violet accents |
| Violet Ink | Darker violet surfaces |
| Smoky Plum | Muted plum panels |
| Obsidian Violet | Near-black canvas with layered violet panels |
| Pure Black | Black canvas with neutral gray panels |
| OLED Black | Black background and subdued panel surfaces |
| Extreme OLED | Black canvas, background and bars |

## License

The layout and mods are distributed under [Apache 2.0](LICENSE). See [NOTICE](NOTICE) for upstream credits and the licenses for bundled icons.
