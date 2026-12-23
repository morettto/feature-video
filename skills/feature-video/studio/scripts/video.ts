/** O que o roteiro (tmp/roteiro.ts) importa. Veja references/roteiro.md. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Line, Video } from "../src/types";
import { plain } from "./facts";

export type { Criterion, Step, Video } from "../src/types";
export type { Screen } from "./screen";

export const STUDIO = path.resolve(__dirname, "..");
export const TMP = path.join(STUDIO, "tmp");
export const RAW = path.join(TMP, "raw");
export const SCRIPT = path.join(TMP, "roteiro.ts");

export const video = (v: Video): Video => v;

/** Uma pasta por feature: gerar o vídeo de outra não apaga este. Nome de até 40 letras, sem palavra pela metade. */
export function outOf(title: string): string {
  const slug = plain(title).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const short = slug.length > 40 ? slug.slice(0, 41).replace(/-[^-]*$/, "").slice(0, 40) : slug;
  return `out/${short.replace(/(-(a|o|e|as|os|de|da|do|das|dos|em|no|na|nos|nas|ao|por|para|com|que))+$/, "") || "video"}`;
}

/** Caminho de um arquivo entregue. `ext`: o próprio vídeo (".mp4") ou a legenda (".srt"). */
export const delivered = (m: { out: string }, ext: ".mp4" | ".srt") => path.join(STUDIO, m.out, `${path.basename(m.out)}${ext}`);

export async function loadVideo(): Promise<Video> {
  if (!fs.existsSync(SCRIPT)) throw new Error("falta tmp/roteiro.ts (veja o SKILL.md)");
  let mod = (await import(pathToFileURL(SCRIPT).href)) as { default?: unknown };
  while (mod && typeof mod === "object" && "default" in mod) mod = mod.default as typeof mod;
  if (!mod || !Array.isArray((mod as unknown as Video).criteria)) throw new Error("tmp/roteiro.ts precisa de `export default video({ ... })`");
  return mod as unknown as Video;
}

export const sentence = (s: string) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** Tudo que a voz diz, na ordem. O que aparece escrito nos cartões é exatamente o que é lido. */
export function lines(v: Video): Line[] {
  const n = v.criteria.length;
  const out: Line[] = [
    { id: "intro.0", group: "intro", text: sentence(v.title) },
    { id: "intro.1", group: "intro", text: `Antes: ${sentence(v.before)}` },
    { id: "intro.2", group: "intro", text: `Agora: ${sentence(v.after)}` },
    { id: "intro.3", group: "intro", text: `Objetivo: ${sentence(v.goal)}` },
  ];
  v.criteria.forEach((c, i) => {
    out.push({ id: `${c.id}.nome`, group: c.id, text: `Critério ${i + 1}: ${sentence(c.name)}` }, { id: `${c.id}.motivo`, group: c.id, text: sentence(c.why) });
    c.steps.forEach((s, k) => out.push({ id: `${c.id}.${k}`, group: c.id, text: sentence(s.say) }));
  });
  out.push({ id: "outro.0", group: "outro", text: n === 1 ? "O critério de aceite foi comprovado no sistema em execução." : `Os ${n} critérios de aceite foram comprovados no sistema em execução.` });
  return out;
}
