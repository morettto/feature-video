/**
 * build_prints.ts - gera os PRINTS de evidencia: uma imagem anotada por prova de cada criterio de aceite.
 *
 * Entrada: tmp/storyboard.json + tmp/raw/<cena>.telemetry.json + os prints brutos que a gravacao tira
 * no instante de cada evento de prova (tmp/raw/<cena>.proof-N.png).
 * Saida (out/prints/):
 *   ca-01-1.png ...   imagem 1600x1000: criterio, descricao, print do app com o elemento destacado
 *   index.html        galeria para abrir no navegador ou anexar no PR/homologacao
 *   prints.md         lista em Markdown (cole no PR, no Jira, no Notion)
 *
 * Uso: node scripts/fv.mjs run prints   (o `run all` ja roda depois da gravacao)
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { PROOF_ACTIONS, type SceneRecordingMeta, type Storyboard, type TelemetryEvent } from "../src/types";

const STUDIO_ROOT = path.resolve(__dirname, "..");
const RAW_DIR = path.join(STUDIO_ROOT, "tmp", "raw");
const OUT_DIR = path.join(STUDIO_ROOT, "out", "prints");
const STORYBOARD = path.join(STUDIO_ROOT, "tmp", "storyboard.json");
const VIEW = { width: 1280, height: 720 };
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

const ACTION_TEXT: Record<string, string> = {
  error_shown: "Erro exibido",
  success_shown: "Sucesso exibido",
  field_appeared: "Campo exibido",
  field_disappeared: "Campo ocultado",
  loading_start: "Carregando",
  loading_end: "Carregamento concluido",
  highlight: "Destaque",
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const readJson = <T,>(p: string): T | null => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as T;
  } catch {
    return null;
  }
};

function fontCss(): string {
  try {
    const dir = path.join(path.dirname(require.resolve("@fontsource-variable/inter/package.json")), "files");
    const file = path.join(dir, "inter-latin-wght-normal.woff2");
    if (fs.existsSync(file)) {
      return `@font-face{font-family:"Inter Variable";font-weight:100 900;src:url(data:font/woff2;base64,${fs.readFileSync(file).toString("base64")}) format("woff2");}`;
    }
  } catch {
    /* sem a fonte: usa a do sistema */
  }
  return "";
}

interface PrintItem {
  file: string;
  criterionId: string;
  criterionLabel: string;
  index: number;
  total: number;
  sceneTitle: string;
  lookFor?: string;
  eventLabel: string;
  action: string;
  url: string;
}

/** Etiqueta ao lado direito do destaque (nao cobre a tela); sem espaco, acima ou abaixo. */
function tagPos(box: { x: number; y: number; width: number; height: number }, pad: number, label: string): string {
  const right = box.x + box.width + pad + 14;
  const tagW = Math.min(360, label.length * 8.6 + 30);
  const midY = Math.max(4, Math.min(VIEW.height - 40, box.y + box.height / 2 - 17));
  if (right + tagW <= VIEW.width) return `left:${right}px;top:${midY}px`;
  const left = Math.max(4, Math.min(VIEW.width - 364, box.x - pad));
  const above = box.y - pad - 42;
  return `left:${left}px;top:${above >= 4 ? above : Math.min(VIEW.height - 40, box.y + box.height + pad + 8)}px`;
}

function pageHtml(sb: Storyboard, item: PrintItem, shotB64: string, ev: TelemetryEvent, font: string): string {
  const accent = sb.brand?.accent && HEX.test(sb.brand.accent) ? sb.brand.accent : "#6366F1";
  const isError = ev.action === "error_shown";
  const box = ev.box;
  const pad = 8;
  const hl = box
    ? `<div class="hl" style="left:${box.x - pad}px;top:${box.y - pad}px;width:${box.width + pad * 2}px;height:${box.height + pad * 2}px"></div>
       <div class="tag" style="${tagPos(box, pad, item.eventLabel)}">${esc(item.eventLabel)}</div>`
    : "";
  const when = new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  return `<!doctype html><html><head><meta charset="utf-8"><style>
${font}
*{box-sizing:border-box}html,body{margin:0}
body{width:1600px;height:1000px;font-family:"Inter Variable",Inter,"Segoe UI",Roboto,Arial,sans-serif;color:#F8FAFC;
background:radial-gradient(900px 600px at 10% 0%,color-mix(in srgb,${accent} 28%,transparent),transparent 62%),radial-gradient(900px 600px at 100% 100%,rgba(16,185,129,.16),transparent 60%),#0B0F19;
padding:44px 60px;display:flex;flex-direction:column;gap:22px}
.top{display:flex;align-items:center;gap:14px}
.chip{padding:6px 14px;border-radius:9px;font-weight:800;font-size:17px;letter-spacing:.1em;text-transform:uppercase;background:color-mix(in srgb,${accent} 22%,transparent);border:1px solid color-mix(in srgb,${accent} 55%,transparent);color:color-mix(in srgb,${accent} 55%,#fff)}
.of{color:#A5B0C2;font-weight:700;font-size:17px;letter-spacing:.12em;text-transform:uppercase}
.ok{margin-left:auto;display:flex;align-items:center;gap:9px;padding:8px 16px;border-radius:999px;background:rgba(16,185,129,.16);border:1px solid rgba(52,211,153,.5);color:#34D399;font-weight:800;font-size:17px}
h1{margin:0;font-size:38px;line-height:1.15;letter-spacing:-.02em;font-weight:800}
.sub{display:flex;gap:12px;flex-wrap:wrap;font-size:18px;color:#CBD5E1}
.look{padding:6px 14px;border-radius:10px;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.42);color:#FDE68A}
.look b{color:#F59E0B}
.frame{width:1280px;align-self:center;border-radius:14px;overflow:hidden;background:#fff;box-shadow:0 40px 90px rgba(0,0,0,.55),0 0 0 1px color-mix(in srgb,${accent} 25%,transparent)}
.bar{height:40px;background:#161B2B;display:flex;align-items:center;gap:8px;padding:0 14px}
.dot{width:12px;height:12px;border-radius:99px}.url{margin-left:14px;flex:1;height:26px;border-radius:7px;background:#0B0F19;color:#94A3B8;font-size:14px;display:flex;align-items:center;padding:0 12px;font-family:Consolas,monospace}
.shot{position:relative;width:1280px;height:720px;background:url(data:image/png;base64,${shotB64}) 0 0/1280px 720px no-repeat}
.hl{position:absolute;border-radius:10px;border:4px solid ${isError ? "#EF4444" : "#10B981"};box-shadow:0 0 0 9999px rgba(11,15,25,.28),0 0 24px ${isError ? "rgba(239,68,68,.6)" : "rgba(16,185,129,.6)"}}
.tag{position:absolute;max-width:360px;padding:6px 12px;border-radius:8px;font-weight:700;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:${isError ? "#EF4444" : "#10B981"};color:#fff}
.foot{margin-top:auto;display:flex;justify-content:space-between;color:#64748B;font-size:15px}
</style></head><body>
<div class="top"><span class="chip">${esc(item.criterionId)}</span><span class="of">Critério ${item.index} de ${item.total}</span>
<span class="ok">✓ Comprovado · ${esc(ACTION_TEXT[ev.action] ?? ev.action)}</span></div>
<h1>${esc(item.criterionLabel)}</h1>
<div class="sub"><span>${esc(item.sceneTitle)}</span>${item.lookFor ? `<span class="look"><b>O que observar:</b> ${esc(item.lookFor)}</span>` : ""}</div>
<div class="frame"><div class="bar"><span class="dot" style="background:#FF5F57"></span><span class="dot" style="background:#FEBC2E"></span><span class="dot" style="background:#28C840"></span><span class="url">${esc(item.url)}</span></div>
<div class="shot">${hl}</div></div>
<div class="foot"><span>${esc(sb.brand?.name ? `${sb.brand.name} · ` : "")}${esc(sb.featureTitle)}</span><span>Print da aplicação rodando · ${esc(when)} · /feature-video</span></div>
</body></html>`;
}

function urlAt(meta: SceneRecordingMeta | null, t: number, fallback: string): string {
  let url = fallback;
  for (const m of meta?.urlTimeline ?? []) if (m.timeSec <= t) url = m.url;
  return url;
}

async function main(): Promise<void> {
  const sb = readJson<Storyboard>(STORYBOARD);
  if (!sb) throw new Error("tmp/storyboard.json ausente: escreva o roteiro e grave antes de gerar os prints.");
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const n of fs.readdirSync(OUT_DIR)) if (/\.(png|html|md)$/.test(n)) fs.rmSync(path.join(OUT_DIR, n));

  const font = fontCss();
  const items: PrintItem[] = [];
  const jobs: { item: PrintItem; html: string }[] = [];
  const total = sb.acceptanceCriteria.length;
  sb.acceptanceCriteria.forEach((crit, ci) => {
    let n = 0;
    for (const scene of sb.scenes.filter((s) => s.type === "demo" && s.criterionId === crit.id)) {
      const telemetry = readJson<TelemetryEvent[]>(path.join(RAW_DIR, `${scene.id}.telemetry.json`)) ?? [];
      const meta = readJson<SceneRecordingMeta>(path.join(RAW_DIR, `${scene.id}.meta.json`));
      for (const ev of telemetry) {
        if (!PROOF_ACTIONS.includes(ev.action) || !ev.shot) continue;
        const shotPath = path.join(RAW_DIR, ev.shot);
        if (!fs.existsSync(shotPath)) continue;
        n++;
        const item: PrintItem = {
          file: `${crit.id}-${n}.png`,
          criterionId: crit.id,
          criterionLabel: crit.label,
          index: ci + 1,
          total,
          sceneTitle: scene.title,
          lookFor: scene.lookFor,
          eventLabel: ev.label,
          action: ev.action,
          url: urlAt(meta, ev.timeSec, sb.appUrl),
        };
        items.push(item);
        jobs.push({ item, html: pageHtml(sb, item, fs.readFileSync(shotPath).toString("base64"), ev, font) });
      }
    }
  });

  const missing = sb.acceptanceCriteria.filter((c) => !items.some((i) => i.criterionId === c.id));
  if (jobs.length) {
    const launch = { headless: true, executablePath: process.env.FV_CHROMIUM_EXECUTABLE || undefined, channel: process.env.FV_BROWSER_CHANNEL || undefined };
    const workers = Math.max(1, Math.min(jobs.length, Number(process.env.FV_PRINT_WORKERS ?? 3)));
    const browsers = await Promise.all(Array.from({ length: workers }, () => chromium.launch(launch)));
    try {
      let next = 0;
      await Promise.all(
        browsers.map(async (browser) => {
          const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
          for (;;) {
            const i = next++;
            if (i >= jobs.length) return;
            const { item, html } = jobs[i];
            await page.setContent(html, { waitUntil: "load" });
            await page.evaluate(() => document.fonts.ready);
            await page.screenshot({ path: path.join(OUT_DIR, item.file) });
            console.log(`[prints] ${item.file}  ${item.criterionId} · ${item.eventLabel}`);
          }
        }),
      );
    } finally {
      await Promise.all(browsers.map((b) => b.close()));
    }
  }

  // Galeria HTML + Markdown para colar no PR / homologacao.
  const cards = items
    .map(
      (i) => `<figure><a href="${i.file}"><img src="${i.file}" alt="${esc(i.criterionId)}"></a><figcaption><b>${esc(i.criterionId)}</b> · ${esc(i.criterionLabel)}<br><span>${esc(i.eventLabel)}</span></figcaption></figure>`,
    )
    .join("\n");
  fs.writeFileSync(
    path.join(OUT_DIR, "index.html"),
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Prints · ${esc(sb.featureTitle)}</title><style>
body{margin:0;padding:40px;background:#0B0F19;color:#F8FAFC;font-family:Inter,"Segoe UI",Roboto,Arial,sans-serif}
h1{margin:0 0 6px}p{color:#A5B0C2;margin:0 0 28px}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(460px,1fr));gap:24px}
figure{margin:0;background:#111827;border:1px solid rgba(255,255,255,.08);border-radius:14px;overflow:hidden}img{width:100%;display:block}
figcaption{padding:14px 16px;font-size:15px;line-height:1.5}figcaption span{color:#A5B0C2}a{color:inherit}</style></head><body>
<h1>${esc(sb.featureTitle)}</h1><p>${items.length} print(s) de ${total} critério(s) de aceite, tirados na aplicação rodando.</p><div class="g">${cards}</div></body></html>`,
  );
  const md = [
    `# Prints de evidência · ${sb.featureTitle}`,
    "",
    ...sb.acceptanceCriteria.flatMap((c) => {
      const mine = items.filter((i) => i.criterionId === c.id);
      return [`## ${c.id} · ${c.label}`, "", ...(mine.length ? mine.map((i) => `![${i.criterionId} · ${i.eventLabel}](${i.file})\n\n_${i.eventLabel}_\n`) : ["_Sem print._", ""])];
    }),
  ].join("\n");
  fs.writeFileSync(path.join(OUT_DIR, "prints.md"), md);

  console.log(`\n[prints] ${items.length} print(s) em ${path.relative(STUDIO_ROOT, OUT_DIR)}/ (galeria: index.html, Markdown: prints.md)`);
  if (missing.length) {
    console.log(`[prints] Aviso: sem print para ${missing.map((c) => c.id).join(", ")} (o markEvent de prova precisa rodar com a gravacao atual; grave de novo).`);
  }
}

main().catch((err) => {
  console.error(`[prints] ERRO: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
