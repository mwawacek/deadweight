# Deadweight

[![CI](https://github.com/mwawacek/deadweight/actions/workflows/ci.yml/badge.svg)](https://github.com/mwawacek/deadweight/actions/workflows/ci.yml)

A macOS app that finds what takes up disk space and moves what you select to the
Trash. TypeScript, Electron, React.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/scan-dark.png">
  <img src="docs/screenshots/scan-light.png" width="980" alt="The app after a scan: categories with their sizes, the app caches opened, and a bar with the selection at the bottom">
</picture>

It looks at seven categories:

| Category         | What it finds                                         | Preselected                      |
| ---------------- | ----------------------------------------------------- | -------------------------------- |
| App caches       | Entries of `~/Library/Caches`                         | Yes, with exceptions (see below) |
| Logs             | Entries of `~/Library/Logs`                           | Yes                              |
| Xcode            | DerivedData, iOS device support, simulator caches     | Yes, except device support       |
| Developer caches | npm, pnpm, Yarn, Bun, Gradle, CocoaPods, `~/.cache`   | Yes, except pnpm and `~/.cache`  |
| Old node_modules | Folders in packages without a change for 30 days      | No                               |
| Old downloads    | Entries of `~/Downloads` without a change for 90 days | No                               |
| Large files      | Files over 500 MB in the home folder                  | No                               |

Some entries are listed but not preselected, as they may hold more than a cache.
Among the app caches these are `com.apple.*`, `JetBrains` and `Google` (JetBrains
IDEs and Android Studio keep their Local History there) and `pypoetry` (virtual
environments). The pnpm store can hold globally installed tools. Device support
returns only when a device with that version is connected.

The search for large files leaves out `~/Library`, `node_modules`, apps, photo
libraries and everything hidden. Items under 1 MiB are not shown, and most lists
end after the largest 20 to 50 items (see [Limits](#limits)).

The interface is in English and German and follows the system, as do light and
dark mode.

## Quick start

You need macOS on Apple silicon and Node 24 or newer.

```sh
git clone https://github.com/mwawacek/deadweight.git
cd deadweight
npm install
npm run demo # invented data, touches none of your files
npm run dev  # scans your home folder
```

`npm run dist` builds `apps/desktop/dist/Deadweight-<version>-arm64.dmg`.

### Opening a downloaded build

The app is signed ad hoc and not notarized by Apple, as that needs a paid
developer account. macOS therefore blocks a downloaded copy at first:

1. Open Deadweight once and dismiss the warning.
2. Go to System Settings > Privacy & Security.
3. Scroll down to the message about Deadweight and choose Open Anyway.

A copy you build yourself is not affected.

## How it is built

```mermaid
flowchart LR
  subgraph renderer["Renderer (sandboxed)"]
    ui["React interface"]
  end
  preload["Preload<br/>typed API"]
  subgraph main["Main process"]
    ipc["IPC<br/>checks sender and input"]
    session["Session<br/>last scan, ID to path"]
    platform["Platform<br/>Trash, Finder, disk usage"]
    demo["Demo<br/>in memory"]
  end
  core["packages/core<br/>scan, measure, verify"]
  disk[("Home folder")]

  ui -- "IDs only" --> preload --> ipc --> session
  session -- "scan, verify" --> core --> disk
  session -- "move, reveal, empty" --> platform
  session -. "demo mode" .-> demo
```

- `packages/core` decides what is found, how large it is and whether it may still
  be moved. It is plain Node code and knows nothing of Electron.
- `apps/desktop` is the Electron app. The main process holds the last scan, the
  preload script exposes eight functions, and the renderer shows the result.

[docs/architecture.md](docs/architecture.md) describes the parts in detail.

If you only want to read a few files:

- [`contract.ts`](apps/desktop/src/shared/contract.ts): the API between the
  processes, with every expected error as a typed value
- [`session.ts`](apps/desktop/src/main/session.ts): the only way from an ID to a
  path
- [`verify.ts`](packages/core/src/verify.ts): the check right before a move
- [`age.ts`](packages/core/src/age.ts): when something counts as old
- [`unpatched-fs.ts`](apps/desktop/unpatched-fs.ts): the build plugin behind the
  asar story below

## What protects your files

- **The renderer sends IDs, never paths.** The main process looks them up in the
  last scan. A new scan makes all earlier IDs invalid.
- **Every item is checked again right before it is moved.** It must have the same
  device and inode as in the scan, must not be a symlink, and must still lie in
  the folder its category may touch. Old downloads and `node_modules` must still
  be old. Otherwise the item stays, and the list says why.
- **Nothing is deleted directly.** Items go to the Trash through Electron's
  `shell.trashItem`. The app has no code that deletes files itself.
- **Emptying the Trash is a separate step** with its own warning. Finder does it,
  and it affects everything in the Trash, not only what came from Deadweight.
- **Scans stay in place.** They do not follow symlinks or enter other volumes.
- **The window is locked down.** Sandbox, context isolation, no Node, a content
  security policy that allows only the app's own files and no connections, no
  navigation and no new windows. The app makes no network requests.

A short gap remains between the check and the move, since macOS moves by path.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/confirm-dark.png">
  <img src="docs/screenshots/confirm-light.png" width="980" alt="The confirmation before items are moved to the Trash, with their number and size for each category">
</picture>

## Decisions

**A core without Electron.** The scan can be tested with real files in temporary
folders, without starting an app. The price is a second package and a mapping
from scan items to what the interface may see.

**The age of the project counts, not that of the folder.** `node_modules` often
stays the same for months while someone works on the project every day. So all
files outside `node_modules` are checked, including `.git` but not Finder's
`.DS_Store`, and the search stops at the first recent one. If anything cannot be
read, the folder is not offered. This costs more file system calls and misses
some old folders. "Project" means the folder around `node_modules`: in a monorepo
that is the single package, so an untouched package can be offered while others
are being worked on. A folder with globally installed tools can appear as well,
if it lies in a visible folder. That is why nothing here is preselected.

**Overlaps count once.** A large file in an old download would otherwise appear
twice and inflate the sum. The outer item wins, and for the same path the earlier
category. The three categories that can overlap are therefore shown together,
once the slowest of them is done.

**Archives have to look like files.** Electron patches Node's `fs` so that
`.asar` archives appear as folders. The scan would have measured them wrongly or
failed on them. Comparing the results with plain Node showed it. A Vite plugin now
gives the core Electron's unpatched `original-fs` at build time, and the build
fails if a core module finds another way to `fs`. The core itself still does not
know about Electron, and a test compares the sizes in the real app with `du`.

**The demo has no way to the system.** `npm run demo` replaces the scan, the Trash
and Finder with a version in memory. The module that connects the app to the real
disk is not loaded, and refuses to work if it were. The screenshots and all but
one of the end-to-end tests use this mode.

## Speed

Measured on an Apple silicon Mac: scanning a real home folder took about 50
seconds. 48 of them went into about 93 GB of developer caches, all other
categories took less than 3 seconds. App caches, logs, Xcode and developer caches
can each be used as soon as they are done. The other three appear together. The
interface never blocked for longer than 20 ms.

## Limits

- The space you get back can be less than shown. Files with several hard links
  count once per item, but not across items. APFS clones share their blocks, which
  the sizes do not reveal. Sums therefore say "up to".
- Only the largest items are shown: 40 app caches, 25 logs, 30 DerivedData and 20
  device support folders, 40 `node_modules`, 50 downloads and 40 large files.
  Developer caches have no such limit. Items under 1 MiB are left out.
- iCloud Drive is untested, both files that exist only as placeholders and what
  happens to synced files. Moving a synced file to the Trash may remove it from
  your other devices too.
- Moving something out of a project counts as a change to it. Its `node_modules`
  are then no longer offered for 30 days, unless you move them in the same step.
- Without access to a folder, the app cannot measure it. It says so and leads to
  the setting for Full Disk Access.
- Apple silicon only, and not notarized.

## Tests

```sh
npm run lint
npm run typecheck
npm test          # Vitest: core with real temporary files, main process, state
npm run test:e2e  # Playwright: the built app
```

No test touches the real home folder or the real Trash. The end-to-end tests run
in demo mode, except for the comparison with `du`, which scans a temporary home
folder. CI runs all of this on macOS.

`npm run screenshots` takes the pictures above from the demo mode.

## License

[MIT](LICENSE). The bundled packages and fonts are listed in
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
