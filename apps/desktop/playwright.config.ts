import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  // CI uploads the HTML report if something fails.
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
});
