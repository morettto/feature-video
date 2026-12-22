/**
 * playwright_helpers.ts - gravacao "humana" do app REAL + telemetria (cliques, provas, trechos da fala).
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
 *     await rec.beat();                                         // aqui comeca o proximo trecho ("|") da fala
 *     await rec.markEvent(erro, "error_shown", "CPF obrigatorio");
 *   });
 *   await rec.close();
 *
 * Cada cena gera em tmp/raw/: <id>.mp4 (video), <id>.telemetry.json (TelemetryEvent[]) e <id>.meta.json.
 *
 * Qualidade: o layout e 1280x720 (coordenadas da telemetria), mas a tela e capturada em 1920x1080
 * (deviceScaleFactor 1.5) direto do compositor do Chromium (Page.captureScreenshot JPEG q95). O clipe ja sai no
 * tamanho e nas cores em que aparece no video final (frames.ts), quase sem perda: nada o recodifica antes do render.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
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
import { CLIP, FPS } from "../src/frames";
import { ffmpeg } from "./media";
import { recordingProblems } from "./timeline";
import { PROOF_ACTIONS, type BoundingBox, type SceneRecordingMeta, type Storyboard, type TelemetryAction, type TelemetryEvent, type UrlMark } from "../src/types";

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

/** Tela parada por mais que isso (s) e encurtada no video (pisca do cursor de texto: 0,5s, fica). */
const IDLE_KEEP_SEC = 0.45;
/** Duracao do circulo do clique (animacao __fv_ripple). */
const RIPPLE_MS = 700;

// Funcao montada de texto para nao passar pelo esbuild (texto puro o Playwright avalia mas NAO chama).
const inPage = (body: string) => new Function("el", body) as (el: Element) => unknown;
const SCROLL_TO = inPage("el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })");

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const round1 = (n: number) => Math.round(n * 10) / 10;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** Perfil de jerk minimo (Flash & Hogan): o jeito como a mao humana acelera e freia num alvo. */
const minimumJerk = (t: number) => t * t * t * (10 - 15 * t + 6 * t * t);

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
/* Falhas e reaproveitamento                                           */
/* ------------------------------------------------------------------ */

const selected = (id: string): boolean => {
  const only = (process.env.FV_ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return only.length === 0 || only.includes(id);
};

const failures: string[] = [];
/** Mostra a falha na hora e de novo, todas juntas, no fim: uma rodada so ja diz tudo que falta corrigir. */
function reportFailure(message: string): void {
  console.error(`[record] ERRO em ${message}`);
  if (failures.push(message) > 1) return;
  process.on("exit", () => {
    console.error(`\n[record] ${failures.length} problema(s) para corrigir (as outras cenas nao precisam ser regravadas):\n${failures.map((f) => `  - ${f}`).join("\n")}`);
    process.exitCode ||= 1;
  });
}

/**
 * Trecho do script que pertence a cada cena: do `["id",` ate o colchete que o fecha. O resto e comum a todas.
 * null = nao da para separar com seguranca (ids montados em codigo), e entao o arquivo inteiro vale para todas.
 */
export function splitScenes(source: string, ids: string[]): { shared: string; scenes: Record<string, string> } | null {
  const scenes: Record<string, string> = {};
  const spans: [number, number][] = [];
  for (const id of ids) {
    const marks = [...source.matchAll(new RegExp(`\\[\\s*["'\`]${id.replace(/[.]/g, "\\.")}["'\`]\\s*,`, "g"))];
    if (marks.length !== 1) return null;
    const from = marks[0].index;
    let depth = 0;
    let to = from;
    do {
      if (source[to] === "[") depth++;
      else if (source[to] === "]") depth--;
      to++;
    } while (depth > 0 && to < source.length);
    if (depth > 0) return null;
    spans.push([from, to]);
    scenes[id] = source.slice(from, to);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let shared = "";
  let at = 0;
  for (const [from, to] of spans) {
    if (from < at) return null; // colchete solto num texto: uma cena engoliu a outra
    shared += source.slice(at, from);
    at = to;
  }
  return { shared: shared + source.slice(at), scenes };
}

/** Assinatura de cada cena: codigo dela + codigo comum + estado do app (FV_APP_STATE, calculado pelo fv.mjs com o git). */
function sceneKeys(ids: string[]): Record<string, string> | null {
  const script = process.argv[1];
  if (!process.env.FV_APP_STATE || !script || !fs.existsSync(script)) return null;
  const source = fs.readFileSync(script, "utf8");
  const parts = splitScenes(source, ids) ?? { shared: source, scenes: {} };
  const dir = path.dirname(script);
  const siblings = fs.readdirSync(dir).filter((n) => /\.(ts|js|mjs)$/.test(n) && n !== path.basename(script)).sort();
  const common = [process.env.FV_APP_STATE, parts.shared, fs.readFileSync(__filename, "utf8"), ...siblings.map((n) => fs.readFileSync(path.join(dir, n), "utf8"))];
  return Object.fromEntries(ids.map((id) => [id, crypto.createHash("sha256").update(JSON.stringify([...common, parts.scenes[id] ?? ""])).digest("hex")]));
}

/* ------------------------------------------------------------------ */
/* SceneRecorder                                                       */
/* ------------------------------------------------------------------ */

type SceneFn = (ctx: { page: Page; context: BrowserContext; rec: SceneRecorder }) => Promise<void>;
/** Cada navegador captura ~30 telas por segundo: mais que isso, em PC fraco, faz o movimento engasgar. */
const RECORD_WORKERS = Math.max(2, Math.min(4, Math.floor(os.cpus().length / 2)));

export interface SceneRecorderOptions {
  /** Padrao: headless (defina FV_HEADED=1 para ver o navegador). */
  headless?: boolean;
  rawDir?: string;
  launchOptions?: LaunchOptions;
  /** Mesclado ao contexto padrao (ex.: storageState de login, colorScheme, timezoneId). */
  contextOptions?: BrowserContextOptions;
  /** Duracao fixa (ms) do movimento do mouse. Padrao: pela distancia, 280 a 650 ms, como uma pessoa. */
  moveMs?: number;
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
  /** Tempo na tela apos o evento (padrao 700ms). A leitura vem da fala: o sync segura a tela enquanto ela dura. */
  holdMs?: number;
  /** Rola o elemento para dentro da tela se estiver fora (padrao true). */
  scrollIntoView?: boolean;
  /** Tira o print anotado deste evento de prova (padrao true). */
  print?: boolean;
}

/**
 * Captura a tela em ~30/s com Page.captureScreenshot (quadro completo, pedido ao compositor) e gera um MP4
 * CFR 30fps nitido. Nao usa Page.startScreencast: no Chromium headless ele entregava quadros com blocos
 * vazios/trocados (mosaico, tarja faltando) que ficavam presos na tela ate a proxima acao.
 */
class Screencast {
  private frames: { file: string; t: number }[] = [];
  private writes: Promise<void>[] = [];
  private cdp: CDPSession | null = null;
  private running = false;
  private loop: Promise<void> | null = null;
  private last: Buffer | null = null;
  private navigating = false;
  private navStartedAt = 0;
  private busy: Promise<unknown> = Promise.resolve();

  constructor(private readonly dir: string) {}

  async start(context: BrowserContext, page: Page): Promise<void> {
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    this.cdp = await context.newCDPSession(page);
    // Nao pede quadro no meio de uma navegacao: o Chromium pode deixar o captureScreenshot pendurado.
    page.on("request", (r) => {
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) {
        this.navigating = true;
        this.navStartedAt = Date.now();
      }
    });
    const navDone = () => { this.navigating = false; };
    page.on("load", navDone);
    page.on("requestfailed", (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) navDone(); });
    this.running = true;
    this.loop = this.captureLoop();
  }

  /** Uma captura por vez, na escala da gravacao. */
  private shoot(params: { format: "jpeg" | "png"; quality?: number }): Promise<Buffer | null> {
    const cdp = this.cdp!;
    const run = async () => {
      // Um captureScreenshot disparado junto com uma navegacao pode ficar pendurado no Chromium:
      // o limite evita travar a gravacao (o trecho de carregamento ja sai do video de qualquer forma).
      const pending = cdp.send("Page.captureScreenshot", { ...params, fromSurface: true, captureBeyondViewport: false });
      pending.catch(() => undefined);
      const shot = await Promise.race([pending, sleep(params.format === "png" ? 5000 : 1000).then(() => null)]);
      return shot && Buffer.from(shot.data, "base64");
    };
    const mine = this.busy.then(run);
    this.busy = mine.catch(() => undefined);
    return mine;
  }

  /**
   * Print da tela no meio da gravacao. Nao use page.screenshot() aqui: ele mexe na escala da pagina por um
   * instante, e a gravacao pegava esse quadro (a tela piscava ampliada).
   */
  async print(file: string): Promise<void> {
    const png = await this.shoot({ format: "png" });
    if (!png) throw new Error("o Chromium nao entregou o print");
    await fs.promises.writeFile(file, png);
  }

  private async captureLoop(): Promise<void> {
    while (this.running) {
      if (this.navigating) {
        if (Date.now() - this.navStartedAt > 15_000) this.navigating = false;
        else { await sleep(30); continue; }
      }
      const started = Date.now();
      try {
        const buf = await this.shoot({ format: "jpeg", quality: 95 });
        if (!buf || !this.running) continue;
        if (!this.last || !buf.equals(this.last)) {
          this.last = buf;
          const file = path.join(this.dir, `${String(this.frames.length).padStart(6, "0")}.jpg`);
          this.frames.push({ file, t: Date.now() / 1000 });
          this.writes.push(fs.promises.writeFile(file, buf));
        }
      } catch {
        // pagina fechando ou trocando de documento: tenta no proximo ciclo
      }
      const left = 33 - (Date.now() - started);
      if (left > 0) await sleep(left);
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.loop?.catch(() => undefined);
    this.loop = null;
    await Promise.all(this.writes);
  }

  /** Cada quadro fica na tela ate o proximo. `toVideo` desconta os cortes. Devolve os quadros do clipe. */
  async encode(t0Sec: number, endSec: number, outFile: string, toVideo: (sec: number) => number): Promise<number> {
    const frames = [...this.frames].sort((a, b) => a.t - b.t);
    if (!frames.length) throw new Error("o Chromium nao enviou nenhum quadro da tela");
    const esc = (f: string) => `file '${f.split(path.sep).join("/").replace(/'/g, "'\\''")}'`;
    const lines = ["ffconcat version 1.0"];
    frames.forEach((fr, i) => {
      const from = i === 0 ? t0Sec : Math.max(fr.t, t0Sec);
      const to = i + 1 < frames.length ? Math.max(frames[i + 1].t, t0Sec) : endSec;
      const duration = toVideo(to - t0Sec) - toVideo(from - t0Sec);
      if (duration > 0.0005) lines.push(esc(fr.file), `duration ${duration.toFixed(4)}`);
    });
    lines.push(esc(frames[frames.length - 1].file));
    const list = path.join(this.dir, "list.ffconcat");
    fs.writeFileSync(list, lines.join("\n"));
    const written = await ffmpeg([
      "-f", "concat", "-safe", "0", "-i", list,
      "-vf", `fps=${FPS},scale=${CLIP.w}:${CLIP.h}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p`,
      "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "12", "-tune", "stillimage",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", outFile,
    ]);
    fs.rmSync(this.dir, { recursive: true, force: true });
    return written;
  }

  /**
   * Trechos parados (nenhum quadro novo: esperas, pausas, servidor respondendo) acima de `keepSec`, em
   * segundos da gravacao. Saem do video: parado e parado, nada some, e a cena fica no ritmo de quem
   * apresenta. Onde a fala precisa de tempo, o sync volta a segurar a tela.
   */
  idleCuts(t0Sec: number, endSec: number, keepSec: number): { from: number; to: number }[] {
    const times = this.frames.map((f) => f.t).sort((a, b) => a - b);
    times.push(endSec);
    const cuts: { from: number; to: number }[] = [];
    for (let i = 0; i + 1 < times.length; i++) {
      const from = times[i] - t0Sec + keepSec;
      const to = times[i + 1] - t0Sec;
      if (to - from > 0.05) cuts.push({ from, to });
    }
    return cuts;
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
  private beats: number[] = [];
  /** Trechos fora do video: pagina carregando (branco, esqueleto, sem fonte) e offCamera(). */
  private cuts: { from: number; to: number }[] = [];
  private navFrom: number | null = null;
  private navDone: Promise<void> = Promise.resolve();
  private offCam = false;
  private mouse = { x: 640, y: 420 };
  private lastClickAt = 0;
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
    this.beats = [];
    this.cuts = [];
    this.navFrom = 0; // do zero ate a 1a pagina pronta nao entra no video
    this.navDone = Promise.resolve();
    this.offCam = false;
    this.mouse = { x: 640, y: 420 };
    this.context = context;
    this.page = page;
    let requested = false; // troca de documento de verdade (pushState de SPA nao tem requisicao)
    page.on("request", (r) => {
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) requested = true;
    });
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      this.urlTimeline.push({ timeSec: round3(this.elapsed()), url: frame.url() });
      if (requested) this.navDone = this.maskNavigation(page);
      requested = false;
    });
    await injectVisualCursor(page);
    return { page, context };
  }

  /** Segura a tela anterior enquanto a pagina nova carrega: o video nunca mostra branco, esqueleto ou letra faltando. */
  private async maskNavigation(page: Page): Promise<void> {
    const from = this.navFrom ?? this.elapsed();
    this.navFrom = from;
    await page.waitForLoadState("load", { timeout: 15_000 }).catch(() => undefined);
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => undefined);
    await Promise.race([page.evaluate("document.fonts.ready.then(() => true)").catch(() => undefined), sleep(2000)]);
    await sleep(200);
    if (this.navFrom !== from || this.page !== page) return;
    this.navFrom = null;
    this.cuts.push({ from, to: this.elapsed() });
  }

  /** Espera a navegacao em andamento terminar (inclusive redirecionamentos em cadeia). */
  private async settled(): Promise<void> {
    let seen: Promise<void> | null = null;
    while (seen !== this.navDone) {
      seen = this.navDone;
      await seen;
    }
  }

  /** Segundo da gravacao -> segundo do video, descontando os cortes. */
  private toVideo = (sec: number): number => {
    let cut = 0;
    let reached = 0;
    for (const c of [...this.cuts].sort((a, b) => a.from - b.from)) {
      const from = Math.max(c.from, reached);
      const to = Math.min(c.to, sec);
      if (to > from) cut += to - from;
      reached = Math.max(reached, c.to);
    }
    return round3(sec - cut);
  };

  /**
   * Comeca o proximo trecho da fala ("|" na narracao). Chame logo ANTES da acao que o trecho descreve,
   * ou logo DEPOIS do assert quando o trecho comenta o resultado.
   */
  async beat(): Promise<void> {
    await this.settled();
    await this.rippleDone();
    this.beats.push(this.elapsed());
  }

  /**
   * Espera o circulo do ultimo clique sumir (650 ms). O sync pode segurar a imagem no ponto do beat
   * enquanto a fala termina: segurar no meio do circulo parece travamento. Nao espera mais que isso para
   * nao perder estados rapidos (carregamento).
   */
  private async rippleDone(): Promise<void> {
    const left = this.lastClickAt + RIPPLE_MS - Date.now();
    if (left > 0) await sleep(left);
  }

  /** Faz algo que nao interessa ao espectador (preparar dados, espera longa) sem aparecer no video. */
  async offCamera(fn: () => Promise<void>): Promise<void> {
    await this.settled();
    const from = this.elapsed();
    this.offCam = true;
    try {
      await fn();
      await this.settled();
      await sleep(900); // o circulo do clique (750 ms) e as animacoes do app acabam fora do video
    } finally {
      this.offCam = false;
      this.cuts.push({ from, to: this.elapsed() });
    }
  }

  /** Segundos desde o inicio da gravacao da cena. */
  elapsed(): number {
    return (Date.now() - this.startTime) / 1000;
  }

  private requirePage(): Page {
    if (!this.page) throw new Error("Nenhuma cena aberta: chame startScene() ou recordScene() primeiro.");
    return this.page;
  }

  /** Navega, espera a pagina assentar e mostra o cursor. O carregamento nao aparece no video. */
  async goto(url: string, opts: { waitUntil?: "load" | "domcontentloaded" | "networkidle"; settleMs?: number } = {}): Promise<void> {
    const page = this.requirePage();
    await page.goto(url, { waitUntil: opts.waitUntil ?? "load" });
    await this.settled();
    await sleep(opts.settleMs ?? 300);
    await this.showCursor();
  }

  /** Reenvia a posicao do mouse para o cursor aparecer apos uma navegacao. */
  async showCursor(): Promise<void> {
    const page = this.requirePage();
    await page.mouse.move(this.mouse.x + 1, this.mouse.y + 1);
    await page.mouse.move(this.mouse.x, this.mouse.y);
  }

  private record(action: TelemetryAction, label: string, box: BoundingBox | null): TelemetryEvent {
    // Sem zoom de camera: tela sempre inteira. Elementos que nao dao para ler ganham destaque/borda.
    const event: TelemetryEvent = { timeSec: round3(this.elapsed()), action, label, box: clampBox(box), zoomScale: 1 };
    if (!this.offCam) this.events.push(event);
    return event;
  }

  /** Se o elemento estiver fora da tela, rola suavemente ate o centro e espera a rolagem terminar. */
  async ensureInViewport(locator: Locator): Promise<void> {
    if (isFullyInViewport(await safeBox(locator))) return;
    await locator
      .evaluate(SCROLL_TO)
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

  /**
   * Rola o elemento para o centro (suave) e leva o mouse ate ele como uma pessoa: rapido no caminho,
   * freando no alvo. A duracao cresce com a distancia (lei de Fitts): ~0,3s perto, ~0,65s de um canto ao outro.
   */
  async smoothMoveTo(locator: Locator, opts: { durationMs?: number } = {}): Promise<BoundingBox> {
    const page = this.requirePage();
    await this.settled();
    await locator.waitFor({ state: "visible" });
    await this.ensureInViewport(locator);
    const box = await locator.boundingBox();
    if (!box) throw new Error(`[${this.sceneId}] elemento sem boundingBox (invisivel?): ${String(locator)}`);
    const target = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const from = { ...this.mouse };
    const dist = Math.hypot(target.x - from.x, target.y - from.y);
    const fitts = 230 + 110 * Math.log2(1 + dist / Math.max(12, Math.min(box.width, box.height)));
    const durationMs = opts.durationMs ?? this.opts.moveMs ?? Math.min(650, Math.max(280, fitts));
    // leve curva, como a mao (nunca uma reta perfeita)
    const bend = Math.min(40, dist * 0.08);
    const nx = dist ? -(target.y - from.y) / dist : 0;
    const ny = dist ? (target.x - from.x) / dist : 0;
    const t0 = Date.now();
    for (;;) {
      const p = Math.min(1, (Date.now() - t0) / durationMs);
      const t = minimumJerk(p);
      const arc = Math.sin(Math.PI * t) * bend;
      await page.mouse.move(from.x + (target.x - from.x) * t + nx * arc, from.y + (target.y - from.y) * t + ny * arc);
      if (p >= 1) break;
      await sleep(12);
    }
    this.mouse = target;
    return box;
  }

  /** Move suave, mostra o alvo, clica e deixa a reacao da tela visivel antes da proxima acao. `zoomScale` e ignorado (sem zoom). */
  async humanClick(locator: Locator, label: string, action: TelemetryAction = "click", opts: { zoomScale?: number; force?: boolean } = {}): Promise<TelemetryEvent> {
    const box = await this.smoothMoveTo(locator);
    const event = this.record(action, label, box);
    await sleep(200); // o sync para a tela aqui enquanto a fala diz onde clicar
    this.lastClickAt = Date.now();
    await locator.click({ delay: 70, force: opts.force });
    await sleep(500); // a tela reage; parado sai do video sozinho
    return event;
  }

  /** Clica no campo, limpa se tiver valor e digita com 70ms por caractere (nunca instantaneo). */
  async humanType(locator: Locator, text: string, label: string, opts: { zoomScale?: number; delayMs?: number; clear?: boolean } = {}): Promise<TelemetryEvent> {
    const box = await this.smoothMoveTo(locator);
    const event = this.record("type", label, box);
    await sleep(200);
    this.lastClickAt = Date.now();
    await locator.click({ delay: 50 });
    if (opts.clear !== false) {
      const current = await locator.inputValue().catch(() => "");
      if (current) await locator.fill("");
    }
    await locator.pressSequentially(text, { delay: opts.delayMs ?? 70 });
    await sleep(300);
    return event;
  }

  /** Seleciona uma opcao de <select> nativo de forma visivel (o dropdown do SO nao aparece no video). */
  async humanSelect(locator: Locator, value: string | { label: string }, label: string, opts: { zoomScale?: number } = {}): Promise<TelemetryEvent> {
    const box = await this.smoothMoveTo(locator);
    const event = this.record("click", label, box);
    await sleep(200);
    this.lastClickAt = Date.now();
    await locator.selectOption(value);
    await sleep(500);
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
   * registra a telemetria e segura 0,7s (a fala do trecho segura a tela o quanto precisar). Sem zoom de camera.
   */
  async markEvent(
    locatorOrNull: Locator | null,
    action: TelemetryAction,
    label: string,
    _zoomScale?: number,
    opts: MarkEventOptions = {},
  ): Promise<TelemetryEvent> {
    const timeout = opts.timeoutMs ?? 10_000;
    let box: BoundingBox | null = null;
    await this.settled();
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
    const event = this.record(action, label, box);
    const hold = opts.holdMs ?? (action === "loading_start" ? 300 : 700);
    if (PROOF_ACTIONS.includes(action) && opts.print !== false && this.page && !this.offCam) {
      // Print da prova (vira imagem anotada em out/prints): tirado depois que a tela assentou.
      await sleep(Math.min(250, hold));
      const shot = `${this.sceneId}.proof-${this.events.filter((e) => e.shot).length + 1}.png`;
      try {
        await this.cast!.print(path.join(this.rawDir, shot));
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
    await this.settled();
    await sleep(400);
    const endEpoch = Date.now() / 1000;
    await this.cast.stop();
    this.cuts.push(...this.cast.idleCuts(this.startTime / 1000, endEpoch, IDLE_KEEP_SEC));
    const recordedSec = this.toVideo(endEpoch - this.startTime / 1000);
    await p.close();
    await ctx.close();
    const videoPath = path.join(this.rawDir, `${this.sceneId}.mp4`);
    const frames = await this.cast.encode(this.startTime / 1000, endEpoch, videoPath, this.toVideo);
    this.cast = null;

    for (const e of this.events) e.timeSec = this.toVideo(e.timeSec);
    const telemetryPath = path.join(this.rawDir, `${this.sceneId}.telemetry.json`);
    fs.writeFileSync(telemetryPath, JSON.stringify(this.events, null, 2));
    const meta: SceneRecordingMeta = {
      sceneId: this.sceneId,
      frames,
      urlTimeline: this.urlTimeline.map((u) => ({ ...u, timeSec: this.toVideo(u.timeSec) })),
      beats: this.beats.map(this.toVideo),
      viewport: { ...VIEWPORT },
    };
    const metaPath = path.join(this.rawDir, `${this.sceneId}.meta.json`);
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

    const result: SceneResult = { sceneId: this.sceneId, videoPath, telemetryPath, metaPath, events: [...this.events] };
    console.log(`[record] ${this.sceneId}: ${recordedSec.toFixed(1)}s gravados, ${this.events.length} eventos -> ${path.relative(STUDIO_ROOT, videoPath)}`);
    this.page = null;
    this.context = null;
    this.verify(this.sceneId);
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
   * Confere a gravacao na hora (trechos da fala x rec.beat(), prova localizada na tela), sem esperar o sync.
   * O problema nao interrompe as outras cenas: o processo termina com erro depois de gravar todas.
   */
  private verify(sceneId: string): boolean {
    const read = <T,>(file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as T;
    const storyboard = path.join(STUDIO_ROOT, "tmp", "storyboard.json");
    if (this.rawDir !== RAW_DIR || !fs.existsSync(storyboard)) return true;
    const scene = read<Storyboard>(storyboard).scenes.find((x) => x.id === sceneId);
    if (!scene) return true;
    const problems = recordingProblems(scene.narration, read(path.join(RAW_DIR, `${sceneId}.meta.json`)), read(path.join(RAW_DIR, `${sceneId}.telemetry.json`)));
    for (const p of problems) reportFailure(`${sceneId}: ${p}`);
    return problems.length === 0;
  }

  /**
   * Grava uma cena inteira com seguranca: start -> fn -> finish. Se algo falhar, salva
   * tmp/raw/<id>.error.png para depuracao, descarta o video parcial e relanca o erro.
   */
  async recordScene(sceneId: string, fn: SceneFn): Promise<SceneResult | null> {
    // FV_ONLY=ca-02,ca-03 regrava apenas essas cenas (as outras gravacoes em tmp/raw/ ficam intactas).
    if (!selected(sceneId)) {
      console.log(`[record] ${sceneId}: pulada (FV_ONLY)`);
      return null;
    }
    const { page, context } = await this.startScene(sceneId);
    fs.rmSync(path.join(this.rawDir, `${sceneId}.key`), { force: true });
    try {
      await fn({ page, context, rec: this });
      return await this.finishScene(page, context);
    } catch (err) {
      await page.screenshot({ path: path.join(this.rawDir, `${sceneId}.error.png`), timeout: 5000 }).catch(() => undefined);
      await this.abortScene();
      throw err;
    }
  }

  /**
   * Grava VARIAS cenas independentes em paralelo, cada uma no seu navegador.
   * Uso: await rec.recordScenes([["ca-01", async ({ page }) => { ... }], ["ca-02", async ({ page }) => { ... }]]);
   * Cenas que dependem de estado do servidor criado por outra cena devem ser gravadas em sequencia (recordScene).
   *
   * Uma cena que falha nao derruba as outras: todas sao gravadas e os erros saem juntos no fim. No `run all`,
   * a cena cujo codigo e cujo app nao mudaram desde a ultima gravacao e reaproveitada.
   */
  async recordScenes(jobs: [string, SceneFn][]): Promise<SceneResult[]> {
    if (this.page) throw new Error("recordScenes nao pode rodar com uma cena aberta neste SceneRecorder.");
    const keys = sceneKeys(jobs.map(([id]) => id));
    const keyFile = (id: string) => path.join(this.rawDir, `${id}.key`);
    const cached = (id: string) =>
      process.env.FV_RECORD_REUSE === "1" && !!keys && fs.existsSync(keyFile(id)) && fs.existsSync(path.join(this.rawDir, `${id}.mp4`)) && fs.readFileSync(keyFile(id), "utf8") === keys[id];
    const runnable = jobs.filter(([id]) => {
      if (!selected(id)) console.log(`[record] ${id}: pulada (FV_ONLY)`);
      else if (cached(id)) {
        console.log(`[record] ${id}: sem mudanca, gravacao reaproveitada`);
        this.verify(id);
      } else return true;
      return false;
    });
    const workers = Math.min(Number(process.env.FV_RECORD_WORKERS) || RECORD_WORKERS, runnable.length);
    let next = 0;
    let failed = 0;
    const results: SceneResult[] = [];
    const worker = async () => {
      const rec = new SceneRecorder({ ...this.opts });
      try {
        while (next < runnable.length) {
          const [id, fn] = runnable[next++];
          try {
            const r = await rec.recordScene(id, fn);
            if (r) results.push(r);
            if (keys) fs.writeFileSync(keyFile(id), keys[id]);
          } catch (err) {
            failed++;
            reportFailure(`${id}: ${(err as Error).message.replace(/\u001b\[\d+m/g, "")}\n           tela no momento da falha: tmp/raw/${id}.error.png`);
          }
        }
      } finally {
        await rec.close();
      }
    };
    await Promise.all(Array.from({ length: workers }, worker));
    if (failed) throw new Error(`${failed} de ${runnable.length} cena(s) falharam; as outras estao gravadas`);
    return results.sort((a, b) => jobs.findIndex(([id]) => id === a.sceneId) - jobs.findIndex(([id]) => id === b.sceneId));
  }

  async close(): Promise<void> {
    if (this.page) await this.abortScene();
    if (this.browser) await this.browser.close();
    this.browser = null;
  }
}
