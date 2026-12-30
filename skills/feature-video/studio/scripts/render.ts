/**
 * render.ts - manifesto -> out/<feature>/<feature>.mp4 (1920x1080, 30 quadros por segundo, H.264, AAC).
 *
 *  1. O Chromium desenha cada ESTADO do quadro uma vez só (canvas.ts). Estado repetido não é redesenhado.
 *  2. O FFmpeg monta cada trecho: `concat` põe cada imagem pelo tempo dela e `xstack` junta app, legenda e canhoto.
 *     Só o mouse e as marcações passam por `overlay`, que é a parte cara. Trechos em paralelo, sem lotar o computador.
 *  3. Os trechos são emendados sem recodificar, com a voz. Por isso `-bf 0`: com quadros B a emenda perde o tempo de
 *     um quadro por trecho e a imagem adianta em relação à fala.
 *
 * Trecho que não mudou é reaproveitado. No fim, o instante de cada quadro do arquivo é conferido.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { APP, bend, BODY, CANVAS, CAPTIONS, caption, criterionCard, criterionIndex, CURSOR, cursorSheet, introCard, notes, notices, outroCard, rail, RAIL } from "../src/frames";
import { FPS, SCALE, type Chapter, type Manifest, type Move } from "../src/types";
import { Canvas } from "./canvas";
import { AUDIO_HZ, ffmpeg, limiter, move, remove, sumExpr, workersFor } from "./media";
import { delivered, RAW, STUDIO, TMP } from "./video";

const PARTS = path.join(TMP, "trechos");
/** Com a leitura em uma tarefa e o x264 em duas, cada montagem usa 2,6 núcleos, que é o que workersFor conta. */
const ONE_THREAD = ["-threads", "1"];
// reinit_filter 0: se uma imagem vem com outro tamanho, o FFmpeg refaria todos os filtros no meio do trecho. Com o tpad sem
// fim isso nunca acaba, e a conta de quadros do mouse e das marcas voltaria a zero. O scale da faixa já acerta o tamanho.
export const IMAGES = [...ONE_THREAD, "-reinit_filter", "0", "-f", "concat", "-safe", "0", "-i"];
/** Cores do navegador para o padrão de vídeo HD (BT.709, faixa limitada). O JPEG da gravação vem em BT.601. */
const TO_YUV = "scale=out_color_matrix=bt709:out_range=tv,format=";
export const JPEG_TO_YUV = `scale=${APP.width}:${APP.height}:flags=lanczos:in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p`;
const COLOR_TAGS = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"];

const sha = (...parts: string[]) => crypto.createHash("sha1").update(parts.join("\0")).digest("hex").slice(0, 16);

/* ------------------------------------------------------------------ */
/* Faixas: uma imagem por estado, cada uma pelo tempo dela              */
/* ------------------------------------------------------------------ */

interface Lane { file: string; frames: number }
type Piece = { file: string; frames: number };

/** Junta quadros iguais seguidos. */
function runs<T>(frames: number, at: (f: number) => T): { value: T; frames: number }[] {
  const out: { value: T; frames: number }[] = [];
  for (let f = 0; f < frames; f++) {
    const value = at(f);
    const last = out[out.length - 1];
    if (last && last.value === value) last.frames++;
    else out.push({ value, frames: 1 });
  }
  return out;
}

/** `option framerate`: sem ela o FFmpeg arredonda o tempo de cada imagem para 1/25 s e engole quadros da rolagem. */
function writeLane(name: string, pieces: Piece[]): Lane {
  const file = path.join(PARTS, `${name}.txt`);
  const quote = (f: string) => f.split(path.sep).join("/").replace(/'/g, "'\\''");
  fs.writeFileSync(file, `ffconcat version 1.0\n${pieces.map((p) => `file '${quote(path.relative(PARTS, p.file))}'\noption framerate ${FPS}\nduration ${(p.frames / FPS).toFixed(6)}`).join("\n")}\n`);
  return { file, frames: pieces.reduce((n, p) => n + p.frames, 0) };
}

async function drawn(canvas: Canvas, name: string, frames: number, size: { width: number; height: number }, html: (f: number) => string): Promise<Lane> {
  const states = runs(frames, html);
  const files = await Promise.all(states.map((s) => canvas.draw(s.value, size.width, size.height)));
  return writeLane(name, states.map((s, i) => ({ file: files[i], frames: s.frames })));
}

/** Entrada de uma faixa: imagens -> vídeo de 30 quadros por segundo. O último estado fica até o fim. */
export const lane = (input: number, convert: string, label: string) => `[${input}:v]${convert},fps=${FPS},tpad=stop=-1:stop_mode=clone[${label}]`;

/* ------------------------------------------------------------------ */
/* Mouse                                                               */
/* ------------------------------------------------------------------ */

/** Posição do mouse (px do vídeo) em função do quadro `n`: a mesma conta de mouseAt (frames.ts). */
export function mouseExpr(moves: Move[], axis: "x" | "y"): string {
  const terms = [String((axis === "x" ? moves[0].x1 : moves[0].y1) * SCALE)];
  for (const m of moves.slice(1)) {
    if (m.x0 === m.x1 && m.y0 === m.y1) continue; // só trocou de formato
    const d = (axis === "x" ? m.x1 - m.x0 : m.y1 - m.y0) * SCALE;
    const b = bend(m)[axis] * SCALE;
    terms.push(`(0*st(0,clip((n-${m.from - 1})/${m.to - m.from},0,1))+0*st(1,ld(0)*ld(0)*ld(0)*(10-15*ld(0)+6*ld(0)*ld(0)))+${d.toFixed(3)}*ld(1)+${b.toFixed(3)}*sin(PI*ld(1)))`);
  }
  return sumExpr(terms);
}

/** Qual desenho da folha do cursor aparece em cada quadro. */
function cursorCell(moves: Move[], clicks: number[]): { col: string; row: string } {
  const half = (axis: "x" | "y") => `floor(mod(${mouseExpr(moves, axis)},2)*2)`;
  const wave = sumExpr(clicks.map((c) => `between(n,${c},${c + CURSOR.ripple - 1})*(${CURSOR.sub * CURSOR.sub}+n-${c})`));
  const row = sumExpr(moves.map((m, i) => ({ m, until: moves[i + 1]?.from ?? 1e9 })).filter(({ m }) => m.pointer !== "default").map(({ m, until }) => `between(n,${m.to - 1},${until - 1})*${CURSOR.shapes.indexOf(m.pointer)}`));
  return { col: `if(${wave},${wave},${half("x")}+${CURSOR.sub}*${half("y")})`, row };
}

/* ------------------------------------------------------------------ */
/* Trechos                                                             */
/* ------------------------------------------------------------------ */

interface Part { name: string; frames: number; key: string; inputs: string[]; filters: string[] }

const x264 = ["-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "16", "-bf", "0", "-g", "150", "-pix_fmt", "yuv420p", ...COLOR_TAGS];

async function cardPart(canvas: Canvas, m: Manifest, c: Chapter): Promise<Part> {
  const index = criterionIndex(m, c);
  const body = (f: number) => (c.kind === "intro" ? introCard(m, c.cues, f) : c.kind === "outro" ? outroCard(m, f) : criterionCard(m, index, c.cues, f));
  const [left, right] = await Promise.all([drawn(canvas, `${c.id}.cartao`, c.card, BODY, body), drawn(canvas, `${c.id}.canhoto`, c.card, RAIL, () => rail(m, index))]);
  return {
    name: `${c.id}.cartao`, frames: c.card, key: sha(...[left, right].map((l) => fs.readFileSync(l.file, "utf8"))),
    inputs: [left, right].flatMap((l) => [...IMAGES, l.file]),
    filters: [lane(0, `${TO_YUV}yuv420p`, "a"), lane(1, `${TO_YUV}yuv420p`, "b"), "[a][b]hstack[tela]"],
  };
}

async function appPart(canvas: Canvas, m: Manifest, c: Chapter): Promise<Part> {
  const d = c.demo!;
  const frames = c.frames - c.card;
  const index = criterionIndex(m, c);
  const text = (f: number) => {
    const k = Math.max(0, c.captions.findLastIndex((x) => x.from - c.card <= f));
    return caption(c.captions[k].text, k + 1, c.captions.length, d.urls.findLast((u) => u.at <= f)!.url, notices(d, f));
  };
  const app = writeLane(`${c.id}.app`, runs(frames, (f) => d.source[f]).map((r) => ({ file: path.join(RAW, c.id, `${r.value}.jpg`), frames: r.frames })));
  const [marks, words, stub, cursor] = await Promise.all([
    drawn(canvas, `${c.id}.marcas`, frames, APP, (f) => notes(d, f)),
    drawn(canvas, `${c.id}.legenda`, frames, CAPTIONS, text),
    drawn(canvas, `${c.id}.canhoto-app`, frames, RAIL, () => rail(m, index)),
    canvas.draw(cursorSheet(), (CURSOR.sub ** 2 + CURSOR.ripple) * CURSOR.cell, CURSOR.shapes.length * CURSOR.cell),
  ]);
  const busy = runs(frames, (f) => notes(d, f) !== "").reduce<{ at: number; out: string[] }>((s, r) => {
    if (r.value) s.out.push(`between(n,${s.at},${s.at + r.frames - 1})`);
    return { at: s.at + r.frames, out: s.out };
  }, { at: 0, out: [] }).out;
  const { col, row } = cursorCell(d.moves, d.clicks);
  const S = CURSOR.cell;
  const spot = (axis: "x" | "y") => `2*floor((${mouseExpr(d.moves, axis)})/2)-${S / 2}`;
  const lanes = [app, marks, words, stub];
  return {
    name: `${c.id}.app`, frames, key: sha(...lanes.map((l) => fs.readFileSync(l.file, "utf8")), cursor, JSON.stringify([d.moves, d.clicks]), String(fs.statSync(path.join(RAW, `${c.id}.json`)).mtimeMs)),
    inputs: [...lanes.flatMap((l) => [...IMAGES, l.file]), ...ONE_THREAD, "-i", cursor],
    filters: [
      lane(0, JPEG_TO_YUV, "app"),
      lane(1, `${TO_YUV}yuva420p`, "marcas"),
      lane(2, `${TO_YUV}yuv420p`, "legenda"),
      lane(3, `${TO_YUV}yuv420p`, "canhoto"),
      `[4:v]${TO_YUV}yuva420p,loop=-1:1:0,settb=1/${FPS},setpts=N,crop=${S}:${S}:'${S}*(${col})':'${S}*(${row})'[mouse]`,
      `[app][marcas]overlay=enable='${sumExpr(busy)}'[a]`,
      `[a][mouse]overlay=x='${spot("x")}':y='${spot("y")}'[b]`,
      `[b][legenda][canhoto]xstack=inputs=3:layout=0_0|0_${CAPTIONS.y}|${RAIL.x}_0[tela]`,
    ],
  };
}

async function encode(p: Part, file: string): Promise<void> {
  const script = path.join(PARTS, `${p.name}.filtro`);
  fs.writeFileSync(script, p.filters.join(";\n"));
  // setts: o último quadro às vezes sai do filtro com duração zero e o MP4 o esconde na emenda
  const written = await ffmpeg([...p.inputs, "-/filter_complex", script, "-map", "[tela]", "-frames:v", String(p.frames), ...x264, "-bsf:v", `setts=duration=1/(${FPS}*TB)`, `${file}.parte.mp4`]);
  if (written !== p.frames) throw new Error(`${p.name}: ${written} quadros, esperava ${p.frames}`);
  await move(`${file}.parte.mp4`, file);
}

/* ------------------------------------------------------------------ */
/* Arquivo final                                                       */
/* ------------------------------------------------------------------ */

/** O quadro N do arquivo tem de estar em N/30 s: qualquer desvio na emenda tira a fala do lugar. */
async function checkTiming(video: string, totalFrames: number): Promise<void> {
  const chunks: Buffer[] = [];
  await ffmpeg(["-i", video, "-map", "0:v:0", "-c", "copy", "-f", "framecrc", "pipe:1"], (c) => chunks.push(c));
  const rows = Buffer.concat(chunks).toString().split("\n");
  const [num, den] = rows.find((l) => l.startsWith("#tb 0:"))!.slice(7).split("/").map(Number);
  const packets = rows.filter((l) => l && !l.startsWith("#"));
  const hidden = packets.filter((l) => /F=0x[0-9A-F]*[4-7C-F]$/i.test(l.trim())).length; // marca "descartar" do MP4
  if (hidden) throw new Error(`${hidden} quadro(s) escondido(s) no arquivo final`);
  const at = packets.map((l) => (Number(l.split(",")[2]) * num) / den);
  const wrong = at.findIndex((sec, n) => Math.abs(sec - n / FPS) > 0.002);
  if (at.length !== totalFrames || wrong >= 0) throw new Error(`vídeo fora do tempo: ${at.length} quadros (esperado ${totalFrames})${wrong >= 0 ? `, o quadro ${wrong} está em ${at[wrong].toFixed(3)}s` : ""}`);
}

/** Capítulos navegáveis no player, um por critério. */
function chapterMarks(m: Manifest): string {
  const file = path.join(PARTS, "capitulos.txt");
  let at = 0;
  const title = (c: Chapter) => (c.kind === "intro" ? "Abertura" : c.kind === "outro" ? "Encerramento" : `${criterionIndex(m, c) + 1}. ${m.criteria[criterionIndex(m, c)].name}`);
  const rows = m.chapters.map((c) => {
    const from = at;
    at += c.frames;
    return `[CHAPTER]\nTIMEBASE=1/${FPS}\nSTART=${from}\nEND=${at}\ntitle=${title(c).replace(/([=;#\\])/g, "\\$1")}`;
  });
  fs.writeFileSync(file, `;FFMETADATA1\ntitle=${m.title.replace(/([=;#\\])/g, "\\$1")}\n${rows.join("\n")}\n`);
  return file;
}

async function main(): Promise<void> {
  const t0 = Date.now();
  const log = (msg: string) => console.log(`[video] ${msg} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  const m = JSON.parse(fs.readFileSync(path.join(TMP, "manifest.json"), "utf8")) as Manifest;
  fs.mkdirSync(PARTS, { recursive: true });
  const video = delivered(m, ".mp4");
  fs.mkdirSync(path.dirname(video), { recursive: true });
  const total = m.chapters.reduce((n, c) => n + c.frames, 0);

  const audio = path.join(PARTS, "voz.m4a");
  const audioReady = ffmpeg(["-f", "s16le", "-ar", String(AUDIO_HZ), "-ac", "1", "-i", path.join(TMP, "voz.pcm"), "-c:a", "aac", "-b:a", "160k", audio]);

  const jobs = m.chapters.flatMap((c) => (c.demo ? [{ c, app: false }, { c, app: true }] : [{ c, app: false }]));
  const canvas = new Canvas(workersFor("montagem", jobs.length), m.brand?.accent);
  const slot = limiter(workersFor("montagem", jobs.length));
  let reused = 0;
  try {
    const files = await Promise.all(jobs.map(async ({ c, app }) => {
      const part = await (app ? appPart : cardPart)(canvas, m, c);
      const file = path.join(PARTS, `${part.name}-${sha(part.key, part.filters.join(";"), x264.join(" "), String(part.frames))}.mp4`);
      if (fs.existsSync(file)) {
        reused++;
        return file;
      }
      for (const f of fs.readdirSync(PARTS)) if (f.startsWith(`${part.name}-`)) remove(path.join(PARTS, f)); // versão antiga deste trecho
      await slot(() => encode(part, file));
      return file;
    }));
    await audioReady;
    log(`${files.length} trechos montados${reused ? `, ${reused} reaproveitados` : ""}`);

    const list = path.join(PARTS, "trechos.txt");
    const ready = path.join(PARTS, "pronto.mp4"); // o vídeo anterior só sai do lugar quando o novo passou na conferência
    const frames = jobs.map(({ c, app }) => (app ? c.frames - c.card : c.card));
    fs.writeFileSync(list, files.map((f, i) => `file '${path.basename(f)}'\nduration ${(frames[i] / FPS).toFixed(6)}`).join("\n"));
    await ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-i", audio, "-i", chapterMarks(m), "-map", "0:v:0", "-map", "1:a:0", "-map_metadata", "2", "-map_chapters", "2", "-c", "copy", "-movflags", "+faststart", ready]);
    await checkTiming(ready, total);
    await move(ready, video);
    log(`${Math.floor(total / FPS / 60)}:${String(Math.round((total / FPS) % 60)).padStart(2, "0")} de vídeo, ${(fs.statSync(video).size / 2 ** 20).toFixed(1)} MB -> ${path.relative(STUDIO, video)}`);
  } finally {
    await canvas.close();
  }
}

if (require.main === module)
  main().catch((err) => {
    console.error(`[video] ERRO: ${(err as Error).message}`);
    process.exit(1);
  });

export { CANVAS };
