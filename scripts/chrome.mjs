// Runs a bundled script in headless Chrome and prints what it leaves in <pre id="result">.
// Used by the one check of this repository that needs a real WebGL 2 (npm run check:engine and
// check:engine:calls): the engine's own WebGL calls, on blank, thumbnail-size buffers, with the
// numbers real frames would give it.
//
// Chrome: the binary named by CHROME, else the headless shell Remotion downloads when you have run
// one of its commands in this folder (node_modules/.remotion), else Chrome or Chromium where they
// are usually installed. On a machine without a GPU it runs on software WebGL.
//
//   node scripts/chrome.mjs <bundle.js> [seconds to wait, 280 if not given; CHROME_TIMEOUT in ms overrides it]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const find = () => {
  if (process.env.CHROME) return process.env.CHROME;
  const base = "node_modules/.remotion/chrome-headless-shell";
  const dirs = (d) => (fs.existsSync(d) && fs.statSync(d).isDirectory() ? fs.readdirSync(d).map((n) => path.join(d, n)) : []);
  for (const a of dirs(base))
    for (const b of dirs(a)) {
      const exe = path.join(b, "chrome-headless-shell");
      if (fs.existsSync(exe)) return exe;
    }
  const usual = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"];
  const found = usual.find((exe) => fs.existsSync(exe));
  if (found) return found;
  throw new Error("No Chrome found: set CHROME to the path of a Chrome or Chromium binary.");
};
const port = 9400 + Math.floor(Math.random() * 300);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vhs-chrome-"));
const ch = spawn(find(), ["--headless", "--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = (code) => {
  try { ch.kill("SIGKILL"); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(code);
};
setTimeout(() => { console.log("Chrome did not answer in time."); done(2); }, Number(process.env.CHROME_TIMEOUT ?? (Number(process.argv[3]) > 0 ? Number(process.argv[3]) * 1000 : 280000)));
let targets = null;
for (let i = 0; i < 60 && !targets; i++) {
  await sleep(500);
  try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch {}
}
if (!targets) { console.log("Chrome did not start."); done(1); }
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const code = fs.readFileSync(process.argv[2], "utf8");
const res = await send("Runtime.evaluate", { expression: code + "\n;document.getElementById('result').textContent", returnByValue: true });
const text = res.result?.result?.value ?? JSON.stringify(res).slice(0, 3000);
console.log(text);
done(/FAIL|ERRORS|THROWN|WRONG|NO WEBGL2/.test(text) ? 1 : 0);
