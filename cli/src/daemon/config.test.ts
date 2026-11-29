import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The file holds the API key. Its mode is checked on POSIX only: Windows keeps no owner-only modes.
describe.skipIf(process.platform === "win32")("saveConfig keeps the API key to its owner", () => {
  let home: string;
  let previousUmask: number;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "haevn-config-test-"));
    vi.stubEnv("HOME", home);
    // A usual umask, so a file or directory made with default modes shows as 0644 or 0755.
    previousUmask = process.umask(0o022);
  });

  afterEach(() => {
    process.umask(previousUmask);
    vi.unstubAllEnvs();
    fs.rmSync(home, { recursive: true, force: true });
  });

  // config.ts reads os.homedir() once, when it loads, so it is loaded again under the temporary HOME.
  async function loadUnderHome() {
    vi.resetModules();
    const config = await import("./config.js");
    // Refuse to write anything if the module did not pick up the temporary home.
    if (config.HAEVN_DIR !== path.join(home, ".haevn")) {
      throw new Error(`config directory is ${config.HAEVN_DIR}, not under the test home`);
    }
    return config;
  }

  const modeOf = (file: string) => fs.statSync(file).mode & 0o777;

  it("writes a new config file 0600 in a 0700 directory", async () => {
    const config = await loadUnderHome();

    config.saveConfig({ port: 5517, apiKey: "test-key" });

    expect(modeOf(config.CONFIG_PATH)).toBe(0o600);
    expect(modeOf(config.HAEVN_DIR)).toBe(0o700);
  });

  it("tightens an existing 0644 file and its 0755 directory on save", async () => {
    const config = await loadUnderHome();
    fs.mkdirSync(config.HAEVN_DIR, { mode: 0o755 });
    fs.writeFileSync(config.CONFIG_PATH, JSON.stringify({ port: 5517, apiKey: "old-key" }));
    fs.chmodSync(config.CONFIG_PATH, 0o644);

    config.saveConfig({ apiKey: "new-key" });

    expect(modeOf(config.CONFIG_PATH)).toBe(0o600);
    expect(modeOf(config.HAEVN_DIR)).toBe(0o700);
    expect(config.loadConfig()).toEqual({ port: 5517, apiKey: "new-key" });
  });
});
