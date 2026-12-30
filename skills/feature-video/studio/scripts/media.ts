/**
 * media.ts - o FFmpeg da skill. O fv.mjs instala um FFmpeg completo no estúdio (pacote imageio-ffmpeg) e passa
 * o caminho em FV_FFMPEG; ninguém precisa ter FFmpeg no sistema.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { STUDIO } from "./video";

export const FFMPEG = process.env.FV_FFMPEG || "ffmpeg";
export const AUDIO_HZ = 48000;

/** Erro que ninguém previu é da skill, não do roteiro. O fv.mjs reconhece este código e repete a etapa uma vez. */
const INTERNAL = 70;
process.on("uncaughtException", (e) => {
  console.error(`ERRO INTERNO da skill (não é do roteiro): ${e instanceof Error ? e.stack : e}`);
  process.exit(INTERNAL);
});

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Deixa a pasta vazia sem apagar a própria pasta. O estúdio fica dentro do projeto, e o servidor do Vite vigia
 * tudo o que há nele: uma pasta apagada e recriada na mesma hora o deixa em laço no Windows, com mais de dois
 * núcleos ocupados até alguém o reiniciar.
 */
export function emptyDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  for (const n of fs.readdirSync(dir)) remove(path.join(dir, n));
}

/** No Windows, o antivírus e o OneDrive seguram por um instante um arquivo que acabou de ser escrito: as duas funções insistem. */
export const remove = (file: string) => fs.rmSync(file, { recursive: true, force: true, maxRetries: 10 });

export async function move(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (i === 20) throw new Error(`não consegui gravar ${to} (${(e as NodeJS.ErrnoException).code}). Se ele está aberto em outro programa, como um player de vídeo, peça para fechar e rode de novo`);
      await sleep(250);
    }
  }
}

/**
 * Sozinho, o FFmpeg abre uma tarefa por núcleo do computador em cada filtro e em cada arquivo lido. Num Ryzen de 24
 * threads, isso gastava 70% mais processador na montagem e três vezes mais nas provas, e ainda demorava mais.
 */
const FEW_THREADS = ["-filter_threads", "1", "-filter_complex_threads", "1"];

/**
 * Roda o FFmpeg e devolve quantos quadros de vídeo ele escreveu. `onData` recebe a saída padrão (pipe:1). Os caminhos vão
 * a partir do estúdio: "#" e "%" têm outro sentido para o FFmpeg, e a pasta do projeto pode se chamar "C#" ou "100%".
 */
export function ffmpeg(args: string[], onData?: (chunk: Buffer) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ["-nostdin", "-hide_banner", "-v", "error", "-stats", "-y", ...FEW_THREADS, ...args.map((a) => a.replaceAll(STUDIO + path.sep, ""))], {
      cwd: STUDIO,
      windowsHide: true,
      stdio: ["ignore", onData ? "pipe" : "ignore", "pipe"],
    });
    let err = "";
    child.stderr!.on("data", (d) => (err = (err + d).slice(-8000)));
    if (onData) child.stdout!.on("data", onData);
    child.on("error", (e) => reject(new Error(`não consegui rodar o FFmpeg (${e.message}). Rode: node scripts/fv.mjs setup`)));
    child.on("close", (code) => {
      const frames = [...err.matchAll(/frame=\s*(\d+)/g)].pop();
      if (code === 0) return resolve(frames ? Number(frames[1]) : 0);
      const why = err.split(/[\r\n]+/).filter((l) => l.trim() && !/^(frame|size)=/.test(l.trim()));
      reject(new Error(`ffmpeg falhou (${code}): ${why.slice(-3).join(" | ")}`));
    });
  });
}

/** Áudio decodificado em mono 16 bits. O tamanho dele é a duração exata (o cabeçalho do MP3 é só estimativa). */
export async function decodePcm(file: string, sampleRate: number, tempo = 1): Promise<Int16Array> {
  const chunks: Buffer[] = [];
  await ffmpeg(["-i", file, ...(tempo === 1 ? [] : ["-af", `atempo=${tempo.toFixed(3)}`]), "-ac", "1", "-ar", String(sampleRate), "-f", "s16le", "pipe:1"], (c) => chunks.push(c));
  const buf = Buffer.concat(chunks);
  return new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length & ~1)));
}

/** a+b+c... em árvore: o FFmpeg recusa expressão com mais de ~100 níveis, e a soma em fila gasta um por termo. */
export const sumExpr = (terms: string[]): string =>
  terms.length <= 2 ? terms.join("+") || "0" : `(${sumExpr(terms.slice(0, terms.length >> 1))})+(${sumExpr(terms.slice(terms.length >> 1))})`;

/** No máximo `n` tarefas ao mesmo tempo. */
export function limiter(n: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (running >= n) await new Promise<void>((r) => waiting.push(r));
    else running++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

/**
 * Quantos processos pesados rodam juntos sem tomar conta do computador: no máximo dois terços dos núcleos e metade da
 * memória livre (FV_FREE_MB, já sem a parte que a voz clonada vai usar). FV_WORKERS força um número.
 * Navegador: com 8 threads, gravar 5 critérios leva 66 s com 1, 43 s com 2 e 36 s com 4, com a mesma fluidez. Com 4
 * threads, 2 levam 45 s; com 3 a captura já perde quadros.
 * Montagem: com 8 threads, 2 juntas levam 30 s em vez de 40 s; com 4 threads não ganham nada. Com 24, 3 são mais lentas
 * que 2, porque codificar 1080p é limitado pela memória.
 */
export function workersFor(what: "navegador" | "montagem", jobs: number): number {
  const need = { navegador: { cores: 1.3, mb: 450, max: 4 }, montagem: { cores: 2.6, mb: 500, max: 2 } }[what];
  const cores = (os.availableParallelism() * 2) / 3;
  const freeMb = Number(process.env.FV_FREE_MB ?? (process.availableMemory?.() ?? os.freemem()) / 2 ** 20);
  const fit = Number(process.env.FV_WORKERS) || Math.min(need.max, cores / need.cores, freeMb / 2 / need.mb);
  return Math.max(1, Math.min(jobs, Math.floor(fit)));
}
