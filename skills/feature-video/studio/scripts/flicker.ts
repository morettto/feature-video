/**
 * flicker.ts - tira as piscadas: a tela muda por um instante e volta a ser o que era (a página clara entre dois modais,
 * um "Carregando" de 0,1 s). Ao vivo passa batido; no vídeo parece defeito. No lugar da piscada fica o quadro de antes.
 */
import path from "node:path";
import { ffmpeg } from "./media";

const [W, H] = [320, 180];
const SIZE = W * H;
const MAX_RUN = 6;
/** Parte da tela que muda e volta para contar como piscada. Letra digitada e mouse em cima de botão ficam abaixo de 0,5%. */
const MIN_AREA = 0.01;

/** Miniatura em cinza de cada quadro gravado. */
export async function thumbnails(dir: string, count: number): Promise<Uint8Array[]> {
  const chunks: Buffer[] = [];
  await ffmpeg(["-framerate", "30", "-start_number", "0", "-i", path.join(dir, "%d.jpg"), "-vf", `scale=${W}:${H}:flags=area,format=gray`, "-f", "rawvideo", "pipe:1"], (c) => chunks.push(c));
  const all = Buffer.concat(chunks);
  if (all.length !== count * SIZE) throw new Error(`gravação incompleta em ${dir}: ${all.length / SIZE} de ${count} quadros. Rode de novo`);
  return Array.from({ length: count }, (_, i) => all.subarray(i * SIZE, (i + 1) * SIZE));
}

/** Parte dos pixels que mudou de `before` para `now` e voltou em `after`. */
function flashArea(before: Uint8Array, now: Uint8Array, after: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < before.length; i++) if (Math.abs(now[i] - before[i]) > 24 && Math.abs(after[i] - before[i]) < 8) n++;
  return n / before.length;
}

/** `source` sem as piscadas de até 0,2 s. `moving`: quadros de rolagem, que mudam e voltam de propósito. */
export function steady(source: number[], thumbs: Uint8Array[], moving: (frame: number) => boolean): { source: number[]; removed: number } {
  const runs: { frame: number; n: number }[] = [];
  for (const frame of source) {
    const last = runs[runs.length - 1];
    if (last?.frame === frame) last.n++;
    else runs.push({ frame, n: 1 });
  }
  let removed = 0;
  for (let i = 0; i < runs.length; i++) {
    let size = 0;
    // o maior trecho que começa logo depois de `i`, dura até 0,2 s e termina numa tela igual à de antes
    let until = 0;
    for (let j = i + 1; j + 1 < runs.length && (size += runs[j].n) <= MAX_RUN; j++) {
      if (moving(runs[j].frame) || moving(runs[j + 1].frame)) break;
      const flash = runs.slice(i + 1, j + 1).every((r) => flashArea(thumbs[runs[i].frame], thumbs[r.frame], thumbs[runs[j + 1].frame]) >= MIN_AREA);
      if (flash) until = j;
    }
    if (!until) continue;
    const gone = runs.splice(i + 1, until - i);
    removed += gone.length;
    runs[i].n += gone.reduce((n, r) => n + r.n, 0);
    i--; // pode haver outra logo em seguida
  }
  return { source: runs.flatMap((r) => Array<number>(r.n).fill(r.frame)), removed };
}
