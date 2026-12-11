/**
 * playwright_helpers.ts - gravacao "humana" do app REAL + telemetria para a camera do Remotion.
 *
 * Uso tipico (script gerado pelo agente em tmp/record_feature.ts):
 *
 *   import { SceneRecorder, waitForHttp } from "../scripts/playwright_helpers";
 *
 *   const rec = new SceneRecorder();
 *   await rec.recordScene("ca-01", async ({ page }) => {
 *     await rec.goto("http://localhost:3000/checkout");
 *     await rec.humanClick(page.getByRole("button", { name: "Finalizar" }), "Enviar sem CPF");
 *     const erro = page.getByRole("alert").filter({ hasText: "CPF" });
 *     await rec.assertVisible(erro, { hasText: "CPF" });       // prova real antes de marcar
 *     await rec.markEvent(erro, "error_shown", "CPF obrigatorio");
 *   });
 *   await rec.close();
 *
 * Cada cena gera em tmp/raw/: <id>.mp4 (video), <id>.telemetry.json (TelemetryEvent[]) e <id>.meta.json.
 *
 * Qualidade: o layout e 1280x720 (coordenadas da telemetria), mas a tela e capturada em 1920x1080
 * (deviceScaleFactor 1.5) direto do compositor do Chromium (screencast JPEG q95) e codificada em
 * H.264 quase sem perda. Texto nitido mesmo com o zoom da camera.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type CDPSession,
  type LaunchOptions,
  type Locator,
  type Page,
} from "playwright";
import { mediaBinary } from "./media";
import { PROOF_ACTIONS, type BoundingBox, type SceneRecordingMeta, type TelemetryAction, type TelemetryEvent, type UrlMark } from "../src/types";

export const STUDIO_ROOT = path.resolve(__dirname, "..");
export const RAW_DIR = path.join(STUDIO_ROOT, "tmp", "raw");
export const VIEWPORT = { width: 1280, height: 720 } as const;
/** Pixels capturados por pixel de layout: 1280x720 -> 1920x1080 (Full HD nativo). */
export const CAPTURE_SCALE = 1.5;
export const CAPTURE = { width: VIEWPORT.width * CAPTURE_SCALE, height: VIEWPORT.height * CAPTURE_SCALE } as const;

/** Contexto padrao: layout 1280x720 (boundingBox() nessas coordenadas), pixels em 1920x1080. */
export const DEFAULT_CONTEXT_OPTIONS: BrowserContextOptions = {
  viewport: { ...VIEWPORT },
  deviceScaleFactor: CAPTURE_SCALE,
  locale: "pt-BR",
  bypassCSP: true, // o cursor visual injeta <style>; CSP restritiva bloquearia
};

/** Zoom sugerido por tipo de acao (o ZoomCamera ainda reduz o zoom se o elemento for grande). */
export const DEFAULT_ZOOM: Record<TelemetryAction, number> = {
  click: 1.2,
  type: 1.3,
  error_shown: 1.35,
  success_shown: 1.35,
  field_appeared: 1.3,
  field_disappeared: 1.0,
  loading_start: 1.25,
  loading_end: 1.3,
  highlight: 1.35,
};

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const round1 = (n: number) => Math.round(n * 10) / 10;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/* ------------------------------------------------------------------ */
/* Cursor visual + click ripple (injetado em toda pagina)              */
/* ------------------------------------------------------------------ */

// Mantido como string (e nao funcao) para nao sofrer transformacoes do tsx/esbuild
// que quebram codigo serializado para o navegador.
const CURSOR_INIT_SCRIPT = String.raw`(function () {
  try { if (window.top !== window) return; } catch (e) { return; }
  if (window.__fvCursorInstalled) return;
  window.__fvCursorInstalled = true;
  var KEY = "__fv_cursor_pos";
  var pos = null;
  try { var saved = window.sessionStorage.getItem(KEY); if (saved) pos = JSON.parse(saved); } catch (e) {}
  var CSS =
    "#__fv_cursor{position:fixed;left:0;top:0;width:32px;height:32px;pointer-events:none;z-index:2147483647;" +
    "transition:transform 80ms linear,opacity 150ms ease;will-change:transform;opacity:0}" +
    "#__fv_cursor svg{width:32px;height:32px;display:block;overflow:visible;" +
    "filter:drop-shadow(0 2px 3px rgba(0,0,0,.35));transform-origin:6px 4px;transition:transform 120ms ease}" +
    "#__fv_cursor.__fv_down svg{transform:scale(.82)}" +
    ".__fv_ripple{position:fixed;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;pointer-events:none;" +
    "z-index:2147483646;border:4px solid rgba(79,70,229,1);background:rgba(99,102,241,.28);" +
    "box-shadow:0 0 0 2px rgba(255,255,255,.85),0 0 18px rgba(124,58,237,.9);" +
    "animation:__fv_ripple 650ms cubic-bezier(.2,.7,.3,1) forwards}" +
    "@keyframes __fv_ripple{0%{transform:scale(.35);opacity:1}70%{opacity:.85}100%{transform:scale(2.6);opacity:0}}";
  var NS = "http://www.w3.org/2000/svg";
  var el = null;
  function build() {
    var r = document.documentElement;
    if (!r) return null;
    if (!document.getElementById("__fv_cursor_style")) {
      var st = document.createElement("style");
      st.id = "__fv_cursor_style";
      st.textContent = CSS;
      (document.head || r).appendChild(st);
    }
    var c = document.getElementById("__fv_cursor");
    if (!c) {
      c = document.createElement("div");
      c.id = "__fv_cursor";
      var svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 32 32");
      var p = document.createElementNS(NS, "path");
      p.setAttribute("d", "M6 3.5V25.2l5.4-5.2 3.6 8.1 3.8-1.7-3.6-8h7.4z");
      p.setAttribute("fill", "#FFFFFF");
      p.setAttribute("stroke", "#0B0F19");
      p.setAttribute("stroke-width", "1.8");
      p.setAttribute("stroke-linejoin", "round");
      svg.appendChild(p);
      c.appendChild(svg);
      r.appendChild(c);
    }
    el = c;
    if (pos) place(pos.x, pos.y);
    return c;
  }
  function place(x, y) {
    var c = el && el.isConnected ? el : build();
    if (!c) return;
    var hidden = c.style.opacity !== "1";
    if (hidden) c.style.transition = "none";
    c.style.transform = "translate(" + (x - 6) + "px," + (y - 3.5) + "px)";
    if (hidden) {
      void c.offsetWidth;
      c.style.opacity = "1";
      c.style.transition = "";
    }
  }
  window.addEventListener("mousemove", function (e) {
    pos = { x: e.clientX, y: e.clientY };
    place(pos.x, pos.y);
    try { window.sessionStorage.setItem(KEY, JSON.stringify(pos)); } catch (err) {}
  }, true);
  window.addEventListener("mousedown", function (e) {
    var c = el && el.isConnected ? el : build();
    if (c) c.classList.add("__fv_down");
    var r = document.documentElement;
    if (!r) return;
    var ring = document.createElement("div");
    ring.className = "__fv_ripple";
    ring.style.left = e.clientX + "px";
    ring.style.top = e.clientY + "px";
    r.appendChild(ring);
    setTimeout(function () { if (ring.parentNode) ring.parentNode.removeChild(ring); }, 750);
  }, true);
  window.addEventListener("mouseup", function () { if (el) el.classList.remove("__fv_down"); }, true);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { build(); }, { once: true });
  } else {
    build();
  }
})();`;

/** Injeta o cursor SVG + ripple de clique em todas as navegacoes da pagina. */
export async function injectVisualCursor(page: Page): Promise<void> {
  await page.addInitScript({ content: CURSOR_INIT_SCRIPT });
  await page.evaluate(CURSOR_INIT_SCRIPT).catch(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Utilitarios                                                         */
/* ------------------------------------------------------------------ */

/** Converte um caminho local (relativo ao estudio ou absoluto) em URL file:// valida em qualquer SO. */
export function fileUrl(filePath: string): string {
  return pathToFileURL(path.resolve(STUDIO_ROOT, filePath)).href;
}

/** Aguarda um servidor HTTP responder (status < 500). Retorna false se estourar o tempo. */
export async function waitForHttp(url: string, timeoutMs = 60_000): Promise<boolean> {
  // "localhost" pode resolver para IPv6 (::1) primeiro no Windows: testa tambem 127.0.0.1 e [::1].
  const candidates = [url];
  if (/\/\/localhost(?=[:/]|$)/i.test(url)) {
    candidates.push(url.replace(/\/\/localhost/i, "//127.0.0.1"), url.replace(/\/\/localhost/i, "//[::1]"));
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const candidate of candidates) {
      try {
        const res = await fetch(candidate, { redirect: "manual", signal: AbortSignal.timeout(4000) });
        if (res.status < 500) return true;
      } catch {
        // ainda subindo
      }
    }
    await sleep(1000);
  }
  return false;
}

function clampBox(box: BoundingBox | null): BoundingBox | null {
  if (!box) return null;
  const x1 = Math.max(0, box.x);
  const y1 = Math.max(0, box.y);
  const x2 = Math.min(VIEWPORT.width, box.x + box.width);
  const y2 = Math.min(VIEWPORT.height, box.y + box.height);
  if (x2 - x1 < 1 || y2 - y1 < 1) return null;
  return { x: round1(x1), y: round1(y1), width: round1(x2 - x1), height: round1(y2 - y1) };
}

async function safeBox(locator: Locator): Promise<BoundingBox | null> {
  return locator.boundingBox({ timeout: 1500 }).catch(() => null);
}

function isFullyInViewport(box: BoundingBox | null, margin = 48): boolean {
  if (!box) return false;
  return (
    box.y >= margin &&
    box.y + box.height <= VIEWPORT.height - margin &&
    box.x >= 0 &&
    box.x + box.width <= VIEWPORT.width
  );
}

/* ------------------------------------------------------------------ */
/* SceneRecorder                                                       */
/* ------------------------------------------------------------------ */

export interface SceneRecorderOptions {
  /** Padrao: headless (defina FV_HEADED=1 para ver o navegador). */
  headless?: boolean;
  rawDir?: string;
  launchOptions?: LaunchOptions;
  /** Mesclado ao contexto padrao (ex.: storageState de login, colorScheme, timezoneId). */
  contextOptions?: BrowserContextOptions;
  /** Passos do movimento suave do mouse (padrao 15). */
  moveSteps?: number;
}

export interface SceneResult {
  sceneId: string;
  videoPath: string;
  telemetryPath: string;
  metaPath: string;
  events: TelemetryEvent[];
}

export interface MarkEventOptions {
  /** Usa o boundingBox de outro elemento (ex.: o formulario quando o campo some). */
  boxFrom?: Locator;
  timeoutMs?: number;
  /** Tempo de leitura apos o evento (padrao 600ms). */
  holdMs?: number;
  /** Rola o elemento para dentro da tela se estiver fora (padrao true). */
  scrollIntoView?: boolean;
  /** Tira o print anotado deste evento de prova (padrao true). */
  print?: boolean;
}

/** Captura cada quadro pintado pelo Chromium (com o horario exato) e gera um MP4 CFR 30fps nitido. */
class Screencast {
  private frames: { file: string; t: number }[] = [];
  private writes: Promise<void>[] = [];
  private cdp: CDPSession | null = null;

  constructor(private readonly dir: string) {}

  async start(context: BrowserContext, page: Page): Promise<void> {
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    const cdp = await context.newCDPSession(page);
    this.cdp = cdp;
    cdp.on("Page.screencastFrame", (f) => {
      const file = path.join(this.dir, `${String(this.frames.length).padStart(6, "0")}.jpg`);
      this.frames.push({ file, t: f.metadata.timestamp ?? Date.now() / 1000 });
      this.writes.push(fs.promises.writeFile(file, Buffer.from(f.data, "base64")));
      cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => undefined);
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: CAPTURE.width, maxHeight: CAPTURE.height, everyNthFrame: 1 });
  }

  async stop(): Promise<void> {
    await this.cdp?.send("Page.stopScreencast").catch(() => undefined);
    await Promise.all(this.writes);
  }

  /** Cada quadro fica na tela ate o proximo (t0 = inicio da cena, como a telemetria). */
  encode(t0Sec: number, endSec: number, outFile: string): void {
    const frames = [...this.frames].sort((a, b) => a.t - b.t);
    if (!frames.length) throw new Error("o Chromium nao enviou nenhum quadro da tela");
    const esc = (f: string) => `file '${f.split(path.sep).join("/").replace(/'/g, "'\\''")}'`;
    const lines = ["ffconcat version 1.0"];
    frames.forEach((fr, i) => {
      const from = i === 0 ? t0Sec : Math.max(fr.t, t0Sec);
      const to = i + 1 < frames.length ? Math.max(frames[i + 1].t, t0Sec) : endSec;
      lines.push(esc(fr.file), `duration ${Math.max(0.001, to - from).toFixed(4)}`);
    });
    lines.push(esc(frames[frames.length - 1].file));
    const list = path.join(this.dir, "list.ffconcat");
    fs.writeFileSync(list, lines.join("\n"));
    const r = spawnSync(
      mediaBinary("ffmpeg"),
      ["-nostdin", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list,
        "-vf", `scale=${CAPTURE.width}:${CAPTURE.height}:flags=lanczos,format=yuv420p`, "-r", "30", "-fps_mode", "cfr", // o FFmpeg do Remotion nao tem o filtro fps
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-tune", "stillimage", "-movflags", "+faststart", outFile],
      { encoding: "utf8", windowsHide: true },
    );
    if (r.status !== 0) throw new Error(`ffmpeg falhou ao montar o video da cena: ${(r.stderr || r.error?.message || "").trim().split(/\r?\n/)[0]}`);
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  discard(): void {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}

export class SceneRecorder {
  readonly rawDir: string;
  browser: Browser | null = null;
  context: BrowserContext | null = null;
  page: Page | null = null;
  sceneId = "";
  startTime = 0;
  events: TelemetryEvent[] = [];
  private urlTimeline: UrlMark[] = [];
  private readyAtSec: number | null = null;
  private mouse = { x: 640, y: 420 };
  private cast: Screencast | null = null;
  private readonly opts: SceneRecorderOptions;

  constructor(opts: SceneRecorderOptions = {}) {
    this.opts = opts;
    this.rawDir = opts.rawDir ? path.resolve(opts.rawDir) : RAW_DIR;
  }

  /** Abre o Chromium (uma vez). FV_CHROMIUM_EXECUTABLE / FV_BROWSER_CHANNEL permitem usar outro binario. */
  async launch(): Promise<Browser> {
    if (this.browser) return this.browser;
    const headless = this.opts.headless ?? process.env.FV_HEADED !== "1";
    this.browser = await chromium.launch({
      headless,
      executablePath: process.env.FV_CHROMIUM_EXECUTABLE || undefined,
      channel: process.env.FV_BROWSER_CHANNEL || undefined,
      ...this.opts.launchOptions,
    });
    return this.browser;
  }

  /**
   * Faz login UMA vez fora da gravacao e reaproveita a sessao (storageState) em todas as cenas.
   * Ex.: await rec.loginOnce(async (page) => { await page.goto(url); ...preenche e envia... });
   */
  async loginOnce(fn: (page: Page) => Promise<void>, statePath = path.join(STUDIO_ROOT, "tmp", "auth-state.json")): Promise<string> {
    const browser = await this.launch();
    const ctx = await browser.newContext({ viewport: { ...VIEWPORT }, deviceScaleFactor: CAPTURE_SCALE, locale: "pt-BR", bypassCSP: true });
    try {
      const page = await ctx.newPage();
      await fn(page);
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      await ctx.storageState({ path: statePath });
    } finally {
      await ctx.close();
    }
    this.opts.contextOptions = { ...this.opts.contextOptions, storageState: statePath };
    return statePath;
  }

  /** Cria contexto+pagina gravando, injeta o cursor e zera o relogio da cena (t=0 do video). */
  async startScene(sceneId: string): Promise<{ page: Page; context: BrowserContext }> {
    if (this.page) {
      throw new Error(`A cena "${this.sceneId}" ainda esta aberta: chame finishScene() antes de iniciar "${sceneId}".`);
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(sceneId)) {
      throw new Error(`sceneId invalido "${sceneId}" (use o mesmo id do storyboard).`);
    }
    const browser = await this.launch();
    fs.mkdirSync(this.rawDir, { recursive: true });
    const context = await browser.newContext({
      ...DEFAULT_CONTEXT_OPTIONS,
      ...this.opts.contextOptions,
      viewport: { ...VIEWPORT },
      deviceScaleFactor: CAPTURE_SCALE,
    });
    const page = await context.newPage();
    this.cast = new Screencast(path.join(this.rawDir, `${sceneId}.frames`));
    this.startTime = Date.now();
    await this.cast.start(context, page);
    this.sceneId = sceneId;
    this.events = [];
    this.urlTimeline = [];
    this.readyAtSec = null;
    this.mouse = { x: 640, y: 420 };
    this.context = context;
    this.page = page;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) this.urlTimeline.push({ timeSec: round3(this.elapsed()), url: frame.url() });
    });
    await injectVisualCursor(page);
    return { page, context };
  }

  /** Segundos desde o inicio da gravacao da cena. */
  elapsed(): number {
    return (Date.now() - this.startTime) / 1000;
  }

  private requirePage(): Page {
    if (!this.page) throw new Error("Nenhuma cena aberta: chame startScene() ou recordScene() primeiro.");
    return this.page;
  }

  /** Navega, espera a pagina assentar e mostra o cursor. A 1a navegacao marca o "pronto" (corte do inicio branco). */
  async goto(url: string, opts: { waitUntil?: "load" | "domcontentloaded" | "networkidle"; settleMs?: number } = {}): Promise<void> {
    const page = this.requirePage();
    await page.goto(url, { waitUntil: opts.waitUntil ?? "load" });
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
    await sleep(opts.settleMs ?? 300);
    await this.showCursor();
    if (this.readyAtSec === null) this.readyAtSec = round3(this.elapsed());
  }

  /** Marca manualmente o instante em que a tela esta pronta (se voce navegou sem rec.goto). */
  markReady(): void {
    if (this.readyAtSec === null) this.readyAtSec = round3(this.elapsed());
  }

  /** Reenvia a posicao do mouse para o cursor aparecer apos uma navegacao. */
  async showCursor(): Promise<void> {
    const page = this.requirePage();
    await page.mouse.move(this.mouse.x + 1, this.mouse.y + 1);
    await page.mouse.move(this.mouse.x, this.mouse.y);
  }

  private record(action: TelemetryAction, label: string, box: BoundingBox | null, zoomScale?: number): TelemetryEvent {
    const event: TelemetryEvent = { timeSec: round3(this.elapsed()), action, label, box: clampBox(box) };
    if (zoomScale !== undefined) event.zoomScale = zoomScale;
    this.events.push(event);
    return event;
  }

  /** Se o elemento estiver fora da tela, rola suavemente ate o centro e espera a rolagem terminar. */
  async ensureInViewport(locator: Locator): Promise<void> {
    if (isFullyInViewport(await safeBox(locator))) return;
    await locator
      .evaluate("el => el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })")
      .catch(() => undefined);
    let last: BoundingBox | null = null;
    for (let i = 0; i < 30; i++) {
      await sleep(60);
      const current = await safeBox(locator);
      if (current && last && Math.abs(current.y - last.y) < 0.5 && Math.abs(current.x - last.x) < 0.5) break;
      last = current;
    }
    await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  }

  /** Rola o elemento para o centro (suave) e move o mouse ate ele em 15 passos com easing. */
  async smoothMoveTo(locator: Locator, opts: { steps?: number; stepDelayMs?: number } = {}): Promise<BoundingBox> {
    const page = this.requirePage();
    await locator.waitFor({ state: "visible" });
    await this.ensureInViewport(locator);
    const box = await locator.boundingBox();
    if (!box) throw new Error(`[${this.sceneId}] elemento sem boundingBox (invisivel?): ${String(locator)}`);
    const target = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const from = { ...this.mouse };
    const steps = Math.max(1, opts.steps ?? this.opts.moveSteps ?? 15);
    for (let i = 1; i <= steps; i++) {
      const t = easeInOutCubic(i / steps);
      await page.mouse.move(from.x + (target.x - from.x) * t, from.y + (target.y - from.y) * t);
      await sleep(opts.stepDelayMs ?? 16);
    }
    this.mouse = target;
    return box;
  }

  /** Move suave, registra telemetria (com boundingBox), clica e espera 350ms a UI reagir. */
  async humanClick(locator: Locator, label: string, action: TelemetryAction = "click", opts: { zoomScale?: number; force?: boolean } = {}): Promise<TelemetryEvent> {
    const box = await this.smoothMoveTo(locator);
    const event = this.record(action, label, box, opts.zoomScale ?? DEFAULT_ZOOM[action]);
    await locator.click({ delay: 70, force: opts.force });
    await sleep(350);
    return event;
  }

  /** Clica no campo, limpa se tiver valor e digita com 45ms por caractere (nunca instantaneo). */
  async humanType(locator: Locator, text: string, label: string, opts: { zoomScale?: number; delayMs?: number; clear?: boolean } = {}): Promise<TelemetryEvent> {
    const box = await this.smoothMoveTo(locator);
    const event = this.record("type", label, box, opts.zoomScale ?? DEFAULT_ZOOM.type);
    await locator.click({ delay: 50 });
    if (opts.clear !== false) {
      const current = await locator.inputValue().catch(() => "");
      if (current) await locator.fill("");
    }
    await locator.pressSequentially(text, { delay: opts.delayMs ?? 45 });
    await sleep(250);
    return event;
  }

  /** Seleciona uma opcao de <select> nativo de forma visivel (o dropdown do SO nao aparece no video). */
  async humanSelect(locator: Locator, value: string | { label: string }, label: string, opts: { zoomScale?: number } = {}): Promise<TelemetryEvent> {
    const box = await this.smoothMoveTo(locator);
    const event = this.record("click", label, box, opts.zoomScale ?? DEFAULT_ZOOM.click);
    await locator.selectOption(value);
    await sleep(400);
    return event;
  }

  /** Rolagem suave da pagina (ex.: mostrar um resumo longo). */
  async smoothScroll(deltaY: number, steps = 14): Promise<void> {
    const page = this.requirePage();
    for (let i = 0; i < steps; i++) {
      await page.mouse.wheel(0, deltaY / steps);
      await sleep(22);
    }
    await sleep(300);
  }

  /**
   * Marca um momento-chave (erro, sucesso, campo condicional, loading...).
   * Aguarda o elemento ficar visivel (ou sumir, em field_disappeared), captura o boundingBox,
   * registra a telemetria e segura 600ms para o espectador ler.
   */
  async markEvent(
    locatorOrNull: Locator | null,
    action: TelemetryAction,
    label: string,
    zoomScale = 1.35,
    opts: MarkEventOptions = {},
  ): Promise<TelemetryEvent> {
    const timeout = opts.timeoutMs ?? 10_000;
    let box: BoundingBox | null = null;
    if (locatorOrNull) {
      if (action === "field_disappeared") {
        box = await safeBox(locatorOrNull); // ultima posicao conhecida, se ainda visivel
        await locatorOrNull.waitFor({ state: "hidden", timeout });
      } else {
        await locatorOrNull.waitFor({ state: "visible", timeout });
        if (opts.scrollIntoView !== false) await this.ensureInViewport(locatorOrNull);
        box = await safeBox(locatorOrNull);
      }
    }
    if (opts.boxFrom) box = (await safeBox(opts.boxFrom)) ?? box;
    const event = this.record(action, label, box, zoomScale);
    const hold = opts.holdMs ?? 600;
    if (PROOF_ACTIONS.includes(action) && opts.print !== false && this.page) {
      // Print da prova (vira imagem anotada em out/prints): tirado depois que a tela assentou.
      await sleep(Math.min(250, hold));
      const shot = `${this.sceneId}.proof-${this.events.filter((e) => e.shot).length + 1}.png`;
      try {
        await this.page.screenshot({ path: path.join(this.rawDir, shot) });
        event.shot = shot;
      } catch {
        /* print e extra: nunca derruba a gravacao */
      }
      await sleep(Math.max(0, hold - 250));
    } else {
      await sleep(hold);
    }
    return event;
  }

  /** Pausa dramatica curta (sem evento). */
  async pause(ms = 600): Promise<void> {
    await sleep(ms);
  }

  /* ------------------------------ asserts reais ------------------------------ */

  /** Falha (com mensagem clara) se o elemento nao ficar visivel / nao contiver o texto. */
  async assertVisible(locator: Locator, opts: { hasText?: string | RegExp; timeoutMs?: number } = {}): Promise<void> {
    const timeout = opts.timeoutMs ?? 10_000;
    try {
      await locator.waitFor({ state: "visible", timeout });
    } catch {
      throw new Error(`[${this.sceneId}] ASSERT: elemento nao ficou visivel em ${timeout}ms: ${String(locator)}`);
    }
    if (opts.hasText !== undefined) await this.assertText(locator, opts.hasText, { timeoutMs: timeout });
  }

  async assertHidden(locator: Locator, opts: { timeoutMs?: number } = {}): Promise<void> {
    const timeout = opts.timeoutMs ?? 10_000;
    try {
      await locator.waitFor({ state: "hidden", timeout });
    } catch {
      throw new Error(`[${this.sceneId}] ASSERT: elemento continuou visivel apos ${timeout}ms: ${String(locator)}`);
    }
  }

  async assertText(locator: Locator, expected: string | RegExp, opts: { timeoutMs?: number } = {}): Promise<void> {
    const deadline = Date.now() + (opts.timeoutMs ?? 10_000);
    let last = "";
    while (Date.now() < deadline) {
      last = (await locator.innerText({ timeout: 1000 }).catch(() => "")).trim();
      if (typeof expected === "string" ? last.includes(expected) : expected.test(last)) return;
      await sleep(100);
    }
    throw new Error(`[${this.sceneId}] ASSERT: texto esperado ${String(expected)} nao apareceu (ultimo texto: "${last.slice(0, 160)}")`);
  }

  async assertValue(locator: Locator, expected: string | RegExp, opts: { timeoutMs?: number } = {}): Promise<void> {
    const deadline = Date.now() + (opts.timeoutMs ?? 5000);
    let last = "";
    while (Date.now() < deadline) {
      last = await locator.inputValue({ timeout: 1000 }).catch(() => "");
      if (typeof expected === "string" ? last === expected : expected.test(last)) return;
      await sleep(100);
    }
    throw new Error(`[${this.sceneId}] ASSERT: valor esperado ${String(expected)}, obtido "${last}"`);
  }

  /* ------------------------------ ciclo da cena ------------------------------ */

  /** Encerra a cena: espera 400ms, fecha pagina/contexto, salva tmp/raw/<id>.mp4 + telemetria + meta. */
  async finishScene(page?: Page, context?: BrowserContext): Promise<SceneResult> {
    const p = page ?? this.requirePage();
    const ctx = context ?? this.context;
    if (!ctx) throw new Error("finishScene: contexto ausente.");
    if (!this.cast) throw new Error(`[${this.sceneId}] a cena nao esta gravando (use startScene()).`);
    await sleep(400);
    const recordedSec = round3(this.elapsed());
    const endEpoch = Date.now() / 1000;
    await this.cast.stop();
    await p.close();
    await ctx.close();
    const videoPath = path.join(this.rawDir, `${this.sceneId}.mp4`);
    this.cast.encode(this.startTime / 1000, endEpoch, videoPath);
    this.cast = null;

    const telemetryPath = path.join(this.rawDir, `${this.sceneId}.telemetry.json`);
    fs.writeFileSync(telemetryPath, JSON.stringify(this.events, null, 2));
    const meta: SceneRecordingMeta = {
      sceneId: this.sceneId,
      readyAtSec: this.readyAtSec,
      recordedSec,
      urlTimeline: this.urlTimeline,
      viewport: { ...VIEWPORT },
    };
    const metaPath = path.join(this.rawDir, `${this.sceneId}.meta.json`);
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

    const result: SceneResult = { sceneId: this.sceneId, videoPath, telemetryPath, metaPath, events: [...this.events] };
    console.log(`[record] ${this.sceneId}: ${recordedSec.toFixed(1)}s gravados, ${this.events.length} eventos -> ${path.relative(STUDIO_ROOT, videoPath)}`);
    this.page = null;
    this.context = null;
    return result;
  }

  /** Descarta a cena atual (usado quando um assert falha). */
  async abortScene(): Promise<void> {
    const page = this.page;
    const ctx = this.context;
    this.page = null;
    this.context = null;
    if (!page || !ctx) return;
    await this.cast?.stop();
    this.cast?.discard();
    this.cast = null;
    await page.close().catch(() => undefined);
    await ctx.close().catch(() => undefined);
  }

  /**
   * Grava uma cena inteira com seguranca: start -> fn -> finish. Se algo falhar, salva
   * tmp/raw/<id>.error.png para depuracao, descarta o video parcial e relanca o erro.
   */
  async recordScene(sceneId: string, fn: (ctx: { page: Page; context: BrowserContext; rec: SceneRecorder }) => Promise<void>): Promise<SceneResult | null> {
    // FV_ONLY=ca-02,ca-03 regrava apenas essas cenas (as outras gravacoes em tmp/raw/ ficam intactas).
    const only = (process.env.FV_ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (only.length > 0 && !only.includes(sceneId)) {
      console.log(`[record] ${sceneId}: pulada (FV_ONLY=${only.join(",")})`);
      return null;
    }
    const { page, context } = await this.startScene(sceneId);
    try {
      await fn({ page, context, rec: this });
    } catch (err) {
      await page.screenshot({ path: path.join(this.rawDir, `${sceneId}.error.png`) }).catch(() => undefined);
      await this.abortScene();
      throw err;
    }
    return this.finishScene(page, context);
  }

  async close(): Promise<void> {
    if (this.page) await this.abortScene();
    if (this.browser) await this.browser.close();
    this.browser = null;
  }
}
