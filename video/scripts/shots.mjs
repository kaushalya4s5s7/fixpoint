// Captures the proof screenshots used in the video: HashScan pages of real testnet transactions and the live app.
// Drives headless Chrome over the DevTools protocol (Node's built-in WebSocket), rejects HashScan's cookie banner,
// and writes 1920x1080 PNGs to public/shots. Usage: node scripts/shots.mjs
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = new URL("../public/shots/", import.meta.url).pathname;
const PORT = 9333;

const SHOTS = [
  ["hs-injection-msg", "https://hashscan.io/testnet/transaction/1796548149.106796872", "Message"],
  ["hs-rate44-msg", "https://hashscan.io/testnet/transaction/1796549712.610038848", "Message"],
  ["hs-injection", "https://hashscan.io/testnet/transaction/1796548149.106796872"],
  ["hs-rate44", "https://hashscan.io/testnet/transaction/1796549712.610038848"],
  ["hs-stalerate", "https://hashscan.io/testnet/transaction/1796550336.047419104"],
  ["hs-allowance", "https://hashscan.io/testnet/transaction/0.0.11758810-1796548395-261237690"],
  ["hs-sign", "https://hashscan.io/testnet/transaction/1796551964.234691829"],
  ["hs-open", "https://hashscan.io/testnet/transaction/1796552028.351480091"],
  ["hs-topic", "https://hashscan.io/testnet/topic/0.0.11758816"],
  ["hs-contract", "https://hashscan.io/testnet/contract/0x6a631671F08db5D6537aC6f4f39ECd4BF89842a7"],
  ["landing", "https://fixpoint-beige.vercel.app/"],
  ["desk", "https://fixpoint-beige.vercel.app/desk"],
  ["replay", "https://fixpoint-beige.vercel.app/replay"],
];

mkdirSync(OUT, { recursive: true });
const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${PORT}`,
  "--window-size=1920,1080", `--user-data-dir=/private/tmp/claude-501/s/193247844412/scratchpad/chrome-shots`, "about:blank",
], { stdio: "ignore" });

try {
  let targets;
  for (let i = 0; i < 40; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(250); }
  }
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });

  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send("Page.enable");
  const only = process.argv[2];
  for (const [name, url, tab] of SHOTS) {
    if (only && !name.startsWith(only)) continue;
    await send("Page.navigate", { url });
    await sleep(url.includes("hashscan") ? 9000 : 7000);
    // Reject HashScan's cookie banner if it is up, then let the blur clear.
    await send("Runtime.evaluate", {
      expression: `(() => { const b = [...document.querySelectorAll('button')].find(b => /^\\s*reject\\s*$/i.test(b.textContent)); if (b) b.click(); return !!b; })()`,
    });
    await sleep(1500);
    if (tab) {
      await send("Runtime.evaluate", { expression: `[...document.querySelectorAll('button,a,[role=tab],li,span')].find(e => e.textContent.trim() === ${JSON.stringify(tab)})?.click()` });
      await sleep(2500);
    }
    const { result } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${OUT}${name}.png`, Buffer.from(result.data, "base64"));
    console.log("wrote", name);
  }
  ws.close();
} finally {
  chrome.kill();
}
