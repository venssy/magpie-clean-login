import { randomUUID } from "node:crypto";
import { chmod, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "./atomic-file.mjs";

// One small persisted-settings file next to the other plugin state
// (proxies.json, assets…). Unlike the env switch (MAGPIE_BROWSER_ENGINE),
// this is readable and writable from the plugin's own page, so a hosted
// magpie user never needs container-level environment changes.

const SETTINGS_FILE_NAME = "settings.json";

export const BROWSER_ENGINES = ["camoufox", "cloakbrowser"];

function normalizeEngine(value) {
  const engine = String(value || "")
    .trim()
    .toLowerCase();
  return BROWSER_ENGINES.includes(engine) ? engine : "camoufox";
}

async function writeSettings(file, settings) {
  await writeFileAtomic(file, `${JSON.stringify(settings, null, 2)}\n`, {
    mode: 0o600,
    dirMode: 0o700,
  });
  try {
    await chmod(join(file, ".."), 0o700);
  } catch {
    // Not every filesystem implements POSIX modes; the file still lives in
    // the plugin's private data directory.
  }
}

// A tiny key/value store with two shapes of access:
// `get()` for the API surface (public field names),
// `envOverrides()` for the launcher seam (an env-shaped record so
// `openSignInBrowser` can keep reading process.env untouched).
export function createSettingsStore({ dataDir }) {
  const file = join(dataDir, SETTINGS_FILE_NAME);
  let settings = { version: 1, browserEngine: "camoufox" };
  let loaded = false;
  let chain = Promise.resolve();

  async function ensureLoaded() {
    if (loaded) return;
    try {
      const parsed = JSON.parse(await readFile(file, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        settings = {
          version: 1,
          browserEngine: normalizeEngine(parsed.browserEngine),
        };
      }
    } catch {
      // A missing file keeps the defaults; a corrupt one falls back to them
      // too — the env switch still applies, so no launch is ever blocked.
    }
    loaded = true;
  }

  function run(work) {
    const next = chain.then(async () => {
      await ensureLoaded();
      return work();
    });
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  return {
    file,
    get: () =>
      run(() => ({
        browserEngine: settings.browserEngine,
      })),
    // Accepts a partial patch; unknown fields are ignored, so a newer page
    // talking to an older service can never smuggle state onto disk.
    update: (patch) =>
      run(async () => {
        if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
          const error = new Error("A settings update must be a JSON object.");
          error.code = "invalid_settings";
          error.status = 400;
          throw error;
        }
        if (
          patch.browserEngine !== undefined &&
          !BROWSER_ENGINES.includes(String(patch.browserEngine).trim().toLowerCase())
        ) {
          const error = new Error(`browserEngine must be one of: ${BROWSER_ENGINES.join(", ")}.`);
          error.code = "invalid_engine";
          error.status = 400;
          throw error;
        }
        const next = { ...settings };
        if (patch.browserEngine !== undefined) {
          next.browserEngine = normalizeEngine(patch.browserEngine);
        }
        await writeSettings(file, next);
        settings = next;
        return { browserEngine: settings.browserEngine };
      }),
    // The launcher reads env-shaped records. The persisted choice wins over
    // the ambient MAGPIE_BROWSER_ENGINE: the page is the explicit act, the
    // env var the operator default. When the persisted choice is camoufox
    // (the default), the env var keeps its original meaning.
    envOverrides: () =>
      run(() => {
        const chosen = settings.browserEngine;
        if (chosen === "cloakbrowser") return { MAGPIE_BROWSER_ENGINE: "cloakbrowser" };
        return { MAGPIE_BROWSER_ENGINE: "" };
      }),
  };
}
