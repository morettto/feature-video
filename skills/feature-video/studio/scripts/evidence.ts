/**
 * evidence.ts - tira do MP4 pronto o que acompanha o vídeo, na pasta dele. O print é o quadro que está no vídeo, não outra captura.
 *
 *   prints/      um PNG por prova, com index.html (galeria) e prints.md (colar no PR ou no item de trabalho)
 *   auditoria/   uma folha por critério, com um quadro de cada passo, para conferir o vídeo inteiro num olhar
 */
import fs from "node:fs";
import path from "node:path";
import { address, criterionIndex, esc, flow, phrase, styles } from "../src/frames";
import { FPS, type Chapter, type Manifest } from "../src/types";
import { fontFace } from "./canvas";
import { emptyDir, ffmpeg, sumExpr } from "./media";
import { delivered, STUDIO, TMP } from "./video";

const SHOTS = path.join(TMP, "amostras");

interface Shot { chapter: Chapter; frame: number; step: number; proof: boolean; text: string; url: string }

const clock = (frame: number) => `${Math.floor(frame / FPS / 60)}:${String(Math.floor((frame / FPS) % 60)).padStart(2, "0")}`;

/** Um quadro por cartão e por passo: na prova, ou no fim do passo que não tem prova. */
export function shotsOf(m: Manifest): Shot[] {
  const out: Shot[] = [];
  let base = 0;
  for (const chapter of m.chapters) {
    out.push({ chapter, frame: base + chapter.card - 4, step: -1, proof: false, text: "", url: "" });
    chapter.captions.forEach((c, step) => {
      const proof = chapter.demo!.proofs.find((p) => p.step === step);
      const at = proof ? proof.at : c.to - chapter.card - 4;
      out.push({ chapter, frame: base + chapter.card + at, step, proof: !!proof, text: c.text, url: chapter.demo!.urls.findLast((u) => u.at <= at)!.url });
    });
    base += chapter.frames;
  }
  return out;
}

function gallery(m: Manifest, prints: (Shot & { file: string })[]): string {
  const sections = m.criteria.map((c, i) => `<section><header><b>${i + 1}</b><div><h2>${flow(c.name)}</h2><p>${flow(c.why)}</p></div></header>
${prints.filter((p) => p.chapter.id === c.id).map((p) => `<figure><a href="${p.file}"><img src="${p.file}" width="1920" height="1080" loading="lazy" alt="${esc(p.text)}"></a><figcaption>${flow(p.text)}<small>${clock(p.frame)} do vídeo, em ${esc(address(p.url))}</small></figcaption></figure>`).join("\n")}</section>`);
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.title)}: provas por critério</title>
<style>${fontFace()}${styles(m.brand?.accent)}
html{background:var(--papel);scroll-behavior:smooth}body{font-size:18px;line-height:1.5}
.topo{background:radial-gradient(circle at 15px 16px,var(--papel) 8px,transparent 8.8px) 0 100%/30px 16px repeat-x,var(--fundo);color:#fff;padding:clamp(32px,6vw,72px) max(20px,calc(50vw - 600px))}
.topo .casa-marca{margin:0 0 12px;font-size:22px;font-weight:750;color:#fff}
.topo h1{font-size:clamp(34px,5vw,64px);line-height:1.04;font-weight:760;letter-spacing:-.03em;text-wrap:balance}
.topo p{margin-top:16px;color:var(--claro);max-width:68ch}
.topo dl{margin-top:36px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:24px 40px}
.topo dt{color:var(--claro);font-weight:600}.topo dd{margin-top:4px;font-size:20px;line-height:1.4;text-wrap:pretty}
.topo ol{margin-top:36px;display:grid;gap:4px}.topo a{color:#fff;display:inline-block;padding:6px 0;text-wrap:balance;text-underline-offset:4px;text-decoration-color:var(--claro)}
.topo a:focus-visible,figure a:focus-visible{outline:3px solid var(--marca);outline-offset:3px}
section{padding:56px max(20px,calc(50vw - 600px)) 24px;scroll-margin-top:0}
section+section{border-top:2px solid oklch(from var(--cor) .87 min(c,.03) h)}
header{display:flex;gap:22px;align-items:flex-start;margin-bottom:28px}
header b{font-size:64px;line-height:.86;font-weight:780;letter-spacing:-.04em;color:var(--fundo)}
h2{font-size:clamp(24px,3vw,34px);line-height:1.15;font-weight:720;letter-spacing:-.015em;text-wrap:balance}header p{margin-top:8px;color:var(--meia);max-width:70ch}
figure{margin:0 0 40px}figure img{display:block;width:100%;height:auto;border-radius:6px;box-shadow:0 0 0 1px oklch(from var(--cor) .82 min(c,.03) h)}
figcaption{margin-top:12px;font-weight:600;max-width:75ch}small{display:block;font-size:16px;font-weight:400;color:var(--meia);overflow-wrap:anywhere}
@media print{section{break-inside:auto}figure{break-inside:avoid}}</style>
<div class="topo">${m.brand?.name ? `<p class="casa-marca">${esc(m.brand.name)}</p>` : ""}<h1>${flow(m.title)}</h1><p>${m.criteria.length === 1 ? "Um critério de aceite comprovado" : `${m.criteria.length} critérios de aceite comprovados`} no sistema em ${new Date(m.recordedAt).toLocaleDateString("pt-BR")}${m.commit ? `, versão ${esc(m.commit)}` : ""}. Cada imagem é um quadro do vídeo.</p>
<dl><div><dt>Antes</dt><dd>${phrase(m.before)}</dd></div><div><dt>Agora</dt><dd>${phrase(m.after)}</dd></div><div><dt>Objetivo</dt><dd>${phrase(m.goal)}</dd></div></dl>
<ol>${m.criteria.map((c, i) => `<li><a href="#c${i + 1}">${i + 1}. ${flow(c.name)}</a></li>`).join("")}</ol></div>
${sections.map((s, i) => s.replace("<section>", `<section id="c${i + 1}">`)).join("\n")}</html>`;
}

function markdown(m: Manifest, prints: (Shot & { file: string })[]): string {
  const rows = m.criteria.map((c, i) => `## ${i + 1}. ${c.name}\n\n${c.why}\n\n${prints.filter((p) => p.chapter.id === c.id).map((p) => `**${clock(p.frame)}** ${p.text}\n\n![${p.text.replace(/[[\]]/g, "")}](${p.file})`).join("\n\n")}`);
  return `# ${m.title}\n\nVídeo: \`${path.basename(delivered(m, ".mp4"))}\`. Gravado em ${new Date(m.recordedAt).toLocaleDateString("pt-BR")}${m.commit ? `, versão ${m.commit}` : ""}.\n\n${rows.join("\n\n")}\n`;
}

async function main(): Promise<void> {
  const t0 = Date.now();
  const m = JSON.parse(fs.readFileSync(path.join(TMP, "manifest.json"), "utf8")) as Manifest;
  const PRINTS = path.join(STUDIO, m.out, "prints");
  const AUDIT = path.join(STUDIO, m.out, "auditoria");
  for (const dir of [PRINTS, AUDIT, SHOTS]) emptyDir(dir);
  const shots = shotsOf(m);
  const pick = `select='${sumExpr(shots.map((s) => `eq(n,${s.frame})`))}'`;
  await ffmpeg(["-threads", "4", "-i", delivered(m, ".mp4"), "-map", "0:v:0", "-vf", `${pick},scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24`, "-fps_mode", "passthrough", path.join(SHOTS, "%d.png")]);
  const got = fs.readdirSync(SHOTS).length;
  if (got !== shots.length) throw new Error(`o vídeo entregou ${got} de ${shots.length} quadros de conferência`);

  const prints = shots.flatMap((s, i) => {
    if (!s.proof) return [];
    const file = `${String(criterionIndex(m, s.chapter) + 1).padStart(2, "0")}-${s.chapter.id}-passo-${s.step + 1}.png`;
    fs.copyFileSync(path.join(SHOTS, `${i + 1}.png`), path.join(PRINTS, file));
    return [{ ...s, file }];
  });
  fs.writeFileSync(path.join(PRINTS, "index.html"), gallery(m, prints));
  fs.writeFileSync(path.join(PRINTS, "prints.md"), markdown(m, prints));

  const sheet = (name: string, picked: number[]) => {
    const list = path.join(SHOTS, `${name}.txt`);
    fs.writeFileSync(list, `ffconcat version 1.0\n${picked.map((i) => `file '${i + 1}.png'\nduration 1`).join("\n")}\n`);
    const cols = Math.min(picked.length, 3);
    return ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-vf", `scale=800:-1:flags=lanczos,tile=${cols}x${Math.ceil(picked.length / cols)}:padding=6:color=white`, "-frames:v", "1", "-update", "1", "-q:v", "3", path.join(AUDIT, `${name}.jpg`)]);
  };
  const index = shots.map((s, i) => ({ s, i }));
  await sheet("cartoes", index.filter(({ s }) => s.step < 0).map(({ i }) => i));
  for (const c of m.criteria) await sheet(c.id, index.filter(({ s }) => s.chapter.id === c.id && s.step >= 0).map(({ i }) => i));
  console.log(`[provas] ${prints.length} prints em ${path.relative(STUDIO, PRINTS)} e ${m.criteria.length + 1} folhas de conferência em ${path.relative(STUDIO, AUDIT)} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

if (require.main === module)
  main().catch((err) => {
    console.error(`[provas] ERRO: ${(err as Error).message}`);
    process.exit(1);
  });
