import { createPlural, type Texts } from "./texts.ts";

const plural = createPlural("de");
const elements = (count: number) =>
  `${count} ${plural(count, "Element", "Elemente")}`;

const BUSY =
  "Es läuft noch ein anderer Vorgang. Warte, bis er fertig ist, und versuche es dann noch einmal.";
const STALE =
  "Diese Liste ist nicht mehr aktuell. Scanne neu und wähle dann noch einmal aus.";
const EMPTY_IN_FINDER =
  "Leere ihn im Finder mit Umschalt-Befehl-Rückschritt (⇧⌘⌫).";
const GRANT_ACCESS =
  "Erlaube Deadweight den Festplattenvollzugriff in den Systemeinstellungen, öffne die App neu, falls macOS das verlangt, und scanne dann noch einmal.";

export const de: Texts = {
  header: {
    disk: "Datenvolume",
    freeOf: "frei von",
    diskFailed: "Nicht lesbar. Scanne neu.",
    firstScan: "Scan starten",
    scanAgain: "Neu scannen",
    scanning: "Scannt …",
    progress: (finished, total) => `${finished} von ${total} Kategorien fertig`,
    demo: "Demo mit erfundenen Daten",
  },
  welcome:
    "Der Scan misst nur, und ohne deinen Klick wird nichts verschoben. macOS fragt dabei vielleicht nach Zugriff auf Schreibtisch, Dokumente und Downloads. Lehnst du ab, bleiben diese Ordner außen vor.",
  categories: {
    caches: {
      name: "App-Caches",
      hint: "~/Library/Caches – das meiste bauen Apps neu auf. Was mehr als ein Cache sein kann, ist nicht vorausgewählt.",
    },
    logs: {
      name: "Logs",
      hint: "~/Library/Logs – Protokolle und Absturzberichte",
    },
    xcode: {
      name: "Xcode",
      hint: "DerivedData, Simulator-Caches, Device Support – Letzterer kommt nur zurück, wenn ein Gerät mit dieser Version angeschlossen wird",
    },
    dev: {
      name: "Entwickler-Caches",
      hint: "npm, pnpm, Yarn, Bun, Gradle, CocoaPods, ~/.cache",
    },
    modules: {
      name: "Alte node_modules",
      hint: "Paketordner seit über 30 Tagen unverändert – danach ist ein neues Install nötig",
    },
    downloads: {
      name: "Alte Downloads",
      hint: "In ~/Downloads, seit über 90 Tagen unverändert",
    },
    large: {
      name: "Große Dateien",
      hint: "Einzelne Dateien über 500 MB im Benutzerordner",
    },
  },
  risk: { safe: "meist unkritisch", check: "vorher prüfen" },
  category: {
    selectAll: (name) => `${name} komplett auswählen`,
    measuring: "misst …",
    waiting: "Noch nicht gescannt.",
    empty: "leer",
    nothingFound: "Nichts gefunden.",
    nothingLeft: "Nichts mehr übrig.",
    upTo: "bis zu",
    locked: "gesperrt",
    failed: "Fehler",
    partial: "teilweise durchsucht",
    lockedDetail: (path) =>
      `macOS lässt Deadweight ${path} nicht lesen. ${GRANT_ACCESS}`,
    failedDetail: (path) =>
      `Beim Messen von ${path} ist etwas schiefgegangen. Scanne neu, um es noch einmal zu versuchen.`,
    partialDetail: (count) =>
      `${plural(count, "Dieser Ordner ließ sich nicht lesen und fehlt", "Diese Ordner ließen sich nicht lesen und fehlen")} im Ergebnis. Falls macOS den Zugriff verweigert hat: ${GRANT_ACCESS}`,
    openPrivacySettings: "Festplattenvollzugriff öffnen",
  },
  item: {
    incomplete: "Mindestgröße: Ein Teil des Inhalts ließ sich nicht lesen.",
    reveal: "Im Finder zeigen",
    revealNamed: (name) => `${name} im Finder zeigen`,
    notMoved: {
      missing:
        "Nicht verschoben: Es liegt nicht mehr an diesem Ort. Ein neuer Scan räumt den Eintrag weg.",
      changed:
        "Nicht verschoben: Es wurde seit dem Scan ersetzt oder lässt sich nicht mehr prüfen. Scanne neu und sieh es dir noch einmal an.",
      symlink:
        "Nicht verschoben: Hier liegt jetzt nur noch ein Verweis auf einen anderen Ort. Sieh im Finder nach.",
      "outside-root":
        "Nicht verschoben: Der Ordner darüber führt jetzt an einen anderen Ort. Sieh im Finder nach und scanne neu.",
      "not-old":
        "Nicht verschoben: Es gilt nicht mehr als alt, oder das ließ sich nicht prüfen. Scanne neu und sieh es dir noch einmal an.",
      "unknown-item":
        "Nicht verschoben: Der Eintrag gehört nicht zum letzten Scan. Scanne neu.",
      "trash-failed":
        "Nicht verschoben: macOS hat es abgelehnt. Beende Apps, die es noch benutzen, oder verschiebe es im Finder.",
    },
  },
  selection: {
    none: "Nichts ausgewählt",
    count: (count, size) => `${elements(count)} ausgewählt · bis zu ${size}`,
    moving: (count) => `Verschiebe ${elements(count)} …`,
    emptying: "Leere den Papierkorb …",
    scanFirst: "Scanne zuerst, um etwas auswählen zu können.",
    pickSomething: "Setze ein Häkchen, um etwas in den Papierkorb zu legen.",
    recoverable:
      "Ausgewähltes landet im Papierkorb und lässt sich von dort zurückholen.",
    trash: "In den Papierkorb legen",
    emptyTrash: "Papierkorb leeren",
  },
  trashDialog: {
    title: (count) => `${elements(count)} in den Papierkorb legen?`,
    items: elements,
    text: (size, incomplete) =>
      `Das sind bis zu ${size}. ${incomplete ? "Einige Größen sind Mindestwerte, es kann also auch mehr sein. " : ""}Der Speicher wird erst frei, wenn du den Papierkorb leerst. Bis dahin kannst du alles zurückholen.`,
  },
  emptyDialog: {
    title: "Papierkorb endgültig leeren?",
    text: "Alles im Papierkorb wird gelöscht, auch was nicht von Deadweight stammt. Es lässt sich danach nicht wiederherstellen.",
    confirm: "Endgültig löschen",
  },
  cancel: "Abbrechen",
  result: {
    scanned: (count, size) =>
      count === 0
        ? "Scan fertig. Nichts gefunden."
        : `Scan fertig. ${elements(count)} gefunden, bis zu ${size}.`,
    allLocked: `Der Scan konnte nichts lesen. ${GRANT_ACCESS}`,
    scanFailed:
      "Der Scan ist fehlgeschlagen. Scanne neu, um es noch einmal zu versuchen.",
    moved: (count, size) =>
      `${elements(count)} (bis zu ${size}) in den Papierkorb gelegt.`,
    freeSpace: "Leere den Papierkorb, um den Speicher freizugeben.",
    notMoved: (count) =>
      `${elements(count)} nicht verschoben. Der Grund steht in der Liste.`,
    emptied: "Papierkorb geleert.",
  },
  errors: {
    startScan: { busy: BUSY },
    trashItems: {
      busy: BUSY,
      "stale-scan": STALE,
      "invalid-input":
        "Diese Auswahl ließ sich nicht verarbeiten. Wähle weniger Elemente auf einmal aus oder scanne neu.",
    },
    trashInterrupted:
      "Das Verschieben wurde unterbrochen. Einiges liegt vielleicht schon im Papierkorb. Scanne neu, um zu sehen, was noch da ist.",
    revealItem: {
      "stale-scan": STALE,
      "unknown-item":
        "Dieses Element gehört nicht mehr zum letzten Scan. Scanne neu.",
      "invalid-input":
        "Dieses Element ließ sich nicht im Finder zeigen. Scanne neu und versuche es noch einmal.",
    },
    emptyTrash: {
      busy: BUSY,
      "automation-denied": `Deadweight darf den Finder nicht steuern, deshalb ist der Papierkorb noch voll. Erlaube es in den Systemeinstellungen unter Datenschutz & Sicherheit > Automation. Oder: ${EMPTY_IN_FINDER}`,
      "nothing-visible":
        "Der Finder hat einen Fehler gemeldet, zeigt aber nichts im Papierkorb. Vielleicht war er schon leer. Sieh im Finder nach.",
      failed: `Der Papierkorb ließ sich nicht leeren. ${EMPTY_IN_FINDER}`,
    },
    openPrivacySettings: {
      failed:
        "Die Systemeinstellungen ließen sich nicht öffnen. Du findest den Festplattenvollzugriff dort unter Datenschutz & Sicherheit.",
    },
    unexpected:
      "Das hat nicht geklappt. Versuche es noch einmal oder starte Deadweight neu.",
  },
};
