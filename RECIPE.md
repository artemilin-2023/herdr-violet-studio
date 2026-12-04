# Violet Studio

A full-window Herdr layout inspired by Visual Studio and VS Code. The left rail switches between files, search, and Git changes. The center shares its space between terminals and previews, and the right sidebar keeps spaces and agents within reach.

![Violet Studio](preview.png)

## What you see

- A 43 px title bar contains the Herdr menu, workspace search, session tabs, and window buttons. The next 43 px strip shows Terminal and file tabs or Git repository tabs, depending on the active left panel. Tab dividers use the current accent at low opacity. Scrollbars occupy a lane below the tabs.
- A 44 px rail on the left selects Files, Search, or Changes. Its panel opens at 368 px and resizes. Files and Changes use Material Icon Theme glyphs. The Changes tree has a divider between Unstaged and Staged. The preview to its right uses green for additions, red for removals, and the theme accent around a hovered change group.
- Terminals have 30 px pane headers and rounded corners. The right sidebar starts at 268 px and can fold into a narrow rail. The 28 px footer shows the machine, agent count, and the branch when the workspace has exactly one Git repository. The Changes header shows the branch of the selected repository.
- Violet Studio Dark is the dark default and Violet Paper is the light default. Obsidian Violet, used in the screenshot, pairs a `#08070a` canvas with a `#15121b` toolbar and `#9c79c5` for the accent. Six other palettes cover graphite, plum, ink, and three black treatments.

## How it behaves

- Click a space or agent to switch context. Working agents show a spinner, blocked agents show “Needs you” or an exclamation mark on the rail, done agents show a filled dot, and idle agents show an outlined dot. The expanded sidebar groups agents and shows helpers under their parent.
- Click a session to switch and double-click it to rename. The plus button creates a session at the end of the list. Its position follows the last tab while the tabs fit. Drag session, file, or repository tabs to reorder them. A held tab uses a closed-hand cursor and an accent marker shows where it will land. Dropping outside the strip cancels the move.
- In Files, expand folders and choose a file to preview it. Search supports workspace search and configurable exclusions. Violet Studio Settings contains File encodings, Search exclusions, and Repositories. Open repository settings from the gear beside the repository tabs or through the main settings menu.
- Changes discovers nested Git checkouts the first time a workspace has no saved list. Refresh or opening repository settings runs discovery again. Repository order and include/exclude choices are saved per workspace. Tabs have an accent dot when a repository has uncommitted changes.
- Choose Split or Unified and Changes only or Full file. Stage or unstage a file, selected lines, or a hovered group. Discard for supported unstaged changes asks for confirmation. Groups merge changes separated by at most two unchanged lines and show one neighboring context line on either edge. In a focused change tree, Up and Down select the previous or next file, Enter stages or unstages, and Delete opens discard confirmation.

## Built from

- `layouts/violet-studio.json` has `window-header` over `workspace-body`. Inside the body, `activity-rail`, `work`, and `sidebar` sit side by side. `work` has the tab strip, `work-body`, and the footer. `panel-body` switches Files, Search, and Changes. `main-content` switches the active terminal tab, file preview, and diff preview.
- `workspace-brand-left` draws the menu and quick search. `tabs-activity` draws sessions and the activity rail. `spaces-right` and `agents-right` draw sidebar lists. `workspace-pane-header` draws terminal headers. `workspace-chrome-settings` and `workspace-settings` open menus and settings. `studio-workspace-status` draws the footer.
- `files-material` serves the tree and the `search`, `tabs`, `preview`, and `studio-settings` modes. It publishes the repository model used by `studio-changes`, which serves the Changes tree, its `preview` mode, and confirmation and file menus. Both use `shared` state scoped to the active workspace. They use `exec` for Git and ripgrep, `watchFolder` for local updates, and `run` for pane, tab and layout commands.
- The layout uses the standard Herdr `files`, `pane`, and `workspace-chrome` icons and the built-in Picker, Menu, Worktree, machine-add and Confirm overlays. `layouts/violet-studio.svg` is the in-app layout preview, `preview.png` is the Gallery screenshot, and `themes/` contains the nine palettes. Material Icon Theme assets are under `mods/files-material/icons/`.

## Watch out

- Copy the custom mods together with the layout and themes. Changes uses shared repository state published by Files. Keep the Herdr stock mods installed for their icons and dialogs. The optional `keys.json` is a merge snippet.
- Git and ripgrep run on the workspace machine. Native Windows uses Git for Windows and PowerShell for file listing. `rg` is resolved from `PATH`. Windows was exercised for this release. macOS, Linux, and remote machines were not exercised in the release profile.
- Repository discovery and change status use separate refresh paths. Saved repository lists can require a manual refresh when you add a checkout. Long lines in Split view scroll horizontally. Binary changes do not support line staging.

## Done when

- The layout and both default palettes appear in Settings, and the additional themes can be selected from `themes/`.
- On a workspace with two Git checkouts, the repository strip shows both and the footer hides the branch. The Changes header follows the selected repository.
- The change tree shows staged and unstaged paths in their directories. A text diff renders in Split and Unified, and file and line actions update the index on a test repository.
- The layout and all custom mod folders load in Herdr, and the release folder can be published with the GitHub `herdr-layout` topic.
