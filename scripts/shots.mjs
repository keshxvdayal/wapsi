// Visual QA: signs in as the demo owner and screenshots pages at desktop and mobile widths.
// usage: node scripts/shots.mjs <outDir> [path ...]
import { chromium } from "playwright-core";
const out = process.argv[2];
const paths = process.argv.slice(3).length ? process.argv.slice(3) : ["/app", "/app/program", "/app/guests", "/app/campaigns", "/app/settings", "/counter"];
const WEB = process.env.WEB_URL ?? "http://localhost:3000";
const API = process.env.API_URL ?? "http://localhost:4000";
const email = process.env.EMAIL ?? "demo@wapsi.example";
import { readFileSync, writeFileSync } from "node:fs";
const cache = `${out}/.session-${email}`;
let token = null;
try {
  token = readFileSync(cache, "utf8");
  const me = await fetch(`${API}/v1/me`, { headers: { cookie: `wapsi_session=${token}` } });
  if (me.status !== 200) token = null;
} catch {}
if (!token) {
  const otp = await (await fetch(`${API}/v1/auth/otp/request`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) })).json();
  const v = await fetch(`${API}/v1/auth/otp/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, code: otp.devCode }) });
  token = v.headers.get("set-cookie").split(";")[0].split("=")[1];
  writeFileSync(cache, token);
}
const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
for (const [label, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  if (process.env.ONLY && process.env.ONLY !== label) continue;
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await ctx.addCookies([{ name: "wapsi_session", value: token, url: WEB }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  for (const p of paths) {
    await page.goto(WEB + p, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    const name = `${label}${p.replace(/\//g, "_") || "_root"}.png`;
    await page.screenshot({ path: `${out}/${name}`, fullPage: process.env.FULL !== "0" });
    console.log(name, errors.length ? `ERRORS: ${errors.splice(0).join(" | ").slice(0, 300)}` : "");
  }
  await ctx.close();
}
await browser.close();
