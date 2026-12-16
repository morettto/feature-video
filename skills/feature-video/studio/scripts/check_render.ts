/**
 * check_render.ts - confere o MP4 pronto, quadro a quadro, atras de "piscadas": a tela muda por ate
 * 6 quadros (0,2s) e volta a ser o que era (quadro em mosaico, bloco vazio, tela branca). Sai com codigo 3 se achar.
 * O que ja pisca no clipe gravado (modal abrindo, pagina se montando) e do app, nao do render: nao conta.
 *
 * Uso: npx tsx scripts/check_render.ts [arquivo.mp4]
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { sourceTimeAt, type RenderManifest } from "../src/types";
import { mediaBinary } from "./media";

const PUBLIC = path.join(__dirname, "..", "public");
const MANIFEST = path.join(__dirname, "..", "src", "manifest.json");

const W = 320;
const H = 180;
const SIZE = W * H;
const MAX_RUN = 6;
/** Fracao do quadro que muda e volta para contar como piscada. Medido: video limpo chega a 0,5% (legenda, cursor); bloco vazio sobre pagina clara da 3%. */
const MIN_AREA = 0.01;

/** Fracao de pixels que mudou de `before` para `now` e voltou em `after`. */
function flashArea(before: Uint8Array, now: Uint8Array, after: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < SIZE; i++) if (Math.abs(now[i] - before[i]) > 24 && Math.abs(after[i] - before[i]) < 8) n++;
  return n / SIZE;
}

/** Quadros de `file` que piscam. */
async function flashes(file: string): Promise<{ bad: Set<number>; count: number }> {
  const ff = spawn(mediaBinary("ffmpeg"), ["-nostdin", "-v", "error", "-i", file, "-an", "-vf", `scale=${W}:${H}:flags=area`, "-pix_fmt", "gray", "-c:v", "rawvideo", "-f", "image2pipe", "-"], { windowsHide: true });
  let err = "";
  ff.stderr.on("data", (d) => (err += d));
  const closed = new Promise<number | null>((r) => ff.on("close", r).on("error", () => r(1)));
  const window: Uint8Array[] = []; // ultimos MAX_RUN + 2 quadros
  const bad = new Set<number>();
  let pending = Buffer.alloc(0);
  let count = 0;
  for await (const chunk of ff.stdout) {
    pending = Buffer.concat([pending, chunk as Buffer]);
    while (pending.length >= SIZE) {
      window.push(Uint8Array.from(pending.subarray(0, SIZE)));
      pending = pending.subarray(SIZE);
      if (window.length > MAX_RUN + 2) window.shift();
      const after = window[window.length - 1];
      const before = window.length - 3; // indice do quadro anterior a uma piscada de 1 quadro
      for (let run = 1; before - run + 1 >= 0; run++) {
        const start = before - run + 1;
        let all = true;
        for (let j = start + 1; j <= start + run && all; j++) all = flashArea(window[start], window[j], after) >= MIN_AREA;
        if (all) for (let j = 1; j <= run; j++) bad.add(count - run - 1 + j);
      }
      count++;
    }
  }
  if ((await closed) !== 0 || count === 0) throw new Error(`nao consegui ler ${file}: ${err.trim().split(/\r?\n/)[0] ?? ""}`);
  return { bad, count };
}

/** Tira de `bad` (quadros do video final) o que tambem pisca no clipe gravado daquele instante. */
async function dropAppMotion(bad: Set<number>): Promise<void> {
  const { scenes, transitionFrames, fps } = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as RenderManifest;
  let start = 0;
  for (const scene of scenes) {
    const mine = [...bad].filter((f) => f >= start && f < start + scene.durationInFrames);
    if (mine.length && scene.videoPublicPath) {
      const clip = (await flashes(path.join(PUBLIC, scene.videoPublicPath))).bad;
      for (const f of mine) {
        const src = Math.round(sourceTimeAt(scene.timeMap ?? [], (f - start) / fps) * fps);
        if ([-1, 0, 1].some((d) => clip.has(src + d))) bad.delete(f);
      }
    }
    start += scene.durationInFrames - transitionFrames;
  }
}

async function main(): Promise<number> {
  const arg = process.argv[2];
  const { bad, count } = await flashes(path.resolve(arg ?? path.join(__dirname, "..", "out", "feature-demo.mp4")));
  if (bad.size && !arg) await dropAppMotion(bad); // um MP4 avulso nao tem os clipes para comparar
  if (bad.size === 0) {
    console.log(`[check] imagem estavel: ${count} quadros conferidos, nenhuma piscada`);
    return 0;
  }
  const times = [...bad].sort((a, b) => a - b).map((f) => `${(f / 30).toFixed(2)}s`);
  console.error(`[check] ${bad.size} de ${count} quadros piscam: ${times.slice(0, 12).join(", ")}${times.length > 12 ? "..." : ""}`);
  return 3;
}

main()
  .catch((e: Error) => (console.error(`[check] ${e.message}`), 1))
  .then((code) => process.exit(code));
