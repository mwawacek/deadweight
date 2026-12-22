# Architecture

Two packages in one npm workspace:

| Part                        | Runs in               | Responsible for                          |
| --------------------------- | --------------------- | ---------------------------------------- |
| `packages/core`             | Node, no Electron     | Finding, measuring, comparing, verifying |
| `apps/desktop/src/main`     | Electron main process | Session, IPC, window, macOS              |
| `apps/desktop/src/preload`  | Sandboxed preload     | Handing the API to the page              |
| `apps/desktop/src/renderer` | Sandboxed renderer    | Interface in React                       |
| `apps/desktop/src/shared`   | Main and renderer     | The contract between the two             |

The core exports TypeScript source. There is no build step for it: the app bundles
it, and Vitest runs it directly. Its `types.ts` has no Node imports, so the
renderer can use the category IDs without pulling in the scan.

## A scan

`scan()` starts all seven categories at once and reports each as an event.

1. **Collect.** `collect.ts` lists the fixed folders. One table there holds their
   paths, how many entries are kept and what is preselected. `home-search.ts`
   walks the home folder for large files and, up to six levels deep, for
   `node_modules`. It leaves out `~/Library`, hidden entries, apps and photo
   libraries.
2. **Age.** `age.ts` drops projects and downloads that are still in use.
3. **Measure.** `measure.ts` adds up the allocated blocks, not the file lengths,
   so the result matches `du`. A hard link counts once per item. Items under 1 MiB
   are left out.
4. **Reconcile.** For the three categories that can overlap, `reconcile.ts`
   removes duplicates and then applies the maximum number of items. The order
   matters: a removed duplicate must not use up a place.

App caches, logs, Xcode and developer caches cannot overlap with each other or be
found by the searches, which skip `~/Library` and hidden folders. They are
reported as soon as they are done. Old `node_modules`, old downloads and large
files can overlap, so they are reconciled and reported together. An item never
disappears after it was shown.

All file system calls of a scan share one limit of 32 at a time (`limit.ts`).
Folders are walked depth first, which keeps the list of those still to visit
short. After an abort no new call starts, and running ones reject.

### Errors

- A missing folder counts as empty. A locked one is an error with a code if
  nothing else in its category could be read. Otherwise the result names it.
- A locked folder inside an item marks the size as a minimum.
- A search that could not read some folders names them.
- An unexpected exception while collecting fails its category, not the scan.
- Age is the exception to being lenient: what cannot be checked is not offered.

## From the interface to the Trash

```mermaid
sequenceDiagram
  participant R as Renderer
  participant I as IPC
  participant S as Session
  participant C as Core
  participant M as macOS

  R->>I: trashItems(scanId, itemIds)
  I->>I: check sender and shape
  I->>S: trashItems(scanId, itemIds)
  S->>S: is it the current scan?
  loop each item
    S->>S: look up the ID
    S->>C: verify(item, signal)
    C-->>S: ok, or a reason
    S->>M: shell.trashItem(path)
  end
  S-->>R: result for each item
```

`ipc.ts` accepts calls only from the top frame of the app's own origin and parses
the input with zod. This is the only place that checks its shape. `session.ts`
keeps the items of the last scan in a map. IDs are random, and a new scan starts
with an empty map.

`verifyItem` compares device and inode, resolves the path, checks that it lies in
the folder of its category, and then compares device and inode again. The second
comparison comes last to keep the gap before the move short. The gap cannot be
closed, because `shell.trashItem` takes a path.

For old downloads and `node_modules` it also applies the age rules of the scan
again, before the last comparison. Moving an item changes the date of the folder
around it, which would make an outer project look recent. Outer items are
therefore moved first.

One item that fails does not stop the others. If the window is closed, a check
that is still running ends and no further item is moved, not even one that has
just been verified.

Finder empties the Trash. What it reports if there is nothing to empty is not
documented, so an error never counts as success. If the Trash also shows no items,
the message says just that.

Expected errors are values, not exceptions. `Result<T, E>` lists the codes of each
function. The error messages are typed by the same codes, so a new code without a
text in both languages does not compile.

## Window and protocol

The page is served from `app://bundle/` by `protocol.ts`, which refuses paths
outside its folder and sets the content security policy:

```text
default-src 'none'; script-src 'self'; style-src 'self';
font-src 'self'; img-src 'self'; connect-src 'none'
```

In development the page comes from Vite, whose hot reloading needs a looser policy.
A packaged app ignores the address of a development server.

## Electron's fs and .asar files

Electron changes Node's `fs` so that an app can read its own archive. As a side
effect every `.asar` file looks like a folder. For a tool that measures files this
is wrong: sizes differ, and a file that only has that name causes an error. It
showed when the same scan ran in Electron and in plain Node.

Three fixes were possible:

- `process.noAsar` switches the change off for the whole process, including the app
  itself, which has to read its own archive.
- Importing `original-fs` in the core works, but ties the core to Electron.
- Replacing the import while bundling keeps both sides as they are.

`unpatched-fs.ts` does the last. In `packages/core/src` it turns `node:fs` into
`original-fs`. So that no patched call can slip in unnoticed, the build fails

- if a core module imports anything but `fs`, `crypto`, `path` or another core
  module,
- if it uses `getBuiltinModule`,
- if there was nothing to replace, for example after moving the folder.

`e2e/asar.spec.ts` starts the real app with a temporary home folder and compares
the sizes with `du`.

## Demo mode

`DEADWEIGHT_DEMO=1` selects another `Backend`: the same interface for scan, check
and platform, but with invented items in memory. Session, IPC and interface are the
real ones. `system.ts`, which connects to the disk and the Trash, is imported only
outside the demo and throws if called in it. The demo has its own profile folder.

## Packaging

electron-builder makes a DMG for Apple silicon. All dependencies are bundled by
Vite, so the archive holds only `out/` and `package.json`. Electron's fuses turn
off running the app as Node and Node's options and debugger flags. The app loads
its code only from the archive and checks its integrity.

`Info.plist` contains only the permission texts the app needs. Electron's texts for
camera, microphone and Bluetooth are removed, as is the exception for unencrypted
connections. The license texts of the bundled packages come from the build itself
and ship with the app.

A tag `v*` starts the release workflow. It compares the tag with the package
version, runs all checks, builds the DMG and creates a draft release. Only the last
job may write to the repository, and it runs no code from it.
