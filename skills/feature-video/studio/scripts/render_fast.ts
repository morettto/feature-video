/**
 * render_fast.ts - render Full HD rapido: uma camada PNG composta por estado (Playwright) + FFmpeg.
 *
 * Cenas demo: o FFmpeg compoe o video gravado sobre o fundo (um overlay de clip) e uma unica faixa
 * transparente com moldura, cabecalho, checklist, provas, capitulo e legendas; depois codifica H264.
 * Cenas intro/outro continuam no Remotion (sao curtas), renderizadas em paralelo e reencodificadas.
 *
 * Saida: out/feature-demo.mp4 (1920x1080, 30fps, H.264 CRF15, AAC 192k). Mesmo contrato do render Remotion.
 * Requer FFmpeg completo no PATH (ou FV_FFMPEG); sem ele, use FV_RENDER_ENGINE=remotion.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import {
  applyBrand,
  CHAPTER_SEC,
  chunkWords,
  LAYOUT,
  PROOF_ACTIONS,
  THEME,
  tint,
  type BoundingBox,
  type ManifestScene,
  type RenderManifest,
  type TelemetryAction,
  type TelemetryEvent,
  type WordTiming,
} from "../src/types";

const STUDIO_ROOT = path.resolve(__dirname, "..");
const TMP = path.join(STUDIO_ROOT, "tmp", "fast-render");
const PUBLIC_DIR = path.join(STUDIO_ROOT, "public");
const OUT = path.join(STUDIO_ROOT, "out", "feature-demo.mp4");
const MANIFEST = path.join(STUDIO_ROOT, "src", "manifest.json");
const FPS = 30;
const W = 1920;
const H = 1080;
const BW = LAYOUT.browser.contentWidth;
const BH = LAYOUT.browser.contentHeight;
const BX = LAYOUT.browser.x;
const BY = LAYOUT.browser.y;
const CHROME_H = LAYOUT.browser.chromeHeight;
const K = BW / 1280;
const KY = BH / 720;

const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

let FULL_FF: string | null = null;
/** FFmpeg completo (overlay/alphamerge/loop). O FFmpeg enxuto do Remotion nao tem esses filtros. */
function fullFfmpeg(): string {
  if (FULL_FF) return FULL_FF;
  for (const candidate of [process.env.FV_FFMPEG, "ffmpeg"].filter(Boolean) as string[]) {
    const r = spawnSync(candidate, ["-hide_banner", "-filters"], { encoding: "utf8", windowsHide: true });
    if (r.status === 0 && /\boverlay\b/.test(r.stdout || "") && /\balphamerge\b/.test(r.stdout || "") && /\bloop\b/.test(r.stdout || "")) {
      return (FULL_FF = candidate);
    }
  }
  throw new Error("FFmpeg completo nao encontrado (filtros overlay/alphamerge/loop). Instale o FFmpeg ou use FV_RENDER_ENGINE=remotion.");
}

function ffmpeg(args: string[]): void {
  const r = spawnSync(fullFfmpeg(), ["-nostdin", "-v", "error", "-y", ...args], { encoding: "utf8", windowsHide: true, maxBuffer: 128 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg falhou: ${(r.stderr || r.error?.message || "").trim().split(/\r?\n/).slice(-3).join(" | ")}`);
}

function ffmpegAsync(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(fullFfmpeg(), ["-nostdin", "-v", "error", "-y", ...args], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg falhou (${code}): ${err.trim().split(/\r?\n/).slice(-2).join(" | ")}`))));
  });
}

let DOC_CSS = "";
function fontsCss(): string {
  const file = path.join(STUDIO_ROOT, "node_modules", "@fontsource-variable", "inter", "files", "inter-latin-wght-normal.woff2");
  const b64 = fs.readFileSync(file).toString("base64");
  return `@font-face{font-family:"Inter Variable";font-weight:100 900;font-style:normal;src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
}
function doc(body: string, w = W, h = H): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><style>${DOC_CSS}
html,body{margin:0;padding:0;background:transparent;font-family:"Inter Variable",Inter,"Segoe UI",Roboto,Arial,sans-serif;-webkit-font-smoothing:antialiased}*{box-sizing:border-box}
</style></head><body style="width:${w}px;height:${h}px;overflow:hidden">${body}</body></html>`;
}

/* ------------------------------------------------------------------ */
/* Fragmentos HTML (mesmo visual dos componentes Remotion)             */
/* ------------------------------------------------------------------ */

function urlAt(timeline: { timeSec: number; url: string }[] | undefined, t: number, fallback: string): string {
  if (!timeline?.length) return fallback;
  let url = timeline[0].url;
  for (const mark of timeline) if (mark.timeSec <= t) url = mark.url;
  return url;
}
function displayUrl(url: string): { text: string; secure: boolean } {
  if (!url) return { text: "", secure: false };
  if (url.startsWith("file:")) return { text: `arquivo local / ${decodeURIComponent(url.split(/[\\/]/).pop() ?? "")}`, secure: false };
  return { text: url.replace(/^https?:\/\//, "").replace(/\/$/, ""), secure: url.startsWith("https://") };
}

function backdropHtml(): string {
  return doc(`<div style="position:absolute;inset:0;background:${THEME.bg}">
  <div style="position:absolute;inset:0;background:radial-gradient(1100px 720px at 14% 6%, ${tint(THEME.indigo, 0.24)}, transparent 62%),radial-gradient(900px 640px at 92% 98%, rgba(16,185,129,0.14), transparent 60%),radial-gradient(1400px 900px at 50% 50%, ${tint(THEME.violet, 0.06)}, transparent 70%)"></div>
  <div style="position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,0.032) 1px, transparent 1px),linear-gradient(90deg, rgba(255,255,255,0.032) 1px, transparent 1px);background-size:56px 56px;-webkit-mask-image:radial-gradient(ellipse at 50% 40%, black 30%, transparent 78%);mask-image:radial-gradient(ellipse at 50% 40%, black 30%, transparent 78%)"></div>
</div>`);
}
function maskHtml(): string {
  return doc(`<div style="position:absolute;inset:0;background:#fff;border-radius:0 0 18px 18px"></div>`, BW, BH);
}

function chromeFrag(url: string, elapsedSec: number, positioned = true): string {
  const { text, secure } = displayUrl(url);
  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const ss = String(Math.floor(elapsedSec % 60)).padStart(2, "0");
  const mono = `font-family:"JetBrains Mono","SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace`;
  const nav = (d: string) => `<svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="${d}" stroke="#64748B" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `<div style="position:absolute;left:${positioned ? BX : 0}px;top:${positioned ? BY : 0}px;width:${BW}px;height:${CHROME_H}px;display:flex;align-items:center;gap:16px;padding:0 18px;background:linear-gradient(180deg,#161C2F 0%,#121829 100%);border-bottom:1px solid rgba(255,255,255,0.06);border-radius:18px 18px 0 0">
    <div style="display:flex;gap:8px"><span style="width:13px;height:13px;border-radius:99px;background:#FF5F57;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.25)"></span><span style="width:13px;height:13px;border-radius:99px;background:#FEBC2E;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.25)"></span><span style="width:13px;height:13px;border-radius:99px;background:#28C840;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.25)"></span></div>
    <div style="display:flex;gap:6px;margin-left:6px">${nav("M12 4.5L6.5 10l5.5 5.5")}${nav("M8 4.5l5.5 5.5L8 15.5")}${nav("M15.5 10a5.5 5.5 0 1 1-1.6-3.9M15.5 4v3.5H12")}</div>
    <div style="flex:1;height:30px;border-radius:9px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.05);display:flex;align-items:center;gap:10px;padding:0 14px;min-width:0">
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" style="flex-shrink:0">${secure ? `<path d="M4 6V4.5a3 3 0 0 1 6 0V6M3 6h8v6H3z" stroke="${THEME.emeraldLight}" stroke-width="1.4" stroke-linejoin="round"/>` : `<circle cx="7" cy="7" r="5.5" stroke="#94A3B8" stroke-width="1.4"/>`}</svg>
      <span style="font-size:16px;color:#CBD5E1;${mono};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(text)}</span>
    </div>
    <div style="display:flex;align-items:center;gap:8px;font-size:15px;font-weight:700;color:#FCA5A5;letter-spacing:0.06em"><span style="width:10px;height:10px;border-radius:99px;background:${THEME.red};box-shadow:0 0 10px ${THEME.red};display:inline-block"></span>REC<span style="color:${THEME.textMuted};font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:0">${mm}:${ss}</span></div>
  </div>`;
}

function borderFrag(): string {
  return `<div style="position:absolute;left:${BX}px;top:${BY}px;width:${BW}px;height:${BH + CHROME_H}px;border-radius:18px;border:1px solid rgba(255,255,255,0.10);box-shadow:0 50px 120px rgba(0,0,0,0.55),0 0 0 1px ${tint(THEME.indigo, 0.1)},0 0 90px ${tint(THEME.indigo, 0.14)};background:transparent"></div>`;
}

function headerFrag(scene: ManifestScene, criterionId: string | undefined, opacity: number): string {
  return `<div style="position:absolute;left:${LAYOUT.header.x}px;top:${LAYOUT.header.y}px;height:${LAYOUT.header.height}px;display:flex;align-items:center;gap:14px;color:${THEME.text};opacity:${opacity.toFixed(3)}">
  ${criterionId ? `<span style="padding:5px 12px;border-radius:8px;background:${tint(THEME.indigo, 0.18)};border:1px solid ${tint(THEME.indigoLight, 0.4)};color:${THEME.indigoLight};font-size:16px;font-weight:800;letter-spacing:0.1em;text-transform:uppercase">${esc(criterionId)}</span>` : ""}
  <span style="font-size:25px;font-weight:700;letter-spacing:-0.01em">${esc(scene.title)}</span></div>`;
}

function lookForFrag(text: string, opacity: number, shift: number): string {
  return `<div style="position:absolute;right:${W - (BX + BW)}px;top:${LAYOUT.header.y + 2}px;height:${LAYOUT.header.height - 4}px;max-width:760px;display:flex;align-items:center;gap:10px;padding:0 16px;border-radius:10px;background:${tint(THEME.amber, 0.1)};border:1px solid ${tint(THEME.amber, 0.38)};color:#FDE68A;font-size:18px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:${opacity.toFixed(3)};transform:translateX(${shift.toFixed(1)}px)">
  <span style="font-weight:800;color:${THEME.amber};letter-spacing:0.06em;text-transform:uppercase;font-size:14px">Observe</span><span style="overflow:hidden;text-overflow:ellipsis">${esc(text)}</span></div>`;
}

interface HudItemView { id: string; label: string; status: "pending" | "active" | "done" }
function hudFrag(items: HudItemView[], opacity: number, tx: number): string {
  if (opacity <= 0.001) return "";
  const compact = items.length > 6;
  const dense = items.length > 8;
  const done = items.filter((i) => i.status === "done").length;
  const progress = items.length ? done / items.length : 0;
  const icon = (status: string) => {
    if (status === "done") return `<svg width="${dense ? 20 : 30}" height="${dense ? 20 : 30}" viewBox="0 0 30 30" style="flex-shrink:0"><circle cx="15" cy="15" r="14" fill="${THEME.emerald}"/><path d="M8.5 15.5l4.2 4.2 8.8-9.2" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    if (status === "active") return `<svg width="${dense ? 20 : 30}" height="${dense ? 20 : 30}" viewBox="0 0 30 30" style="flex-shrink:0;overflow:visible"><circle cx="15" cy="15" r="12.4" fill="none" stroke="${THEME.indigo}" stroke-width="2" opacity="0.45"/><circle cx="15" cy="15" r="13" fill="none" stroke="${THEME.indigoLight}" stroke-width="2" opacity="0.55"/><circle cx="15" cy="15" r="6" fill="${THEME.indigo}"/></svg>`;
    return `<svg width="${dense ? 20 : 30}" height="${dense ? 20 : 30}" viewBox="0 0 30 30" style="flex-shrink:0"><circle cx="15" cy="15" r="12.5" fill="none" stroke="#475569" stroke-width="2"/></svg>`;
  };
  const rows = items
    .map((item) => {
      const active = item.status === "active";
      const isDone = item.status === "done";
      return `<div style="display:flex;gap:${dense ? 10 : 14}px;align-items:flex-start;padding:${dense ? "4px 8px" : compact ? "9px 10px" : "12px 12px"};border-radius:14px;background:${active ? tint(THEME.indigo, 0.14) : isDone ? "rgba(16,185,129,0.06)" : "transparent"};border:1px solid ${active ? tint(THEME.indigoLight, 0.55) : "transparent"}">
        ${icon(item.status)}
        <div style="flex:1;min-width:0">
          <div style="font-size:${dense ? 10 : 12.5}px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${active ? THEME.indigoLight : isDone ? THEME.emeraldLight : THEME.textDim}">${esc(item.id)}${active ? " · validando agora" : isDone ? " · comprovado" : ""}</div>
          <div style="margin-top:${dense ? 2 : 4}px;font-size:${dense ? 14 : compact ? 17 : 19}px;line-height:1.28;font-weight:${active ? 650 : 500};color:${active ? THEME.text : isDone ? THEME.textMuted : "#7C8AA0"};display:-webkit-box;-webkit-line-clamp:${dense ? 2 : 3};-webkit-box-orient:vertical;overflow:hidden">${esc(item.label)}</div>
        </div>
      </div>`;
    })
    .join("");
  return `<div style="position:absolute;left:${LAYOUT.hud.x}px;top:${LAYOUT.hud.y}px;width:${LAYOUT.hud.width}px;background:${THEME.panel};border:1px solid ${THEME.panelBorder};border-radius:22px;padding:22px 18px 18px;box-shadow:0 30px 80px rgba(0,0,0,0.45),inset 0 1px 0 rgba(255,255,255,0.05);color:${THEME.text};opacity:${opacity.toFixed(3)};transform:translateX(${tx.toFixed(1)}px)">
    <div style="display:flex;align-items:baseline;justify-content:space-between;padding:0 6px"><div style="font-size:15px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${THEME.textMuted}">Critérios de aceite</div><div style="font-size:22px;font-weight:800;font-variant-numeric:tabular-nums;color:${done === items.length ? THEME.emeraldLight : THEME.text}">${done}/${items.length}</div></div>
    <div style="height:6px;border-radius:99px;background:rgba(255,255,255,0.08);margin:14px 6px 16px;overflow:hidden"><div style="height:100%;width:${progress * 100}%;border-radius:99px;background:linear-gradient(90deg,${THEME.indigo},${THEME.emerald})"></div></div>
    <div style="display:flex;flex-direction:column;gap:${dense ? 2 : compact ? 4 : 8}px">${rows}</div>
  </div>`;
}

const ACTION_COLORS: Partial<Record<TelemetryAction, string>> = {
  error_shown: THEME.red,
  success_shown: THEME.emerald,
  field_appeared: THEME.indigo,
  field_disappeared: THEME.amber,
  loading_start: THEME.amber,
  loading_end: THEME.indigo,
  highlight: THEME.violet,
};
function badgeIcon(action: TelemetryAction): string {
  const common = `width="22" height="22" viewBox="0 0 22 22" fill="none"`;
  if (action === "error_shown") return `<svg ${common}><circle cx="11" cy="11" r="10" fill="rgba(255,255,255,0.22)"/><path d="M11 6v6.2" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="11" cy="15.6" r="1.4" fill="#fff"/></svg>`;
  if (action === "success_shown" || action === "loading_end") return `<svg ${common}><circle cx="11" cy="11" r="10" fill="rgba(255,255,255,0.22)"/><path d="M6.5 11.3l3 3 6-6.4" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  if (action === "field_disappeared") return `<svg ${common}><circle cx="11" cy="11" r="10" fill="rgba(255,255,255,0.22)"/><path d="M6.5 11h9" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`;
  return `<svg ${common}><circle cx="11" cy="11" r="10" fill="rgba(255,255,255,0.22)"/><path d="M11 6.5v9M6.5 11h9" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`;
}
function proofFrag(ev: TelemetryEvent): string {
  const box = ev.box as BoundingBox;
  const color = ACTION_COLORS[ev.action] ?? THEME.indigo;
  const pad = 7;
  const left = BX + box.x * K - pad;
  const top = BY + CHROME_H + box.y * KY - pad;
  const w = box.width * K + pad * 2;
  const h = box.height * KY + pad * 2;
  const badgeH = 36;
  const estimatedW = ev.label.length * 10.6 + 58;
  const onBottom = top - badgeH / 2 < 6;
  const badgeTop = onBottom ? top + h - badgeH / 2 : top - badgeH / 2;
  const anchorLeft = left + w - 16 - estimatedW < 8;
  const placement = anchorLeft ? `left:${Math.max(8, left + 12)}px;top:${badgeTop}px` : `right:${Math.max(8, W - (left + w) + 16)}px;top:${badgeTop}px`;
  return `<div style="position:absolute;left:${left}px;top:${top}px;width:${w}px;height:${h}px;border-radius:12px;border:3px solid ${color};box-shadow:0 0 0 5px ${color}2E,0 0 28px ${color}77"></div>
     <div style="position:absolute;${placement};height:${badgeH}px;display:flex;align-items:center;gap:8px;white-space:nowrap;padding:0 15px 0 8px;border-radius:999px;background:${color};color:#fff;font-size:19px;font-weight:700;letter-spacing:-0.005em;box-shadow:0 10px 26px ${color}66,0 2px 6px rgba(0,0,0,0.25),0 0 0 2px rgba(255,255,255,0.9)">${badgeIcon(ev.action)}${esc(ev.label)}</div>`;
}

function chapterFrag(index: number, total: number, label: string, lookFor?: string, opacity = 1): string {
  const labelSize = label.length > 60 ? 46 : 56;
  return `<div style="position:absolute;left:${BX}px;top:${BY}px;width:${BW}px;height:${BH + CHROME_H}px;border-radius:18px;background:radial-gradient(circle at 50% 50%, ${tint(THEME.bg, 0.55)}, ${tint(THEME.bg, 0.82)});opacity:${opacity.toFixed(3)}"></div>
  <div style="position:absolute;left:${BX}px;top:0;width:${BW}px;height:${BY + CHROME_H + BH}px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:${THEME.text};padding:0 90px;opacity:${opacity.toFixed(3)}">
    <div style="display:inline-flex;align-items:center;gap:14px;font-size:20px;font-weight:800;letter-spacing:0.16em;text-transform:uppercase;color:${THEME.indigoLight}"><span style="width:40px;height:2px;background:${THEME.indigoLight};opacity:0.6"></span>Critério ${index} de ${total}<span style="width:40px;height:2px;background:${THEME.indigoLight};opacity:0.6"></span></div>
    <div style="margin-top:18px;font-size:${labelSize}px;font-weight:800;line-height:1.12;letter-spacing:-0.025em">${esc(label)}</div>
    ${lookFor ? `<div style="margin-top:26px;display:inline-flex;align-items:center;gap:12px;padding:12px 22px;border-radius:14px;background:${tint(THEME.amber, 0.12)};border:1px solid ${tint(THEME.amber, 0.45)};color:#FDE68A;font-size:24px;font-weight:600"><span style="font-weight:800;color:${THEME.amber}">O que observar:</span> ${esc(lookFor)}</div>` : ""}
    <div style="margin:30px auto 0;width:320px;height:4px;border-radius:4px;background:rgba(255,255,255,0.1);overflow:hidden"><div style="width:100%;height:100%;background:linear-gradient(90deg,${THEME.indigo},${THEME.emerald})"></div></div>
  </div>`;
}

function captionFrag(words: WordTiming[], activeIndex: number, bottom: number = LAYOUT.captions.bottom): string {
  const spans = words
    .map((w, i) => {
      const isActive = i === activeIndex;
      const spoken = activeIndex === -2 || (activeIndex >= 0 && i < activeIndex);
      const color = isActive ? THEME.emeraldLight : spoken ? THEME.text : "rgba(248,250,252,0.42)";
      const extra = isActive ? "transform:scale(1.03);text-shadow:0 0 22px rgba(52,211,153,0.55);" : "";
      return `<span style="display:inline-block;margin:0 0.07em;color:${color};${extra}">${esc(w.word)}</span>`;
    })
    .join(" ");
  return `<div style="position:absolute;left:0;right:0;bottom:${bottom}px;display:flex;justify-content:center"><div style="max-width:${LAYOUT.captions.demoMaxWidth}px;background:rgba(7,10,19,0.84);border:1px solid ${THEME.panelBorder};border-radius:18px;padding:13px 30px 15px;box-shadow:0 14px 44px rgba(0,0,0,0.5);font-size:40px;font-weight:650;line-height:1.25;letter-spacing:-0.01em;text-align:center">${spans}</div></div>`;
}

/* ------------------------------------------------------------------ */
/* Rasterizador (Playwright + CDP, PNG com alfa)                        */
/* ------------------------------------------------------------------ */

interface RasterJob { out: string; html: string; w: number; h: number }
interface StateJob { out: string; inner: string }

class Rasterizer {
  private browsers: Browser[] = [];
  private pages: { browser: Browser; ctx: BrowserContext; page: Page; cdp: any }[] = [];
  private queue: { job: StateJob; resolve: () => void; reject: (e: unknown) => void }[] = [];
  private workersStarted = false;
  private stopped = false;

  async open(count: number): Promise<void> {
    // Um navegador por pagina: o Chromium serializa screenshots dentro do mesmo processo;
    // processos separados rasterizam em paralelo de verdade.
    for (let i = 0; i < count; i++) {
      const browser = await chromium.launch({ headless: true });
      const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
      this.browsers.push(browser);
      this.pages.push({ browser, ctx, page, cdp });
    }
  }

  async close(): Promise<void> {
    this.stopped = true;
    await Promise.all(this.browsers.map((b) => b.close().catch(() => undefined)));
  }

  async renderHtml(jobs: RasterJob[]): Promise<void> {
    let next = 0;
    const worker = async (p: { page: Page; cdp: any }) => {
      for (;;) {
        const i = next++;
        if (i >= jobs.length) return;
        const job = jobs[i];
        await p.page.setViewportSize({ width: job.w, height: job.h });
        await p.page.setContent(job.html, { waitUntil: "load" });
        await p.page.evaluate(() => (document as any).fonts.ready);
        const r = await p.cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        await fs.promises.writeFile(job.out, Buffer.from(r.data, "base64"));
      }
    };
    await Promise.all(this.pages.slice(0, Math.min(this.pages.length, jobs.length)).map(worker));
  }

  /** Prepara todas as paginas com o mesmo template e inicia os workers da fila de estados. */
  async prepareStates(templateHtml: string): Promise<void> {
    await Promise.all(
      this.pages.map(async (p) => {
        await p.page.setViewportSize({ width: W, height: H });
        await p.page.setContent(templateHtml, { waitUntil: "load" });
        // o template nao tem texto: forca carregar a Inter em todos os pesos antes do primeiro screenshot
        await p.page.evaluate(async () => {
          const sample = "Ação validação ÁÉÍÓÚ ãõç 0123";
          await Promise.all(["400", "500", "600", "650", "700", "800"].map((w) => (document as any).fonts.load(`${w} 40px "Inter Variable"`, sample)));
          await (document as any).fonts.ready;
        });
      }),
    );
    if (this.workersStarted) return;
    this.workersStarted = true;
    const run = async (p: { page: Page; cdp: any }) => {
      while (!this.stopped) {
        const item = this.queue.shift();
        if (!item) {
          await new Promise((r) => setTimeout(r, 8));
          continue;
        }
        try {
          await p.page.evaluate((html) => {
            const el = document.getElementById("root");
            if (el) el.innerHTML = html;
          }, item.job.inner);
          const r = await p.cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
          await fs.promises.writeFile(item.job.out, Buffer.from(r.data, "base64"));
          item.resolve();
        } catch (err) {
          item.reject(err);
        }
      }
    };
    for (const p of this.pages) void run(p);
  }

  /** Fila global: paginas de qualquer cena podem renderizar estados em paralelo. */
  renderStates(jobs: StateJob[]): Promise<void> {
    return Promise.all(jobs.map((job) => new Promise<void>((resolve, reject) => this.queue.push({ job, resolve, reject })))).then(() => undefined);
  }
}

/* ------------------------------------------------------------------ */
/* Tempo: estados da cena                                               */
/* ------------------------------------------------------------------ */

interface CaptionState { start: number; end: number; active: number; words: WordTiming[] }
function captionStates(scene: ManifestScene, dur: number): CaptionState[] {
  const chunks = chunkWords(scene.words, 6);
  const out: CaptionState[] = [];
  for (let j = 0; j < chunks.length; j++) {
    const c = chunks[j];
    const next = chunks[j + 1];
    const lingerUntil = next ? Math.min(next.startMs, c.endMs + 900) : c.endMs + 900;
    const t0 = Math.max(0, c.startMs / 1000 - 0.08);
    const tEnd = Math.min(dur, next ? next.startMs / 1000 - 0.08 : (lingerUntil + 180) / 1000);
    if (tEnd <= t0) continue;
    const marks = new Set<number>([t0, tEnd]);
    for (const w of c.words) {
      if (w.startMs / 1000 > t0 && w.startMs / 1000 < tEnd) marks.add(w.startMs / 1000);
      const after = w.endMs / 1000 + 0.25;
      if (after > t0 && after < tEnd) marks.add(after);
    }
    const times = [...marks].sort((a, b) => a - b);
    for (let k = 0; k + 1 < times.length; k++) {
      const a = times[k];
      const b = times[k + 1];
      if (b - a < 0.015) continue;
      const mid = (a + b) / 2;
      let active = -1;
      for (let i = 0; i < c.words.length; i++) if (c.words[i].startMs / 1000 <= mid) active = i;
      if (active >= 0 && mid > c.words[active].endMs / 1000 + 0.25) active = -2;
      const prev = out[out.length - 1];
      if (prev && prev.words === c.words && prev.active === active && Math.abs(prev.end - a) < 0.002) prev.end = b;
      else out.push({ start: a, end: b, active, words: c.words });
    }
  }
  return out;
}

interface CriterionTimeline { id: string; label: string; startFrame: number; doneFrame: number }
function computeCriterionTimelines(m: RenderManifest, starts: number[]): CriterionTimeline[] {
  return m.acceptanceCriteria.map((c) => {
    const indexes = m.scenes.map((s, i) => (s.type === "demo" && s.criterionId === c.id ? i : -1)).filter((i) => i >= 0);
    if (indexes.length === 0) return { ...c, startFrame: Infinity, doneFrame: Infinity };
    const lastIndex = indexes[indexes.length - 1];
    const lastScene = m.scenes[lastIndex];
    const latestSafe = lastScene.durationInFrames - m.transitionFrames - 2;
    const proofs = lastScene.telemetry.filter((e) => PROOF_ACTIONS.includes(e.action));
    const doneLocal = proofs.length ? Math.min(latestSafe, Math.round((Math.max(...proofs.map((e) => e.timeSec)) + 0.6) * m.fps)) : latestSafe - 6;
    return { ...c, startFrame: starts[indexes[0]], doneFrame: starts[lastIndex] + Math.max(1, doneLocal) };
  });
}

interface SceneCtx {
  manifest: RenderManifest;
  scene: ManifestScene;
  index: number;
  starts: number[];
  totalFrames: number;
  timelines: CriterionTimeline[];
}

async function buildSceneVideo(ctx: SceneCtx, raster: Rasterizer, capRaster: Rasterizer, assets: string): Promise<string> {
  const { manifest, scene, index, starts, timelines } = ctx;
  const D = scene.durationInFrames;
  const dur = D / FPS;
  const dir = path.join(assets, scene.id);
  fs.mkdirSync(dir, { recursive: true });
  const png = (name: string) => path.join(dir, name);
  const criterion = manifest.acceptanceCriteria.find((c) => c.id === scene.criterionId);
  const globalStart = starts[index];
  const demoIndexes = manifest.scenes.map((s, i) => (s.type === "demo" ? i : -1)).filter((i) => i >= 0);
  const hudStart = starts[demoIndexes[0]];
  const lastDemo = demoIndexes[demoIndexes.length - 1];
  const hudEnd = starts[lastDemo] + manifest.scenes[lastDemo].durationInFrames;
  const lookDelay = (scene.chapter ? Math.round(CHAPTER_SEC * FPS) - 6 : 10) / FPS;
  const chapterDur = scene.chapter ? Math.min(dur, CHAPTER_SEC) : 0;

  const proofs = scene.telemetry.filter((e) => e.box && PROOF_ACTIONS.includes(e.action));
  const changes = [...scene.telemetry.map((e) => e.timeSec), ...(scene.urlTimeline ?? []).map((u) => u.timeSec)];
  const proofRanges = proofs
    .map((ev) => ({ ev, from: ev.timeSec, to: Math.min(dur, ev.timeSec + 4, ...changes.filter((c) => c > ev.timeSec + 0.01)) }))
    .filter((p) => p.to > p.from + 0.02);
  const caps = captionStates(scene, dur);

  const marks = new Set<number>([0, dur]);
  for (let sec = 1; sec < Math.ceil(dur); sec++) marks.add(sec);
  for (const u of scene.urlTimeline ?? []) if (u.timeSec > 0 && u.timeSec < dur) marks.add(u.timeSec);
  for (const p of proofRanges) {
    marks.add(p.from);
    marks.add(p.to);
  }
  for (const t of timelines) {
    for (const f of [t.startFrame, t.doneFrame]) {
      const local = (f - globalStart) / FPS;
      if (local > 0 && local < dur) marks.add(local);
    }
  }
  for (const g of [hudStart, hudStart + 14, hudStart + 22, hudEnd - 14, hudEnd]) {
    const local = (g - globalStart) / FPS;
    if (local > 0 && local < dur) marks.add(local);
  }
  if (lookDelay > 0 && lookDelay < dur) marks.add(lookDelay);
  if (lookDelay + 0.533 < dur) marks.add(lookDelay + 0.533);
  marks.add(0.4);
  if (chapterDur > 0 && chapterDur < dur) marks.add(chapterDur);
  const times = [...marks].filter((t) => t >= 0 && t <= dur).sort((a, b) => a - b);

  interface StateDef { start: number; end: number; key: string; inner: string }
  const states: StateDef[] = [];
  for (let i = 0; i + 1 < times.length; i++) {
    const a = times[i];
    const b = times[i + 1];
    if (b - a < 0.001) continue;
    const mid = (a + b) / 2;
    const gf = globalStart + mid * FPS;
    const url = urlAt(scene.urlTimeline, mid, manifest.appUrl ?? "");
    const sec = Math.floor(mid);
    const hudVisible = gf >= hudStart && gf <= hudEnd;
    const hudOpacity = hudVisible ? Math.max(0, Math.min(1, Math.min((gf - hudStart) / 14, (hudEnd - gf) / 14))) : 0;
    const slideP = Math.max(0, Math.min(1, (gf - hudStart) / 22));
    const hudTx = (1 - (1 - Math.pow(1 - slideP, 2))) * 36;
    const items: HudItemView[] = timelines.map((t) => ({ id: t.id, label: t.label, status: gf >= t.doneFrame ? "done" : gf >= t.startFrame ? "active" : "pending" }));
    const headerOpacity = Math.max(0, Math.min(1, mid / 0.4));
    const lookP = Math.max(0, Math.min(1, (mid - lookDelay) / 0.533));
    const lookOpacity = mid >= lookDelay ? lookP : 0;
    const lookShift = (1 - (1 - Math.pow(1 - lookP, 2))) * 16;
    const activeProofs = proofRanges.map((p, pi) => (mid >= p.from && mid < p.to ? pi : -1)).filter((x) => x >= 0);
    const inChapter = chapterDur > 0 && mid < chapterDur;
    const chapterOpacity = inChapter ? Math.max(0, Math.min(1, Math.min(mid / 0.18, (chapterDur - mid) / 0.22))) : 0;
    const key = [url, sec, Math.round(hudOpacity * 20), Math.round(hudTx), Math.round(headerOpacity * 10), Math.round(lookOpacity * 10), Math.round(lookShift), activeProofs.join(","), inChapter ? Math.round(chapterOpacity * 10) : 0].join("|");
    const frags: string[] = [];
    frags.push(chromeFrag(url, sec));
    frags.push(borderFrag());
    if (headerOpacity > 0.01) frags.push(headerFrag(scene, criterion?.id, headerOpacity));
    if (scene.lookFor && lookOpacity > 0.01) frags.push(lookForFrag(scene.lookFor, lookOpacity, lookShift));
    for (const pi of activeProofs) frags.push(proofFrag(proofRanges[pi].ev));
    if (inChapter && criterion) frags.push(chapterFrag(scene.chapter!.index, scene.chapter!.total, criterion.label, scene.lookFor, chapterOpacity));
    if (hudVisible && hudOpacity > 0.01) frags.push(hudFrag(items, hudOpacity, hudTx));
    const inner = frags.join("");
    const prev = states[states.length - 1];
    if (prev && prev.key === key) prev.end = b;
    else states.push({ start: a, end: b, key, inner });
  }

  const stateJobs = states.map((s, i) => ({ out: png(`ov_${String(i).padStart(3, "0")}.png`), inner: s.inner }));
  await raster.renderStates(stateJobs);
  const ffPath = (f: string) => f.split(path.sep).join("/").replace(/'/g, "'\\''");
  const lines = ["ffconcat version 1.0"];
  for (let i = 0; i < states.length; i++) {
    lines.push(`file '${ffPath(png(`ov_${String(i).padStart(3, "0")}.png`))}'`, `duration ${(states[i].end - states[i].start).toFixed(4)}`);
  }
  if (states.length) lines.push(`file '${ffPath(png(`ov_${String(states.length - 1).padStart(3, "0")}.png`))}'`);
  fs.writeFileSync(png("overlay.ffconcat"), lines.join("\n"));

  // legendas em faixa propria (1380x150), pequenas e rapidas de rasterizar
  const capJobs: { out: string; inner: string }[] = [];
  const transparentCap = png("transparent_cap.png");
  capJobs.push({ out: transparentCap, inner: `<div style="position:absolute;inset:0;background:transparent"></div>` });
  const capTrack: { file: string; dur: number }[] = [];
  let cursor = 0;
  for (let i = 0; i < caps.length; i++) {
    const c = caps[i];
    if (c.start > cursor + 0.02) capTrack.push({ file: transparentCap, dur: c.start - cursor });
    const out = png(`cap_${String(i).padStart(3, "0")}.png`);
    capJobs.push({ out, inner: captionFrag(c.words, c.active, 0) });
    capTrack.push({ file: out, dur: Math.max(0.03, c.end - Math.max(cursor, c.start)) });
    cursor = c.end;
  }
  if (cursor < dur - 0.02) capTrack.push({ file: transparentCap, dur: dur - cursor });
  if (capJobs.length > 1) await capRaster.renderStates(capJobs);
  const capLines = ["ffconcat version 1.0"];
  for (const it of capTrack) {
    if (it.dur <= 0.001) continue;
    capLines.push(`file '${ffPath(it.file)}'`, `duration ${it.dur.toFixed(4)}`);
  }
  const lastCap = [...capTrack].reverse().find((x) => x.dur > 0.001);
  if (lastCap) capLines.push(`file '${ffPath(lastCap.file)}'`);
  fs.writeFileSync(png("cap.ffconcat"), capLines.join("\n"));

  // clip com timeMap (pontos {out, src}; play linear entre pares e pausa quando out avanca sem src)
  const map: { out: number; src: number }[] = scene.timeMap ?? [{ out: 0, src: 0 }, { out: dur, src: dur }];
  const srcAt = (t: number) => {
    let s = map[0]?.src ?? 0;
    for (let i = 0; i + 1 < map.length; i += 2) {
      if (t >= map[i].out) s = Math.min(map[i].src + (t - map[i].out) * ((map[i + 1].src - map[i].src) / Math.max(1e-6, map[i + 1].out - map[i].out)), map[i + 1].src);
    }
    return s;
  };
  const clipFrames = Math.max(1, Math.round((scene.videoDurationSec ?? dur) * FPS));
  const clampF = (f: number) => Math.max(0, Math.min(clipFrames - 1, f));
  const boundsF = new Set<number>([0, D]);
  for (const p of map) {
    const f = Math.round(p.out * FPS);
    if (f > 0 && f < D) boundsF.add(f);
  }
  const btsF = [...boundsF].sort((a, b) => a - b);
  const pairs: { nOut: number; srcStart: number; srcEnd: number }[] = [];
  for (let i = 0; i + 1 < btsF.length; i++) {
    const aF = btsF[i];
    const bF = btsF[i + 1];
    if (bF <= aF) continue;
    const sA = clampF(Math.round(srcAt(aF / FPS) * FPS));
    const sB = clampF(Math.round(srcAt(bF / FPS) * FPS));
    pairs.push({ nOut: bF - aF, srcStart: sA, srcEnd: sB });
  }

  const inputs = ["-i", path.join(assets, "backdrop.png"), "-i", path.join(PUBLIC_DIR, scene.videoPublicPath ?? ""), "-i", path.join(assets, "mask.png"), "-f", "concat", "-safe", "0", "-i", png("overlay.ffconcat"), "-f", "concat", "-safe", "0", "-i", png("cap.ffconcat")];
  const filters: string[] = [];
  const segLabels: string[] = [];
  for (let s = 0; s < pairs.length; s++) {
    const seg = pairs[s];
    const label = `seg${s}`;
    if (seg.srcEnd <= seg.srcStart) {
      // pausa: congela exatamente o primeiro quadro do proximo trecho (sem voltar um quadro)
      filters.push(`[1:v]trim=start_frame=${seg.srcStart}:end_frame=${seg.srcStart + 1},setpts=PTS-STARTPTS,scale=${BW}:${BH}:flags=lanczos,loop=loop=-1:size=1:start=0,trim=end_frame=${seg.nOut},setpts=N/30/TB,fps=30[${label}]`);
    } else {
      filters.push(`[1:v]trim=start_frame=${seg.srcStart}:end_frame=${seg.srcEnd},setpts=PTS-STARTPTS,scale=${BW}:${BH}:flags=lanczos,fps=30,tpad=stop_mode=clone:stop=0.2,trim=end_frame=${seg.nOut},setpts=PTS-STARTPTS[${label}]`);
    }
    segLabels.push(`[${label}]`);
  }
  if (segLabels.length === 1) filters.push(`${segLabels[0]}null[cliptimed]`);
  else filters.push(`${segLabels.join("")}concat=n=${segLabels.length}:v=1:a=0,fps=30,trim=duration=${dur.toFixed(4)},setpts=PTS-STARTPTS[cliptimed]`);
  filters.push(`[cliptimed]format=rgba[cliprgba]`);
  filters.push(`[2:v]format=gray,loop=loop=-1:size=1:start=0,setpts=N/30/TB[maskg]`);
  filters.push(`[cliprgba][maskg]alphamerge[clipm]`);
  filters.push(`[0:v]format=rgba,loop=loop=-1:size=1:start=0,setpts=N/30/TB[bg]`);
  filters.push(`[bg][clipm]overlay=${BX}:${BY + CHROME_H}:format=auto[c1]`);
  filters.push(`[3:v]fps=30,format=rgba,trim=duration=${dur.toFixed(4)},setpts=PTS-STARTPTS[ov]`);
  filters.push(`[c1][ov]overlay=0:0:format=auto[c2]`);
  filters.push(`[4:v]fps=30,format=rgba,trim=duration=${dur.toFixed(4)},setpts=PTS-STARTPTS[cap]`);
  filters.push(`[c2][cap]overlay=${LAYOUT.captions.demoCenterX - 690}:${H - LAYOUT.captions.bottom - 150}:format=auto[c3]`);
  const gStart = globalStart / FPS;
  const totalSec = ctx.totalFrames / FPS;
  const accent = THEME.indigo.startsWith("#") ? `0x${THEME.indigo.slice(1)}` : "0x6366F1";
  filters.push(`[c3]drawbox=x=0:y=1076:w='max(2,(${gStart.toFixed(4)}+t)*iw/${totalSec.toFixed(4)})':h=4:color=${accent}:t=fill[out]`);
  const graph = png("filter.txt");
  fs.writeFileSync(graph, filters.join(";"));
  const outFile = png("scene.mp4");
  const x264Threads = Math.max(2, Math.min(6, Math.floor(os.cpus().length / Number(process.env.FV_FAST_WORKERS ?? 4))));
  await ffmpegAsync([
    ...inputs,
    "-/filter_complex", graph,
    "-map", "[out]",
    "-frames:v", String(D),
    "-r", "30",
    "-c:v", "libx264",
    "-threads", String(x264Threads),
    "-preset", "veryfast",
    "-crf", "15",
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    "-an",
    outFile,
  ]);
  return outFile;
}

/* ------------------------------------------------------------------ */
/* Audio PCM + intro/outro no Remotion                                 */
/* ------------------------------------------------------------------ */

async function renderScenePcm(scene: ManifestScene, outPcm: string): Promise<void> {
  const dur = scene.durationInFrames / FPS;
  const mp3 = path.join(PUBLIC_DIR, scene.audioPublicPath);
  const segs = scene.audioSegments;
  const args: string[] = ["-i", mp3];
  let filter: string;
  if (segs?.length) {
    const n = segs.length;
    filter = `[0:a]asplit=${n}${segs.map((_, i) => `[s${i}]`).join("")};`;
    segs.forEach((s, i) => {
      filter += `[s${i}]atrim=start=${s.fromSec.toFixed(4)}:end=${s.toSec.toFixed(4)},asetpts=PTS-STARTPTS,adelay=${Math.round(s.atSec * 1000)}:all=1[a${i}];`;
    });
    filter += `${segs.map((_, i) => `[a${i}]`).join("")}amix=inputs=${n}:normalize=0:duration=longest,apad=whole_dur=${dur.toFixed(4)},atrim=0:${dur.toFixed(4)},asetpts=PTS-STARTPTS[out]`;
  } else {
    filter = `[0:a]apad=whole_dur=${dur.toFixed(4)},atrim=0:${dur.toFixed(4)},asetpts=PTS-STARTPTS[out]`;
  }
  args.push("-filter_complex", filter, "-map", "[out]", "-f", "s16le", "-ar", "48000", "-ac", "1", outPcm);
  await ffmpegAsync(args);
  const want = Math.round(dur * 48000) * 2;
  const st = fs.statSync(outPcm);
  if (st.size > want) fs.truncateSync(outPcm, want);
  else if (st.size < want) fs.appendFileSync(outPcm, Buffer.alloc(want - st.size));
}

function canonicalizeVideo(input: string, output: string, seconds: number, startSec: number, gStart: number, totalSec: number, accent: string): void {
  const vf = `scale=1920:1080:flags=lanczos,format=yuv420p,drawbox=x=0:y=1076:w='max(2,(${(gStart + startSec).toFixed(4)}+t)*iw/${totalSec.toFixed(4)})':h=4:color=${accent}:t=fill`;
  ffmpeg(["-ss", startSec.toFixed(4), "-t", seconds.toFixed(4), "-i", input, "-an", "-r", "30", "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart", output]);
}

/* ------------------------------------------------------------------ */
/* Principal                                                           */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as RenderManifest;
  applyBrand(manifest.brand);
  DOC_CSS = fontsCss();
  fs.rmSync(TMP, { recursive: true, force: true });
  const assets = path.join(TMP, "layers");
  fs.mkdirSync(assets, { recursive: true });
  const segmentsDir = path.join(TMP, "segments");
  fs.mkdirSync(segmentsDir, { recursive: true });
  const t0 = Date.now();
  const log = (msg: string) => console.log(`[render-fast] ${msg}`);
  const starts: number[] = [];
  let acc = 0;
  for (const s of manifest.scenes) {
    starts.push(acc);
    acc += s.durationInFrames - manifest.transitionFrames;
  }
  const totalFrames = acc;
  const timelines = computeCriterionTimelines(manifest, starts);

  const raster = new Rasterizer();
  const rasterPages = Math.max(2, Math.min(8, Number(process.env.FV_RASTER_PAGES ?? 6)));
  await raster.open(rasterPages);
  const capRaster = new Rasterizer();
  await capRaster.open(2);
  try {
    await raster.renderHtml([
      { out: path.join(assets, "backdrop.png"), html: backdropHtml(), w: W, h: H },
      { out: path.join(assets, "mask.png"), html: maskHtml(), w: BW, h: BH },
    ]);
    await raster.prepareStates(doc(`<div id="root" style="position:absolute;inset:0"></div>`));
    await capRaster.prepareStates(doc(`<div id="root" style="position:absolute;inset:0"></div>`, 1380, 150));
    log(`assets globais em ${((Date.now() - t0) / 1000).toFixed(1)}s (${rasterPages} paginas)`);

    // intro/outro no Remotion rodam em paralelo com as cenas demo
    const special = manifest.scenes.map((scene, index) => ({ scene, index })).filter((x) => x.scene.type !== "demo");
    let specialFile: string | null = null;
    let specialPromise: Promise<number> | null = null;
    if (special.length) {
      const tempManifest = { ...manifest, scenes: special.map((x) => x.scene) };
      const manifestBackup = fs.readFileSync(MANIFEST, "utf8");
      fs.writeFileSync(MANIFEST, JSON.stringify(tempManifest, null, 2));
      let restored = false;
      const restore = () => {
        if (restored) return;
        restored = true;
        try {
          fs.writeFileSync(MANIFEST, manifestBackup);
        } catch {
          /* nada */
        }
      };
      process.on("exit", restore);
      specialFile = path.join(TMP, "special.mp4");
      const cli = path.join(STUDIO_ROOT, "node_modules", "@remotion", "cli", "remotion-cli.js");
      const target = specialFile;
      specialPromise = new Promise<number>((resolve) => {
        const child = spawn(process.execPath, [cli, "render", "src/index.ts", "FeatureDemo", target, "--codec=h264", "--muted", "--overwrite", "--concurrency=4"], {
          cwd: STUDIO_ROOT,
          stdio: ["ignore", "ignore", "ignore"],
          windowsHide: true,
        });
        child.on("error", () => resolve(1));
        child.on("close", (code) => {
          restore();
          resolve(code ?? 1);
        });
      });
    }

    const demo = manifest.scenes.map((scene, index) => ({ scene, index })).filter((x) => x.scene.type === "demo");
    const workers = Math.max(1, Number(process.env.FV_FAST_WORKERS ?? 4));
    const sceneFiles = new Map<number, string>();
    let next = 0;
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= demo.length) return;
        const { scene, index } = demo[i];
        const s0 = Date.now();
        const file = await buildSceneVideo({ manifest, scene, index, starts, totalFrames, timelines }, raster, capRaster, assets);
        sceneFiles.set(index, file);
        log(`cena ${scene.id} em ${((Date.now() - s0) / 1000).toFixed(1)}s`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(workers, demo.length) }, worker));
    log(`cenas demo em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (specialPromise) {
      const code = await specialPromise;
      if (code !== 0) throw new Error("Remotion falhou ao renderizar intro/outro");
      log(`intro/outro em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    }

    const audioDir = path.join(TMP, "audio");
    fs.mkdirSync(audioDir, { recursive: true });
    const pcmParts: string[] = [];
    for (let i = 0; i < manifest.scenes.length; i++) {
      const out = path.join(audioDir, `${String(i).padStart(3, "0")}.pcm`);
      await renderScenePcm(manifest.scenes[i], out);
      pcmParts.push(out);
    }
    const finalPcm = path.join(TMP, "audio.pcm");
    fs.writeFileSync(finalPcm, Buffer.concat(pcmParts.map((f) => fs.readFileSync(f))));
    log(`audio em ${((Date.now() - t0) / 1000).toFixed(1)}s`);

    const segFiles: string[] = [];
    let specialOffset = 0;
    for (let i = 0; i < manifest.scenes.length; i++) {
      const scene = manifest.scenes[i];
      let file: string;
      if (scene.type === "demo") {
        file = sceneFiles.get(i) as string;
      } else {
        file = path.join(segmentsDir, `${String(i).padStart(3, "0")}.mp4`);
        const dur = scene.durationInFrames / FPS;
        const gStart = starts[i] / FPS;
        const totalSec = totalFrames / FPS;
        const accent = THEME.indigo.startsWith("#") ? `0x${THEME.indigo.slice(1)}` : "0x6366F1";
        canonicalizeVideo(specialFile as string, file, dur, specialOffset / FPS, gStart, totalSec, accent);
        specialOffset += scene.durationInFrames;
      }
      segFiles.push(file);
    }

    const list = path.join(TMP, "list.txt");
    fs.writeFileSync(list, segFiles.map((f) => `file '${f.split(path.sep).join("/").replace(/'/g, "'\\''")}'`).join("\n"));
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    ffmpeg([
      "-f", "concat", "-safe", "0", "-i", list,
      "-f", "s16le", "-ar", "48000", "-ac", "1", "-i", finalPcm,
      "-map", "0:v:0", "-map", "1:a:0",
      "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "1",
      "-movflags", "+faststart", "-shortest", OUT,
    ]);
    log(`video final em ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${path.relative(STUDIO_ROOT, OUT)}`);
  } finally {
    await capRaster.close();
    await raster.close();
  }
}

main().catch((err) => {
  console.error(`[render-fast] ERRO: ${(err as Error).message}`);
  process.exit(1);
});
