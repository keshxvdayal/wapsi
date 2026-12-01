/** Writes the OpenAPI spec generated from the route schemas to docs/openapi.json. */
import { writeFile } from "node:fs/promises";
import { createPool } from "@wapsi/db";
import { FakeProvider } from "@wapsi/messaging";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { LogNotifier, makeProviderFor } from "../src/deps.js";

const cfg = loadConfig();
const db = createPool(cfg.databaseUrl, 1);
const fake = new FakeProvider();
const app = await buildApp({ db, cfg, fakeProvider: fake, providerFor: makeProviderFor(cfg, fake), notifier: new LogNotifier(() => {}, false), enqueueCampaign: async () => {} });
await app.ready();
await writeFile(new URL("../../../docs/openapi.json", import.meta.url), JSON.stringify(app.swagger(), null, 2));
console.log(`wrote docs/openapi.json (${Object.keys((app.swagger() as { paths: object }).paths).length} paths)`);
await app.close();
await db.end();
