// De onde vem a foto com outra altura quando a aba aberta pelo app se fecha, e o que devolve a altura certa.
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(path.resolve("testes/app-casos/.feature-video-studio/package.json"));
const { chromium } = require("playwright");
const tam = (b64) => { const b = Buffer.from(b64, "base64"); let i = 2; while (i < b.length) { const m = b[i + 1], n = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc2) return `${b.readUInt16BE(i + 7)}x${b.readUInt16BE(i + 5)}`; i += 2 + n; } return "?"; };
const PAGINA = `<body style="margin:0;background:#eee"><button id=a onclick="window.open('about:blank')">abrir</button><button id=b onclick="window.open('about:blank','x','width=700,height=500')">janela</button><div style="height:300px"></div></body>`;
async function foto(cdp) { const s = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 94, fromSurface: true, captureBeyondViewport: false, optimizeForSpeed: true }); return tam(s.data); }
async function estado(page, cdp) {
  const w = await cdp.send("Browser.getWindowForTarget").catch((e) => ({ bounds: e.message.slice(0, 60) }));
  return `${await foto(cdp)} dentro ${await page.evaluate(() => `${innerWidth}x${innerHeight} fora ${outerWidth}x${outerHeight} dpr ${devicePixelRatio}`)} janela ${JSON.stringify(w.bounds)}`;
}
for (const botao of ["#a", "#b"]) for (const conserto of ["nada", "viewport", "janela", "emular"]) {
  const browser = await chromium.launch({ channel: "chromium", args: ["--lang=pt-BR", "--force-device-scale-factor=1.25", "--disable-lcd-text"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.25 });
  const page = await context.newPage(); await page.setContent(PAGINA);
  let cdp = await context.newCDPSession(page); console.log(`TESTE ${botao} ${conserto} | antes: ${await estado(page, cdp)}`);
  const [p] = await Promise.all([context.waitForEvent("page"), page.click(botao)]);
  await p.setViewportSize({ width: 1280, height: 720 }); const c2 = await context.newCDPSession(p); console.log(`   aba aberta: ${await estado(p, c2)}`);
  console.log(`   a de trás, com a aba aberta: ${await foto(cdp).catch((e) => e.message.slice(0, 60))}`);
  await p.evaluate(() => window.close()).catch(() => undefined); await new Promise((r) => setTimeout(r, 300));
  cdp = await context.newCDPSession(page); console.log(`   voltou: ${await estado(page, cdp)}`);
  const t = Date.now();
  if (conserto === "viewport") { await page.setViewportSize({ width: 1280, height: 719 }); await page.setViewportSize({ width: 1280, height: 720 }); }
  if (conserto === "janela") { const w = await cdp.send("Browser.getWindowForTarget"); await cdp.send("Browser.setWindowBounds", { windowId: w.windowId, bounds: { width: 1280, height: 720 } }).catch((e) => console.log("   erro:", e.message.slice(0, 90))); }
  if (conserto === "emular") await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1.25, mobile: false });
  console.log(`   ${conserto} (${Date.now() - t} ms): ${await estado(page, cdp)}`); const t2 = Date.now(); for (let i = 0; i < 10; i++) await foto(cdp); console.log(`   10 fotos em ${Date.now() - t2} ms; depois ${await estado(page, cdp)}`);
  await browser.close();
}
