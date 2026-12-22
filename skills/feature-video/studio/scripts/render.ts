/**
 * render.ts - manifesto -> out/feature-demo.mp4 (1920x1080, 30fps, H.264 CRF 15, AAC 192k).
 *
 *  1. O Chromium desenha so o que MUDA: cada faixa (frames.ts) vira uma folha PNG com um quadradinho por estado.
 *  2. O FFmpeg monta cada cena em YUV: `crop` escolhe o quadradinho de cada quadro, `xstack` junta o clipe e os
 *     ladrilhos opacos (so copia memoria) e um unico `overlay` poe o que tem transparencia. (Encadear `overlay`
 *     para tudo custava 3x mais: ele converte a entrada para YUV com alfa em todo quadro.) Cenas em paralelo.
 *  3. As cenas sao emendadas sem recodificar, com o audio. Por isso `-bf 0`: com quadros B a emenda perdia o
 *     tempo de um quadro por cena e a imagem adiantava em relacao a fala.
 *
 * Todo quadro e conferido: piscada durante a codificacao, instante exato no arquivo final.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type CDPSession, type Page } from "playwright";
import { applyBrand, THEME, type ManifestScene, type RenderManifest } from "../src/types";
import { backdrop, cardLanes, cardSettledFrame, CLIP, demoBackdrop, demoLanes, FPS, H, introCard, outroCard, sceneStarts, W, type Lane, type Rect } from "../src/frames";
import { CHECK_H, CHECK_W, FlickerCheck } from "./flicker";
import { ffmpeg, limiter } from "./media";

const STUDIO = path.resolve(__dirname, "..");
const TMP = path.join(STUDIO, "tmp", "render");
const OUT = path.join(STUDIO, "out", "feature-demo.mp4");
const AUDIO_HZ = 48000;
/** Altura maxima de uma folha: abaixo do limite de textura do Chromium em qualquer PC. */
const SHEET_MAX_H = 8000;

const CPUS = os.cpus().length;
const ENCODERS = Number(process.env.FV_RENDER_WORKERS) || Math.max(1, Math.min(6, Math.floor(CPUS / 4)));
const X264_THREADS = Math.max(2, Math.min(4, Math.floor(CPUS / ENCODERS)));
const PAGES = Math.max(1, Math.min(4, Math.floor(CPUS / 4)));
/** RGB do navegador -> YUV padrao de video HD (BT.709, faixa limitada). */
const TO_YUV = "scale=out_color_matrix=bt709:out_range=tv,format=";
const COLOR_TAGS = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"];

/* ------------------------------------------------------------------ */
/* Chromium: HTML -> PNG                                               */
/* ------------------------------------------------------------------ */

interface Canvas { browser: Browser; page: Page; cdp: CDPSession }

function pageHtml(): string {
  const font = fs.readFileSync(path.join(STUDIO, "node_modules", "@fontsource-variable", "inter", "files", "inter-latin-wght-normal.woff2")).toString("base64");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><style>
@font-face{font-family:"Inter Variable";font-weight:100 900;font-style:normal;src:url(data:font/woff2;base64,${font}) format("woff2")}
html,body{margin:0;padding:0;background:transparent;font-family:"Inter Variable",Inter,"Segoe UI",Roboto,Arial,sans-serif;-webkit-font-smoothing:antialiased}*{box-sizing:border-box}
.fundo,.fundo-cartao{position:absolute;inset:0;background:0 0/${W}px ${H}px no-repeat}
</style></head><body><div id="root"></div></body></html>`;
}

/** Um navegador por pagina: dentro do mesmo processo o Chromium serializa as capturas. */
async function openCanvas(html: string): Promise<Canvas> {
  const browser = await chromium.launch({
    executablePath: process.env.FV_CHROMIUM_EXECUTABLE || undefined,
    channel: process.env.FV_BROWSER_CHANNEL || undefined,
    args: ["--disable-checker-imaging"], // nunca captura antes de a imagem de fundo estar decodificada
  });
  const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  await page.setContent(html, { waitUntil: "load" });
  // todos os pesos da fonte antes do primeiro desenho: nenhum estado sai com outra letra
  await page.evaluate(() => Promise.all(["400", "500", "600", "650", "700", "800"].map((w) => document.fonts.load(`${w} 40px "Inter Variable"`, "Ação ÁÉÍÓÚ ãõç 0123"))));
  return { browser, page, cdp };
}

/** Guarda um fundo pronto como imagem: os gradientes sao desenhados uma vez so, nao a cada estado. */
async function setBackground(c: Canvas, className: string, png: string): Promise<void> {
  await c.page.evaluate(
    async ([name, url]) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      document.head.append(Object.assign(document.createElement("style"), { textContent: `.${name}{background-image:url(${url})}` }));
    },
    [className, `data:image/png;base64,${fs.readFileSync(png).toString("base64")}`],
  );
}

async function draw(c: Canvas, html: string, w: number, h: number, out: string): Promise<void> {
  await c.page.evaluate((inner) => {
    document.getElementById("root")!.innerHTML = inner;
  }, html);
  const capture = () =>
    c.cdp.send("Page.captureScreenshot", {
      format: "png",
      optimizeForSpeed: true,
      captureBeyondViewport: w > W || h > H,
      clip: { x: 0, y: 0, width: w, height: h, scale: 1 },
    });
  const shot = await capture().catch(capture); // com o PC lotado o Chromium as vezes recusa a primeira
  await fs.promises.writeFile(out, Buffer.from(shot.data, "base64"));
}

/* ------------------------------------------------------------------ */
/* Faixa -> folha de estados                                           */
/* ------------------------------------------------------------------ */

interface Sheet {
  file: string;
  rect: Rect;
  alpha: boolean;
  rows: number;
  /** Quadros em que a faixa passa para o proximo estado. */
  changes: number[];
}

async function drawSheet(c: Canvas, lane: Lane, frames: number, file: string): Promise<Sheet> {
  const cells: string[] = [];
  const changes: number[] = [];
  for (let f = 0; f < frames; f++) {
    const html = lane.html(f);
    if (f > 0 && html === cells[cells.length - 1]) continue;
    if (f > 0) changes.push(f);
    cells.push(html);
  }
  const { x, y, w, h } = lane.rect;
  const rows = Math.min(cells.length, Math.max(1, Math.floor(SHEET_MAX_H / h)));
  const cols = Math.ceil(cells.length / rows);
  const body = cells
    .map((html, i) => {
      const at = `left:${Math.floor(i / rows) * w}px;top:${(i % rows) * h}px`;
      const bg = lane.alpha ? "" : `<div class="fundo"></div>`;
      return `<div style="position:absolute;${at};width:${w}px;height:${h}px;overflow:hidden"><div style="position:absolute;left:${-x}px;top:${-y}px;width:${W}px;height:${H}px">${bg}${html}</div></div>`;
    })
    .join("");
  await draw(c, body, cols * w, rows * h, file);
  return { file, rect: lane.rect, alpha: lane.alpha, rows, changes };
}

/* ------------------------------------------------------------------ */
/* FFmpeg: uma cena                                                    */
/* ------------------------------------------------------------------ */

/** Imagem parada -> video infinito a 30 fps. */
const still = (pix: string) => `${TO_YUV}${pix},loop=-1:1:0,settb=1/${FPS},setpts=N`;

/** a+b+c... em arvore: o FFmpeg recusa expressao com mais de ~100 niveis, e a soma em fila gasta um por termo. */
export const sumExpr = (terms: string[]): string =>
  terms.length <= 2 ? terms.join("+") || "0" : `(${sumExpr(terms.slice(0, terms.length >> 1))})+(${sumExpr(terms.slice(terms.length >> 1))})`;

function sheetFilter(input: number, s: Sheet, label: string): string {
  const { w, h } = s.rect;
  const i = sumExpr(s.changes.map((f) => `gte(n,${f})`));
  return `[${input}:v]${still(s.alpha ? "yuva420p" : "yuv420p")},crop=${w}:${h}:'${w}*floor((${i})/${s.rows})':'${h}*mod(${i},${s.rows})'[${label}]`;
}

/**
 * Clipe no tempo da cena. O app roda em velocidade real; onde a fala precisa, o quadro fica parado: cada
 * espera so empurra os quadros seguintes, e o `fps` repete o ultimo no buraco.
 */
export function clipTiming(scene: ManifestScene): string {
  const map = scene.timeMap ?? [];
  let offset = Math.round((map[0]?.out ?? 0) * FPS) - Math.round((map[0]?.src ?? 0) * FPS);
  const terms = ["N", String(offset)];
  for (let i = 2; i < map.length; i += 2) {
    const src = Math.round(map[i].src * FPS);
    const hold = Math.round(map[i].out * FPS) - src - offset;
    if (hold <= 0) continue;
    terms.push(`${hold}*gt(N,${src})`);
    offset += hold;
  }
  return `settb=1/${FPS},setpts='${sumExpr(terms)}',fps=${FPS}:start_time=0`;
}

interface Visual { inputs: string[]; clip: string; sheets: Sheet[] }

async function encodeScene(v: Visual, frames: number, startFrame: number, totalFrames: number, out: string): Promise<FlickerCheck> {
  const filters = [`[0:v]${v.clip},tpad=stop=-1:stop_mode=clone[clip]`, ...v.sheets.map((s, i) => sheetFilter(i + 1, s, `s${i}`))];
  const tiles = v.sheets.map((s, i) => ({ s, label: `[s${i}]` })).filter((t) => !t.s.alpha);
  let last = "[clip]";
  if (tiles.length) {
    const layout = [CLIP, ...tiles.map((t) => t.s.rect)].map((r) => `${r.x}_${r.y}`).join("|");
    filters.push(`[clip]${tiles.map((t) => t.label).join("")}xstack=inputs=${tiles.length + 1}:layout=${layout}[tela]`);
    last = "[tela]";
  }
  v.sheets.forEach((s, i) => {
    if (!s.alpha) return;
    filters.push(`${last}[s${i}]overlay=${s.rect.x}:${s.rect.y}[o${i}]`);
    last = `[o${i}]`;
  });
  const accent = /^#[0-9a-f]{6}$/i.test(THEME.indigo) ? `0x${THEME.indigo.slice(1)}` : "0x6366F1";
  filters.push(
    `${last}drawbox=x=0:y=${H - 4}:w='max(2,(${startFrame}+t*${FPS})*iw/${totalFrames})':h=4:color=${accent}:t=fill,split[enc][chk]`,
    `[chk]scale=${CHECK_W}:${CHECK_H}:flags=area,format=gray[mini]`,
  );
  const check = new FlickerCheck();
  await ffmpeg(
    [
      // setts: o ultimo quadro as vezes saia do filtro com duracao zero e o MP4 o escondia na emenda.
      ...v.inputs, ...v.sheets.flatMap((s) => ["-i", s.file]),
      "-filter_complex", filters.join(";"),
      "-map", "[enc]", "-frames:v", String(frames), "-c:v", "libx264", "-threads", String(X264_THREADS), "-preset", "veryfast", "-crf", "15", "-bf", "0", "-pix_fmt", "yuv420p", ...COLOR_TAGS, "-bsf:v", `setts=duration=1/(${FPS}*TB)`, out,
      "-map", "[mini]", "-frames:v", String(frames), "-c:v", "rawvideo", "-f", "rawvideo", "pipe:1",
    ],
    check.push,
  );
  if (check.count !== frames) throw new Error(`cena com ${check.count} quadros, esperado ${frames}`);
  return check;
}

/* ------------------------------------------------------------------ */
/* Audio                                                               */
/* ------------------------------------------------------------------ */

/** Fala da cena no tempo certo, com o tamanho exato da cena (PCM: emendar nao desloca nada). */
async function sceneAudio(scene: ManifestScene): Promise<Buffer> {
  const out = Buffer.alloc(Math.round((scene.durationInFrames * AUDIO_HZ) / FPS) * 2);
  const chunks: Buffer[] = [];
  await ffmpeg(["-i", path.join(STUDIO, scene.audio), "-ac", "1", "-ar", String(AUDIO_HZ), "-f", "s16le", "pipe:1"], (c) => chunks.push(c));
  const pcm = Buffer.concat(chunks);
  const at = (sec: number) => Math.round(sec * AUDIO_HZ) * 2;
  for (const s of scene.audioSegments ?? [{ atSec: 0, fromSec: 0, toSec: scene.audioDurationSec }]) {
    pcm.copy(out, Math.min(out.length, at(s.atSec)), Math.min(pcm.length, at(s.fromSec)), Math.min(pcm.length, at(s.toSec)));
  }
  return out;
}

/** O quadro N do arquivo final tem de estar em N/30 s: qualquer desvio na emenda tira a fala do lugar. */
async function checkTiming(totalFrames: number): Promise<void> {
  const chunks: Buffer[] = [];
  await ffmpeg(["-i", OUT, "-map", "0:v:0", "-c", "copy", "-f", "framecrc", "pipe:1"], (c) => chunks.push(c));
  const lines = Buffer.concat(chunks).toString().split("\n");
  const [num, den] = lines.find((l) => l.startsWith("#tb 0:"))!.slice(7).split("/").map(Number);
  const packets = lines.filter((l) => l && !l.startsWith("#"));
  const hidden = packets.filter((l) => /F=0x[0-9A-F]*[4-7C-F]$/i.test(l.trim())).length; // marca "descartar" do MP4
  if (hidden) throw new Error(`${hidden} quadro(s) escondido(s) no arquivo final`);
  const at = packets.map((l) => (Number(l.split(",")[2]) * num) / den);
  const wrong = at.findIndex((sec, n) => Math.abs(sec - n / FPS) > 0.002);
  if (at.length !== totalFrames || wrong >= 0) throw new Error(`video fora do tempo: ${at.length} quadros (esperado ${totalFrames})${wrong >= 0 ? `, o quadro ${wrong} esta em ${at[wrong].toFixed(3)}s` : ""}`);
}

/* ------------------------------------------------------------------ */
/* Principal                                                           */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  const t0 = Date.now();
  const log = (msg: string) => console.log(`[render] ${msg} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  const manifest = JSON.parse(fs.readFileSync(path.join(STUDIO, "tmp", "manifest.json"), "utf8")) as RenderManifest;
  if (!manifest.scenes.length) throw new Error("manifesto vazio: rode o sync antes (node scripts/fv.mjs run all)");
  applyBrand(manifest.brand);
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });

  const starts = sceneStarts(manifest);
  const totalFrames = manifest.scenes.reduce((a, s) => a + s.durationInFrames, 0);
  const html = pageHtml();
  const canvases = await Promise.all(Array.from({ length: PAGES }, () => openCanvas(html)));
  try {
    const demoBg = path.join(TMP, "fundo-demo.png");
    await draw(canvases[0], demoBackdrop(), W, H, demoBg);
    const cardBg = path.join(TMP, "fundo-cartao.png");
    await draw(canvases[0], backdrop(), W, H, cardBg);
    await Promise.all(canvases.map(async (c) => {
      await setBackground(c, "fundo", demoBg);
      await setBackground(c, "fundo-cartao", cardBg);
    }));

    const free = [...canvases];
    const drawing = limiter(PAGES);
    const encoding = limiter(ENCODERS);
    const withCanvas = <T,>(fn: (c: Canvas) => Promise<T>) =>
      drawing(async () => {
        const c = free.pop()!;
        try {
          return await fn(c);
        } finally {
          free.push(c);
        }
      });

    const visual = async (scene: ManifestScene, index: number, dir: string): Promise<Visual> => {
      const frames = scene.durationInFrames;
      const sheets = (lanes: Lane[]) => withCanvas(async (c) => {
        const out: Sheet[] = [];
        for (const lane of lanes) out.push(await drawSheet(c, lane, frames, path.join(dir, `${lane.name}.png`)));
        return out;
      });
      if (scene.type === "demo") {
        return { inputs: ["-i", path.join(STUDIO, scene.clip!)], clip: clipTiming(scene), sheets: await sheets(demoLanes(manifest, index)) };
      }
      const card = (f: number) => (scene.type === "intro" ? introCard : outroCard)(manifest, f);
      const last = cardSettledFrame(card, frames);
      const [cardSheets] = await Promise.all([
        sheets(cardLanes(scene)),
        ...Array.from({ length: last + 1 }, (_, f) => withCanvas((c) => draw(c, `<div class="fundo-cartao"></div>${card(f)}`, W, H, path.join(dir, `q${String(f).padStart(4, "0")}.png`)))),
      ]);
      return {
        inputs: ["-framerate", String(FPS), "-i", path.join(dir, "q%04d.png")],
        clip: `${TO_YUV}yuv420p,settb=1/${FPS},setpts=N`,
        sheets: cardSheets,
      };
    };

    const flicker: string[] = [];
    const audio = path.join(TMP, "audio.m4a");
    const audioReady = (async () => {
      const pcm = path.join(TMP, "audio.pcm");
      const one = limiter(2);
      fs.writeFileSync(pcm, Buffer.concat(await Promise.all(manifest.scenes.map((s) => one(() => sceneAudio(s))))));
      await ffmpeg(["-f", "s16le", "-ar", String(AUDIO_HZ), "-ac", "1", "-i", pcm, "-c:a", "aac", "-b:a", "192k", audio]);
    })();
    const [files] = await Promise.all([Promise.all(
      manifest.scenes.map(async (scene, i) => {
        const dir = path.join(TMP, scene.id);
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, "cena.mp4");
        const v = await visual(scene, i, dir);
        const check = await encoding(() => encodeScene(v, scene.durationInFrames, starts[i], totalFrames, file));
        for (const f of check.bad) flicker.push(`${scene.id} em ${((starts[i] + f) / FPS).toFixed(2)}s`);
        return file;
      }),
    ), audioReady]);
    log(`${files.length} cenas montadas`);

    const list = path.join(TMP, "cenas.txt");
    fs.writeFileSync(list, files.map((f, i) => `file '${f.split(path.sep).join("/").replace(/'/g, "'\\''")}'\nduration ${manifest.scenes[i].durationInFrames / FPS}`).join("\n"));
    await ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-i", audio, "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-movflags", "+faststart", OUT]);
    await checkTiming(totalFrames);
    if (flicker.length) console.log(`[render] AVISO: a gravacao do app muda e volta em menos de 0,2s em ${flicker.slice(0, 8).join(", ")}: olhe esses instantes e regrave a cena se nao for do app`);
    log(`${totalFrames} quadros conferidos -> ${path.relative(STUDIO, OUT)}`);
  } finally {
    await Promise.all(canvases.map((c) => c.browser.close().catch(() => undefined)));
  }
  if (!process.env.FV_KEEP_TMP) fs.rmSync(TMP, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(`[render] ERRO: ${(err as Error).message}`);
  process.exit(1);
});
