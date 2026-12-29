import { afterAll, beforeAll, describe, test } from "bun:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSettingsStore } from "../lib/settings.mjs";

describe("createSettingsStore", () => {
  let dir;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "clean-login-settings-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("defaults to camoufox and persists a cloakbrowser choice", async () => {
    const store = createSettingsStore({ dataDir: dir });
    assert.deepEqual(await store.get(), { browserEngine: "camoufox" });
    assert.equal((await store.envOverrides()).MAGPIE_BROWSER_ENGINE, "");

    const updated = await store.update({ browserEngine: "cloakbrowser" });
    assert.deepEqual(updated, { browserEngine: "cloakbrowser" });

    // A fresh store instance reads the persisted file.
    const reread = createSettingsStore({ dataDir: dir });
    assert.deepEqual(await reread.get(), { browserEngine: "cloakbrowser" });
    assert.equal((await reread.envOverrides()).MAGPIE_BROWSER_ENGINE, "cloakbrowser");

    const file = await readFile(join(dir, "settings.json"), "utf8");
    assert.match(file, /"browserEngine": "cloakbrowser"/);
  });

  test("update rejects unknown engines without writing", async () => {
    const store = createSettingsStore({ dataDir: dir });
    await store.update({ browserEngine: "cloakbrowser" });
    let code = null;
    try {
      await store.update({ browserEngine: "webkit" });
    } catch (error) {
      code = error.code;
    }
    assert.equal(code, "invalid_engine");
    // The stored value is unchanged.
    const reread = createSettingsStore({ dataDir: dir });
    assert.deepEqual(await reread.get(), { browserEngine: "cloakbrowser" });
  });

  test("update rejects a non-object patch", async () => {
    const store = createSettingsStore({ dataDir: dir });
    for (const bad of [null, "cloakbrowser", 42, []]) {
      let code = null;
      try {
        await store.update(bad);
      } catch (error) {
        code = error.code;
      }
      assert.equal(code, "invalid_settings");
    }
  });

  test("a corrupt settings file falls back to defaults", async () => {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(dir, "settings.json"), "{not json", "utf8");
    const store = createSettingsStore({ dataDir: dir });
    assert.deepEqual(await store.get(), { browserEngine: "camoufox" });
    assert.equal((await store.envOverrides()).MAGPIE_BROWSER_ENGINE, "");
  });

  test("envOverrides with camoufox explicitly clears the env switch", async () => {
    const store = createSettingsStore({ dataDir: dir });
    await store.update({ browserEngine: "camoufox" });
    const overrides = await store.envOverrides();
    assert.equal(overrides.MAGPIE_BROWSER_ENGINE, "");
  });
});
