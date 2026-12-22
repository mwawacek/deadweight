import { createPlural, type Texts } from "./texts.ts";

const plural = createPlural("en");
const items = (count: number) => `${count} ${plural(count, "item", "items")}`;

const BUSY =
  "Something else is still running. Wait until it has finished, then try again.";
const STALE = "This list is out of date. Scan again, then select anew.";
const EMPTY_IN_FINDER = "Empty it in Finder with Shift-Command-Delete (⇧⌘⌫).";
const GRANT_ACCESS =
  "Allow Full Disk Access for Deadweight in System Settings, reopen the app if macOS asks for it, then scan again.";

export const en: Texts = {
  header: {
    disk: "Data volume",
    freeOf: "free of",
    diskFailed: "Not readable. Scan again.",
    firstScan: "Start scan",
    scanAgain: "Scan again",
    scanning: "Scanning …",
    progress: (finished, total) => `${finished} of ${total} categories done`,
    demo: "Demo with invented data",
  },
  welcome:
    "The scan only measures, and nothing is moved without your click. macOS may ask for access to Desktop, Documents and Downloads. If you decline, these folders are left out.",
  categories: {
    caches: {
      name: "App caches",
      hint: "~/Library/Caches – apps rebuild most of it. What may hold more than a cache is not preselected.",
    },
    logs: {
      name: "Logs",
      hint: "~/Library/Logs – logs and crash reports",
    },
    xcode: {
      name: "Xcode",
      hint: "DerivedData, simulator caches, device support – the latter returns only when a device with that version is connected",
    },
    dev: {
      name: "Developer caches",
      hint: "npm, pnpm, Yarn, Bun, Gradle, CocoaPods, ~/.cache",
    },
    modules: {
      name: "Old node_modules",
      hint: "Package folder unchanged for over 30 days – needs a new install afterwards",
    },
    downloads: {
      name: "Old downloads",
      hint: "In ~/Downloads, unchanged for over 90 days",
    },
    large: {
      name: "Large files",
      hint: "Single files over 500 MB in your home folder",
    },
  },
  risk: { safe: "mostly safe", check: "check first" },
  category: {
    selectAll: (name) => `Select all of ${name}`,
    measuring: "measuring …",
    waiting: "Not scanned yet.",
    empty: "empty",
    nothingFound: "Nothing found.",
    nothingLeft: "Nothing left here.",
    upTo: "up to",
    locked: "locked",
    failed: "error",
    partial: "partly searched",
    lockedDetail: (path) =>
      `macOS does not let Deadweight read ${path}. ${GRANT_ACCESS}`,
    failedDetail: (path) =>
      `Something went wrong while measuring ${path}. Scan again to retry.`,
    partialDetail: (count) =>
      `${plural(count, "This folder could not be read and is", "These folders could not be read and are")} missing from the result. If macOS denied access: ${GRANT_ACCESS}`,
    openPrivacySettings: "Open Full Disk Access",
  },
  item: {
    incomplete: "Minimum size: part of the content could not be read.",
    reveal: "Show in Finder",
    revealNamed: (name) => `Show ${name} in Finder`,
    notMoved: {
      missing:
        "Not moved: it is no longer at this place. Another scan clears this entry.",
      changed:
        "Not moved: it was replaced since the scan or can no longer be checked. Scan again and take another look.",
      symlink:
        "Not moved: there is only a link to another place now. Have a look in Finder.",
      "outside-root":
        "Not moved: the folder above now leads to another place. Have a look in Finder and scan again.",
      "not-old":
        "Not moved: it no longer counts as old, or that could not be checked. Scan again and take another look.",
      "unknown-item":
        "Not moved: this entry is not part of the last scan. Scan again.",
      "trash-failed":
        "Not moved: macOS refused. Quit apps that still use it, or move it in Finder.",
    },
  },
  selection: {
    none: "Nothing selected",
    count: (count, size) => `${items(count)} selected · up to ${size}`,
    moving: (count) => `Moving ${items(count)} …`,
    emptying: "Emptying the Trash …",
    scanFirst: "Scan first to be able to select something.",
    pickSomething: "Tick a box to move something to the Trash.",
    recoverable:
      "What you select goes to the Trash and can be put back from there.",
    trash: "Move to Trash",
    emptyTrash: "Empty Trash",
  },
  trashDialog: {
    title: (count) => `Move ${items(count)} to the Trash?`,
    items,
    text: (size, incomplete) =>
      `That is up to ${size}. ${incomplete ? "Some sizes are minimums, so it may be more. " : ""}The space is only freed once you empty the Trash. Until then you can put everything back.`,
  },
  emptyDialog: {
    title: "Empty the Trash for good?",
    text: "Everything in the Trash is deleted, including what did not come from Deadweight. It cannot be restored afterwards.",
    confirm: "Delete permanently",
  },
  cancel: "Cancel",
  result: {
    scanned: (count, size) =>
      count === 0
        ? "Scan finished. Nothing found."
        : `Scan finished. Found ${items(count)}, up to ${size}.`,
    allLocked: `The scan could not read anything. ${GRANT_ACCESS}`,
    scanFailed: "The scan failed. Scan again to retry.",
    moved: (count, size) =>
      `Moved ${items(count)} (up to ${size}) to the Trash.`,
    freeSpace: "Empty the Trash to free the space.",
    notMoved: (count) =>
      `${items(count)} not moved. The list shows the reason.`,
    emptied: "The Trash is empty.",
  },
  errors: {
    startScan: { busy: BUSY },
    trashItems: {
      busy: BUSY,
      "stale-scan": STALE,
      "invalid-input":
        "This selection could not be processed. Select fewer items at once or scan again.",
    },
    trashInterrupted:
      "Moving was interrupted. Some items may already be in the Trash. Scan again to see what is left.",
    revealItem: {
      "stale-scan": STALE,
      "unknown-item":
        "This item is no longer part of the last scan. Scan again.",
      "invalid-input":
        "This item could not be shown in Finder. Scan again and retry.",
    },
    emptyTrash: {
      busy: BUSY,
      "automation-denied": `Deadweight is not allowed to control Finder, so the Trash is still full. Allow it in System Settings under Privacy & Security > Automation. Or: ${EMPTY_IN_FINDER}`,
      "nothing-visible":
        "Finder reported an error but shows nothing in the Trash. It may have been empty already. Have a look in Finder.",
      failed: `The Trash could not be emptied. ${EMPTY_IN_FINDER}`,
    },
    openPrivacySettings: {
      failed:
        "System Settings could not be opened. You will find Full Disk Access there under Privacy & Security.",
    },
    unexpected: "That did not work. Try again or restart Deadweight.",
  },
};
