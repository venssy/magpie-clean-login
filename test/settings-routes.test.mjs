// The /api/settings routes, with the settings store against a tmpdir. No
// browser is started and nothing leaves the machine.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TOKEN_HEADER, startServer } from "../lib/server.mjs";

const tmp = mkdtempSync(join(tmpdir(), "clean-login-settings-routes-"));
let service;
let token;

beforeAll(async () => {
  service = await startServer({
    port: 0,
    env: {
      ...process.env,
      MAGPIE_CLEAN_LOGIN_DATA: join(tmp, "data"),
      MAGPIE_CONFIG_DIR: join(tmp, "config"),
      NODE_ENV: "test",
    },
    dataDir: join(tmp, "data"),
    pluginScanner: {
      get: () => ({ available: false, providers: [], scanned: false, stale: false, scanning: false, error: null }),
      warm: () => {},
    },
    client: { auth: { set: async () => {} } },
  });
  const html = await (await fetch(`http://127.0.0.1:${service.port}/`)).text();
  token = /name="clean-login-token" content="([0-9a-f]+)"/.exec(html)?.[1];
  if (!token) throw new Error("page token missing");
});

afterAll(async () => {
  await service.close().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
});

const base = () => `http://127.0.0.1:${service.port}`;
const api = (path, method = "GET", body) =>
  fetch(`${base()}${path}`, {
    method,
    headers: {
      [TOKEN_HEADER]: token,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test("GET /api/settings returns the default engine", async () => {
  const response = await api("/api/settings");
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data).toEqual({ browserEngine: "camoufox" });
});

test("PUT /api/settings persists a cloakbrowser choice", async () => {
  const response = await api("/api/settings", "PUT", { browserEngine: "cloakbrowser" });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ browserEngine: "cloakbrowser" });

  const reread = await (await api("/api/settings")).json();
  expect(reread).toEqual({ browserEngine: "cloakbrowser" });
});

test("PUT /api/settings rejects an unknown engine with 400", async () => {
  const response = await api("/api/settings", "PUT", { browserEngine: "webkit" });
  expect(response.status).toBe(400);
  const data = await response.json();
  expect(data.error).toBe("invalid_engine");

  // The stored choice survives the rejected patch.
  const reread = await (await api("/api/settings")).json();
  expect(reread).toEqual({ browserEngine: "cloakbrowser" });
});

test("other methods on /api/settings are refused", async () => {
  const response = await api("/api/settings", "POST", {});
  expect(response.status).toBe(405);
});
