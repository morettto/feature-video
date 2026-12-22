/**
 * media.ts - o FFmpeg da skill. O fv.mjs instala um FFmpeg completo no estudio (pacote imageio-ffmpeg) e passa
 * o caminho em FV_FFMPEG; ninguem precisa ter FFmpeg no sistema.
 */
import { spawn } from "node:child_process";

export const FFMPEG = process.env.FV_FFMPEG || "ffmpeg";

/**
 * Roda o FFmpeg e devolve quantos quadros de video ele escreveu. `onData` recebe a saida padrao (pipe:1).
 */
export function ffmpeg(args: string[], onData?: (chunk: Buffer) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ["-nostdin", "-hide_banner", "-v", "error", "-stats", "-y", ...args], {
      windowsHide: true,
      stdio: ["ignore", onData ? "pipe" : "ignore", "pipe"],
    });
    let err = "";
    child.stderr!.on("data", (d) => (err = (err + d).slice(-8000)));
    if (onData) child.stdout!.on("data", onData);
    child.on("error", (e) => reject(new Error(`nao consegui rodar o FFmpeg (${e.message}). Rode: node scripts/fv.mjs setup`)));
    child.on("close", (code) => {
      const frames = [...err.matchAll(/frame=\s*(\d+)/g)].pop();
      if (code === 0) return resolve(frames ? Number(frames[1]) : 0);
      const why = err.split(/[\r\n]+/).filter((l) => l.trim() && !/^(frame|size)=/.test(l.trim()));
      reject(new Error(`ffmpeg falhou (${code}): ${why.slice(-3).join(" | ")}`));
    });
  });
}

/** Audio decodificado em mono 16 bits. O tamanho dele e a duracao exata (o cabecalho do MP3 e so estimativa). */
export async function decodePcm(file: string, sampleRate: number): Promise<Int16Array> {
  const chunks: Buffer[] = [];
  await ffmpeg(["-i", file, "-ac", "1", "-ar", String(sampleRate), "-f", "s16le", "pipe:1"], (c) => chunks.push(c));
  const buf = Buffer.concat(chunks);
  return new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length & ~1)));
}

/** No maximo `n` tarefas ao mesmo tempo. */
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
