import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

// JavaScript rather than YAML because beforeBuild has to be a function. A path to
// a hook would be resolved against the workspace root, which electron-builder
// asks npm for, and npm redacts path segments that look like a UUID, as "***".
// In a checkout below such a folder the answer is a path that does not exist.

/** @type {import("electron-builder").Configuration} */
export default {
  appId: "io.github.mwawacek.deadweight",
  productName: "Deadweight",
  files: ["out/**/*", "package.json", "!out/*/.vite"],
  asar: true,
  // Returning false skips collecting node_modules, which would ask npm for the
  // workspace root too. So nothing from node_modules gets into the app: runtime
  // dependencies must stay bundled, see externalizeDeps in the Vite config.
  beforeBuild: () => Promise.resolve(false),
  // Before signing. electron-builder permits unencrypted loads from anywhere, for
  // its updater, and does so after extendInfo has been applied. Without the key,
  // macOS applies its strict defaults.
  afterPack: async ({ appOutDir }) => {
    await promisify(execFile)("/usr/libexec/PlistBuddy", [
      "-c",
      "Delete :NSAppTransportSecurity",
      join(appOutDir, "Deadweight.app/Contents/Info.plist"),
    ]);
  },
  directories: { buildResources: "build", output: "dist" },
  electronLanguages: ["en", "de"],
  extraResources: [
    // Translated permission prompts.
    { from: "build/lproj", to: "." },
    {
      from: "../../THIRD_PARTY_LICENSES.md",
      to: "licenses/THIRD_PARTY_LICENSES.md",
    },
  ],
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  },
  mac: {
    category: "public.app-category.utilities",
    icon: "build/icon.png",
    target: [{ target: "dmg", arch: "arm64" }],
    // Ad-hoc signature for local use. The hardened runtime would refuse to load
    // Electron's frameworks without a team ID, and only notarizing needs it.
    identity: "-",
    hardenedRuntime: false,
    gatekeeperAssess: false,
    notarize: false,
    extendInfo: {
      // Null removes a key. Electron's template explains access that this app
      // never asks for.
      NSAudioCaptureUsageDescription: null,
      NSBluetoothAlwaysUsageDescription: null,
      NSBluetoothPeripheralUsageDescription: null,
      NSCameraUsageDescription: null,
      NSMicrophoneUsageDescription: null,
      NSAppleEventsUsageDescription:
        "Deadweight asks Finder to empty the Trash when you tell it to.",
      NSDesktopFolderUsageDescription:
        "Deadweight looks through your Desktop folder for large files and unused project folders.",
      NSDocumentsFolderUsageDescription:
        "Deadweight looks through your Documents folder for large files and unused project folders.",
      NSDownloadsFolderUsageDescription:
        "Deadweight looks through your Downloads folder for old downloads and large files.",
    },
  },
  dmg: {
    // Only an auto-updater would read the block map.
    writeUpdateInfo: false,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: electron-builder fills it in.
    artifactName: "Deadweight-${version}-arm64.dmg",
  },
};
