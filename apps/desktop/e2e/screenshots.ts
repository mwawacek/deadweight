import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron } from "@playwright/test";

// Takes the pictures for the README. They show the demo mode only, so that no
// real folder name ever gets into the repository.

const APP_DIR = join(import.meta.dirname, "..");
const TARGET = join(APP_DIR, "../../docs/screenshots");

async function takeScreenshots(colorScheme: "light" | "dark"): Promise<void> {
  const profile = await mkdtemp(join(tmpdir(), "deadweight-screenshots-"));
  try {
    const app = await electron.launch({
      args: [
        APP_DIR,
        `--user-data-dir=${profile}`,
        // The same picture on every display.
        "--force-device-scale-factor=2",
        "--force-color-profile=srgb",
      ],
      env: { ...process.env, DEADWEIGHT_DEMO: "1" },
      locale: "en-US",
      colorScheme,
    });
    try {
      const page = await app.firstWindow();
      const button = (name: string) => page.getByRole("button", { name });
      const save = (name: string) =>
        page.screenshot({
          path: join(TARGET, `${name}-${colorScheme}.png`),
          animations: "disabled",
        });

      await button("Start scan").click();
      await button("Scan again").waitFor();
      await button("App caches").click();
      await save("scan");
      await button("Move to Trash").click();
      await page.getByRole("dialog").waitFor();
      await save("confirm");
    } finally {
      await app.close();
    }
  } finally {
    await rm(profile, { recursive: true });
  }
}

await mkdir(TARGET, { recursive: true });
await takeScreenshots("light");
await takeScreenshots("dark");
