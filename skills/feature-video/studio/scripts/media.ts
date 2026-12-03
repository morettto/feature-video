/**
 * media.ts - localiza ffmpeg/ffprobe sem exigir instalacao no sistema.
 * Ordem: FV_FFMPEG/FV_FFPROBE -> FFmpeg embutido no Remotion (@remotion/compositor-*) -> PATH.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const STUDIO_ROOT = path.resolve(__dirname, "..");
const EXT = process.platform === "win32" ? ".exe" : "";

function bundled(name: "ffmpeg" | "ffprobe"): string | null {
  const base = path.join(STUDIO_ROOT, "node_modules", "@remotion");
  if (!fs.existsSync(base)) return null;
  for (const dir of fs.readdirSync(base).filter((n) => n.startsWith("compositor-"))) {
    const bin = path.join(base, dir, `${name}${EXT}`);
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

export function mediaBinary(name: "ffmpeg" | "ffprobe"): string {
  const fromEnv = name === "ffmpeg" ? process.env.FV_FFMPEG : process.env.FV_FFPROBE;
  if (fromEnv && (fromEnv === name || fs.existsSync(fromEnv))) return fromEnv;
  return bundled(name) ?? name;
}

/** Confere se o binario responde (usado pelo diagnostico do sync). */
export function mediaWorks(name: "ffmpeg" | "ffprobe"): boolean {
  const r = spawnSync(mediaBinary(name), ["-version"], { encoding: "utf8", windowsHide: true });
  return r.status === 0;
}
