/**
 * frames.ts - o visual do video como funcao pura: (manifesto, cena, quadro) -> HTML.
 *
 * Cada cena e um conjunto de faixas (Lane). Uma faixa cobre um retangulo fixo da tela e diz o HTML dela em
 * cada quadro; o render.ts so desenha o que muda e o FFmpeg junta as faixas. Nada aqui toca disco ou processo.
 */
import {
  chunkWords,
  LAYOUT,
  PROOF_ACTIONS,
  THEME,
  tint,
  type BoundingBox,
  type ManifestScene,
  type RenderManifest,
  type TelemetryAction,
  type TelemetryEvent,
  type WordTiming,
} from "./types";

export const FPS = 30;
export const W = LAYOUT.canvas.width;
export const H = LAYOUT.canvas.height;
const BX = LAYOUT.browser.x;
const BY = LAYOUT.browser.y;
const BW = LAYOUT.browser.contentWidth;
const BH = LAYOUT.browser.contentHeight;
const CHROME_H = LAYOUT.browser.chromeHeight;
const K = BW / 1280;
/** Onde o clipe gravado entra na tela. */
export const CLIP = { x: BX, y: BY + CHROME_H, w: BW, h: BH } as const;

export interface Rect { x: number; y: number; w: number; h: number }
export interface Lane {
  name: string;
  /** Coordenadas pares (o video e yuv420). */
  rect: Rect;
  /**
   * false: ladrilho opaco, desenhado ja com o fundo. O FFmpeg so copia (rapido) e a cor sai exata.
   * true: vai por cima de tudo, com transparencia.
   */
  alpha: boolean;
  html: (frame: number) => string;
}

export const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
/** Opacidade em passos de 1/4: a entrada fica suave com poucos desenhos. */
const step = (n: number) => Math.round(clamp01(n) * 4) / 4;

/** Mola: amortecida (padrao) ou com repique, esticada para durar `dur` quadros. Mesma curva dos cartoes desde a 1.0. */
export function spring(frame: number, dur: number, damping = 200, stiffness = 100): number {
  if (frame <= 0) return 0;
  if (frame >= dur) return 1;
  const w0 = Math.sqrt(stiffness);
  const zeta = damping / (2 * w0);
  const at = (t: number) => {
    if (zeta >= 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
  };
  let natural = 300;
  while (natural > 1 && Math.abs(1 - at((natural - 1) / FPS)) < 0.005) natural--;
  return at((frame * natural) / dur / FPS);
}

function urlAt(timeline: { timeSec: number; url: string }[] | undefined, t: number, fallback: string): string {
  if (!timeline?.length) return fallback;
  let url = timeline[0].url;
  for (const mark of timeline) if (mark.timeSec <= t) url = mark.url;
  return url;
}
function displayUrl(url: string): { text: string; secure: boolean } {
  if (!url) return { text: "", secure: false };
  if (url.startsWith("file:")) return { text: `arquivo local / ${decodeURIComponent(url.split(/[\\/]/).pop() ?? "")}`, secure: false };
  return { text: url.replace(/^https?:\/\//, "").replace(/\/$/, ""), secure: url.startsWith("https://") };
}

function backdropFrag(): string {
  return `<div style="position:absolute;inset:0;background:${THEME.bg}">
  <div style="position:absolute;inset:0;background:radial-gradient(1100px 720px at 14% 6%, ${tint(THEME.indigo, 0.24)}, transparent 62%),radial-gradient(900px 640px at 92% 98%, rgba(16,185,129,0.14), transparent 60%),radial-gradient(1400px 900px at 50% 50%, ${tint(THEME.violet, 0.06)}, transparent 70%)"></div>
  <div style="position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,0.032) 1px, transparent 1px),linear-gradient(90deg, rgba(255,255,255,0.032) 1px, transparent 1px);background-size:56px 56px;-webkit-mask-image:radial-gradient(ellipse at 50% 40%, black 30%, transparent 78%);mask-image:radial-gradient(ellipse at 50% 40%, black 30%, transparent 78%)"></div>
</div>`;
}
function chromeFrag(url: string, elapsedSec: number): string {
  const { text, secure } = displayUrl(url);
  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const ss = String(Math.floor(elapsedSec % 60)).padStart(2, "0");
  const mono = `font-family:"JetBrains Mono","SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace`;
  const nav = (d: string) => `<svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="${d}" stroke="#64748B" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `<div style="position:absolute;left:${BX}px;top:${BY}px;width:${BW}px;height:${CHROME_H}px;display:flex;align-items:center;gap:16px;padding:0 18px;background:linear-gradient(180deg,#161C2F 0%,#121829 100%);border-bottom:1px solid rgba(255,255,255,0.06);border-radius:18px 18px 0 0">
    <div style="display:flex;gap:8px"><span style="width:13px;height:13px;border-radius:99px;background:#FF5F57;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.25)"></span><span style="width:13px;height:13px;border-radius:99px;background:#FEBC2E;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.25)"></span><span style="width:13px;height:13px;border-radius:99px;background:#28C840;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.25)"></span></div>
    <div style="display:flex;gap:6px;margin-left:6px">${nav("M12 4.5L6.5 10l5.5 5.5")}${nav("M8 4.5l5.5 5.5L8 15.5")}${nav("M15.5 10a5.5 5.5 0 1 1-1.6-3.9M15.5 4v3.5H12")}</div>
    <div style="flex:1;height:30px;border-radius:9px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.05);display:flex;align-items:center;gap:10px;padding:0 14px;min-width:0">
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" style="flex-shrink:0">${secure ? `<path d="M4 6V4.5a3 3 0 0 1 6 0V6M3 6h8v6H3z" stroke="${THEME.emeraldLight}" stroke-width="1.4" stroke-linejoin="round"/>` : `<circle cx="7" cy="7" r="5.5" stroke="#94A3B8" stroke-width="1.4"/>`}</svg>
      <span style="font-size:16px;color:#CBD5E1;${mono};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(text)}</span>
    </div>
    <div style="display:flex;align-items:center;gap:8px;font-size:15px;font-weight:700;color:#FCA5A5;letter-spacing:0.06em"><span style="width:10px;height:10px;border-radius:99px;background:${THEME.red};box-shadow:0 0 10px ${THEME.red};display:inline-block"></span>REC<span style="color:${THEME.textMuted};font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:0">${mm}:${ss}</span></div>
  </div>`;
}

function borderFrag(): string {
  return `<div style="position:absolute;left:${BX}px;top:${BY}px;width:${BW}px;height:${BH + CHROME_H}px;border-radius:18px;border:1px solid rgba(255,255,255,0.10);box-shadow:0 50px 120px rgba(0,0,0,0.55),0 0 0 1px ${tint(THEME.indigo, 0.1)},0 0 90px ${tint(THEME.indigo, 0.14)};background:transparent"></div>`;
}

/** Borda da janela por cima do clipe e o fundo de volta nos cantos arredondados de baixo. */
function windowEdgeFrag(): string {
  const { x, y, w, h } = CLIP;
  const r = 18;
  const b = y + h;
  const corners = `M${x} ${b - r}V${b}H${x + r}A${r} ${r} 0 0 1 ${x} ${b - r}ZM${x + w} ${b - r}V${b}H${x + w - r}A${r} ${r} 0 0 0 ${x + w} ${b - r}Z`;
  return `<div class="fundo" style="clip-path:path('${corners}')"></div><div style="position:absolute;left:${BX}px;top:${BY}px;width:${BW}px;height:${BH + CHROME_H}px;border-radius:18px;border:1px solid rgba(255,255,255,0.10)"></div>`;
}

function headerFrag(scene: ManifestScene, criterionId: string | undefined, opacity: number): string {
  return `<div style="position:absolute;left:${LAYOUT.header.x}px;top:${LAYOUT.header.y}px;height:${LAYOUT.header.height}px;display:flex;align-items:center;gap:14px;color:${THEME.text};opacity:${opacity.toFixed(3)}">
  ${criterionId ? `<span style="padding:5px 12px;border-radius:8px;background:${tint(THEME.indigo, 0.18)};border:1px solid ${tint(THEME.indigoLight, 0.4)};color:${THEME.indigoLight};font-size:16px;font-weight:800;letter-spacing:0.1em;text-transform:uppercase">${esc(criterionId)}</span>` : ""}
  <span style="font-size:25px;font-weight:700;letter-spacing:-0.01em">${esc(scene.title)}</span></div>`;
}

function lookForFrag(text: string, opacity: number, shift: number): string {
  return `<div style="position:absolute;right:${W - (BX + BW)}px;top:${LAYOUT.header.y + 2}px;height:${LAYOUT.header.height - 4}px;max-width:760px;display:flex;align-items:center;gap:10px;padding:0 16px;border-radius:10px;background:${tint(THEME.amber, 0.1)};border:1px solid ${tint(THEME.amber, 0.38)};color:#FDE68A;font-size:18px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:${opacity.toFixed(3)};transform:translateX(${shift.toFixed(1)}px)">
  <span style="font-weight:800;color:${THEME.amber};letter-spacing:0.06em;text-transform:uppercase;font-size:14px">Observe</span><span style="overflow:hidden;text-overflow:ellipsis">${esc(text)}</span></div>`;
}

interface HudItemView { id: string; label: string; status: "pending" | "active" | "done" }
function hudFrag(items: HudItemView[], opacity: number, tx: number): string {
  if (opacity <= 0.001) return "";
  const compact = items.length > 6;
  const dense = items.length > 8;
  const done = items.filter((i) => i.status === "done").length;
  const progress = items.length ? done / items.length : 0;
  const icon = (status: string) => {
    if (status === "done") return `<svg width="${dense ? 20 : 30}" height="${dense ? 20 : 30}" viewBox="0 0 30 30" style="flex-shrink:0"><circle cx="15" cy="15" r="14" fill="${THEME.emerald}"/><path d="M8.5 15.5l4.2 4.2 8.8-9.2" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    if (status === "active") return `<svg width="${dense ? 20 : 30}" height="${dense ? 20 : 30}" viewBox="0 0 30 30" style="flex-shrink:0;overflow:visible"><circle cx="15" cy="15" r="12.4" fill="none" stroke="${THEME.indigo}" stroke-width="2" opacity="0.45"/><circle cx="15" cy="15" r="13" fill="none" stroke="${THEME.indigoLight}" stroke-width="2" opacity="0.55"/><circle cx="15" cy="15" r="6" fill="${THEME.indigo}"/></svg>`;
    return `<svg width="${dense ? 20 : 30}" height="${dense ? 20 : 30}" viewBox="0 0 30 30" style="flex-shrink:0"><circle cx="15" cy="15" r="12.5" fill="none" stroke="#475569" stroke-width="2"/></svg>`;
  };
  const rows = items
    .map((item) => {
      const active = item.status === "active";
      const isDone = item.status === "done";
      return `<div style="display:flex;gap:${dense ? 10 : 14}px;align-items:flex-start;padding:${dense ? "4px 8px" : compact ? "9px 10px" : "12px 12px"};border-radius:14px;background:${active ? tint(THEME.indigo, 0.14) : isDone ? "rgba(16,185,129,0.06)" : "transparent"};border:1px solid ${active ? tint(THEME.indigoLight, 0.55) : "transparent"}">
        ${icon(item.status)}
        <div style="flex:1;min-width:0">
          <div style="font-size:${dense ? 10 : 12.5}px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${active ? THEME.indigoLight : isDone ? THEME.emeraldLight : THEME.textDim}">${esc(item.id)}${active ? " · validando agora" : isDone ? " · comprovado" : ""}</div>
          <div style="margin-top:${dense ? 2 : 4}px;font-size:${dense ? 14 : compact ? 17 : 19}px;line-height:1.28;font-weight:${active ? 650 : 500};color:${active ? THEME.text : isDone ? THEME.textMuted : "#7C8AA0"};display:-webkit-box;-webkit-line-clamp:${dense ? 2 : 3};-webkit-box-orient:vertical;overflow:hidden">${esc(item.label)}</div>
        </div>
      </div>`;
    })
    .join("");
  return `<div style="position:absolute;left:${LAYOUT.hud.x}px;top:${LAYOUT.hud.y}px;width:${LAYOUT.hud.width}px;background:${THEME.panel};border:1px solid ${THEME.panelBorder};border-radius:22px;padding:22px 18px 18px;box-shadow:0 30px 80px rgba(0,0,0,0.45),inset 0 1px 0 rgba(255,255,255,0.05);color:${THEME.text};opacity:${opacity.toFixed(3)};transform:translateX(${tx.toFixed(1)}px)">
    <div style="display:flex;align-items:baseline;justify-content:space-between;padding:0 6px"><div style="font-size:15px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${THEME.textMuted}">Critérios de aceite</div><div style="font-size:22px;font-weight:800;font-variant-numeric:tabular-nums;color:${done === items.length ? THEME.emeraldLight : THEME.text}">${done}/${items.length}</div></div>
    <div style="height:6px;border-radius:99px;background:rgba(255,255,255,0.08);margin:14px 6px 16px;overflow:hidden"><div style="height:100%;width:${progress * 100}%;border-radius:99px;background:linear-gradient(90deg,${THEME.indigo},${THEME.emerald})"></div></div>
    <div style="display:flex;flex-direction:column;gap:${dense ? 2 : compact ? 4 : 8}px">${rows}</div>
  </div>`;
}

const ACTION_COLORS: Partial<Record<TelemetryAction, string>> = {
  error_shown: THEME.red,
  success_shown: THEME.emerald,
  field_appeared: THEME.indigo,
  field_disappeared: THEME.amber,
  loading_start: THEME.amber,
  loading_end: THEME.indigo,
  highlight: THEME.violet,
};
function badgeIcon(action: TelemetryAction): string {
  const common = `width="22" height="22" viewBox="0 0 22 22" fill="none"`;
  if (action === "error_shown") return `<svg ${common}><circle cx="11" cy="11" r="10" fill="rgba(255,255,255,0.22)"/><path d="M11 6v6.2" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="11" cy="15.6" r="1.4" fill="#fff"/></svg>`;
  if (action === "success_shown" || action === "loading_end") return `<svg ${common}><circle cx="11" cy="11" r="10" fill="rgba(255,255,255,0.22)"/><path d="M6.5 11.3l3 3 6-6.4" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  if (action === "field_disappeared") return `<svg ${common}><circle cx="11" cy="11" r="10" fill="rgba(255,255,255,0.22)"/><path d="M6.5 11h9" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`;
  return `<svg ${common}><circle cx="11" cy="11" r="10" fill="rgba(255,255,255,0.22)"/><path d="M11 6.5v9M6.5 11h9" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`;
}
function proofFrag(ev: TelemetryEvent): string {
  const box = ev.box as BoundingBox;
  const color = ACTION_COLORS[ev.action] ?? THEME.indigo;
  const pad = 7;
  const left = BX + box.x * K - pad;
  const top = BY + CHROME_H + box.y * K - pad;
  const w = box.width * K + pad * 2;
  const h = box.height * K + pad * 2;
  const badgeH = 36;
  const estimatedW = ev.label.length * 10.6 + 58;
  const onBottom = top - badgeH / 2 < 6;
  const badgeTop = onBottom ? top + h - badgeH / 2 : top - badgeH / 2;
  const anchorLeft = left + w - 16 - estimatedW < 8;
  const placement = anchorLeft ? `left:${Math.max(8, left + 12)}px;top:${badgeTop}px` : `right:${Math.max(8, W - (left + w) + 16)}px;top:${badgeTop}px`;
  return `<div style="position:absolute;left:${left}px;top:${top}px;width:${w}px;height:${h}px;border-radius:12px;border:3px solid ${color};box-shadow:0 0 0 5px ${color}2E,0 0 28px ${color}77"></div>
     <div style="position:absolute;${placement};height:${badgeH}px;display:flex;align-items:center;gap:8px;white-space:nowrap;padding:0 15px 0 8px;border-radius:999px;background:${color};color:#fff;font-size:19px;font-weight:700;letter-spacing:-0.005em;box-shadow:0 10px 26px ${color}66,0 2px 6px rgba(0,0,0,0.25),0 0 0 2px rgba(255,255,255,0.9)">${badgeIcon(ev.action)}${esc(ev.label)}</div>`;
}

/** Passo do usuario: alvo contornado e etiqueta dizendo o que vai ser feito ali. */
function stepFrag(ev: TelemetryEvent): string {
  const box = ev.box as BoundingBox;
  const pad = 6;
  const left = BX + box.x * K - pad;
  const top = BY + CHROME_H + box.y * K - pad;
  const w = box.width * K + pad * 2;
  const h = box.height * K + pad * 2;
  const tagH = 42;
  // etiqueta fora do alvo (nao cobre o que vai ser clicado): acima, ou abaixo quando nao cabe
  const tagTop = top - tagH - 8 > BY + CHROME_H ? top - tagH - 8 : top + h + 8;
  const side = left + w / 2 < BX + BW / 2 ? `left:${Math.max(BX + 8, left)}px` : `right:${Math.max(W - (BX + BW) + 8, W - (left + w))}px`;
  return `<div style="position:absolute;left:${left}px;top:${top}px;width:${w}px;height:${h}px;border-radius:12px;border:4px solid ${THEME.indigo};box-shadow:0 0 0 6px ${tint(THEME.indigo, 0.28)}"></div>
     <div style="position:absolute;${side};top:${tagTop}px;height:${tagH}px;display:flex;align-items:center;gap:10px;white-space:nowrap;padding:0 18px 0 7px;border-radius:999px;background:${THEME.indigo};color:#fff;font-size:21px;font-weight:700;box-shadow:0 8px 22px rgba(0,0,0,0.35),0 0 0 2px rgba(255,255,255,0.9)"><span style="min-width:30px;height:30px;border-radius:99px;background:#fff;color:${THEME.indigo};display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:800">${ev.step}</span>${ev.action === "type" ? "Digite" : "Clique"}: ${esc(ev.label)}</div>`;
}

function chapterFrag(index: number, total: number, label: string, lookFor?: string, opacity = 1): string {
  const labelSize = label.length > 60 ? 46 : 56;
  return `<div style="position:absolute;left:${BX}px;top:${BY}px;width:${BW}px;height:${BH + CHROME_H}px;border-radius:18px;background:radial-gradient(circle at 50% 50%, ${tint(THEME.bg, 0.93)}, ${tint(THEME.bg, 0.97)});opacity:${opacity.toFixed(3)}"></div>
  <div style="position:absolute;left:${BX}px;top:0;width:${BW}px;height:${BY + CHROME_H + BH}px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:${THEME.text};padding:0 90px;opacity:${opacity.toFixed(3)}">
    <div style="display:inline-flex;align-items:center;gap:14px;font-size:20px;font-weight:800;letter-spacing:0.16em;text-transform:uppercase;color:${THEME.indigoLight}"><span style="width:40px;height:2px;background:${THEME.indigoLight};opacity:0.6"></span>Critério ${index} de ${total}<span style="width:40px;height:2px;background:${THEME.indigoLight};opacity:0.6"></span></div>
    <div style="margin-top:18px;font-size:${labelSize}px;font-weight:800;line-height:1.12;letter-spacing:-0.025em">${esc(label)}</div>
    ${lookFor ? `<div style="margin-top:26px;display:inline-flex;align-items:center;gap:12px;padding:12px 22px;border-radius:14px;background:${tint(THEME.amber, 0.12)};border:1px solid ${tint(THEME.amber, 0.45)};color:#FDE68A;font-size:24px;font-weight:600"><span style="font-weight:800;color:${THEME.amber}">O que observar:</span> ${esc(lookFor)}</div>` : ""}
    <div style="margin:30px auto 0;width:320px;height:4px;border-radius:4px;background:rgba(255,255,255,0.1);overflow:hidden"><div style="width:100%;height:100%;background:linear-gradient(90deg,${THEME.indigo},${THEME.emerald})"></div></div>
  </div>`;
}

function captionFrag(words: WordTiming[], activeIndex: number, centerX: number, maxWidth: number, opacity: number): string {
  const spans = words
    .map((w, i) => {
      const isActive = i === activeIndex;
      const spoken = activeIndex === -2 || (activeIndex >= 0 && i < activeIndex);
      const color = isActive ? THEME.emeraldLight : spoken ? THEME.text : "rgba(248,250,252,0.42)";
      const extra = isActive ? "transform:scale(1.03);transform-origin:50% 60%;text-shadow:0 0 22px rgba(52,211,153,0.55);" : "";
      return `<span style="display:inline-block;margin:0 0.07em;color:${color};${extra}">${esc(w.word)}</span>`;
    })
    .join(" ");
  return `<div style="position:absolute;left:${centerX - maxWidth / 2}px;width:${maxWidth}px;bottom:${LAYOUT.captions.bottom}px;display:flex;justify-content:center;opacity:${opacity}"><div style="max-width:${maxWidth}px;background:rgba(7,10,19,0.84);border:1px solid ${THEME.panelBorder};border-radius:18px;padding:13px 30px 15px;box-shadow:0 14px 44px rgba(0,0,0,0.5);font-size:40px;font-weight:650;line-height:1.25;letter-spacing:-0.01em;text-align:center">${spans}</div></div>`;
}


/* ------------------------------------------------------------------ */
/* Fundos (desenhados uma vez por video)                               */
/* ------------------------------------------------------------------ */

/** Fundo dos cartoes. */
export const backdrop = backdropFrag;
/** Fundo das cenas demo: o mesmo, com a sombra da janela do navegador. */
export const demoBackdrop = () => backdropFrag() + borderFrag();

/* ------------------------------------------------------------------ */
/* Tempo                                                               */
/* ------------------------------------------------------------------ */

export function sceneStarts(m: RenderManifest): number[] {
  let acc = 0;
  return m.scenes.map((s) => (acc += s.durationInFrames) - s.durationInFrames);
}

interface CriterionTimeline { id: string; label: string; startFrame: number; doneFrame: number }
/** Um criterio fica "ativo" na sua primeira cena demo e "comprovado" 0,6s depois da ultima prova da ultima cena. */
function criterionTimelines(m: RenderManifest, starts: number[]): CriterionTimeline[] {
  return m.acceptanceCriteria.map((c) => {
    const mine = m.scenes.map((s, i) => (s.type === "demo" && s.criterionId === c.id ? i : -1)).filter((i) => i >= 0);
    if (!mine.length) return { ...c, startFrame: Infinity, doneFrame: Infinity };
    const last = mine[mine.length - 1];
    const safe = m.scenes[last].durationInFrames - 2;
    const proofs = m.scenes[last].telemetry.filter((e) => PROOF_ACTIONS.includes(e.action)).map((e) => e.timeSec);
    const done = proofs.length ? Math.min(safe, Math.round((Math.max(...proofs) + 0.6) * FPS)) : safe - 6;
    return { ...c, startFrame: starts[mine[0]], doneFrame: starts[last] + Math.max(1, done) };
  });
}

/* ------------------------------------------------------------------ */
/* Faixas                                                              */
/* ------------------------------------------------------------------ */

function captionsLane(words: WordTiming[], rect: Rect, centerX: number, maxWidth: number, alpha: boolean): Lane {
  const chunks = chunkWords(words, 6);
  return {
    name: "legenda",
    rect,
    alpha,
    html: (frame) => {
      const ms = (frame / FPS) * 1000;
      let index = -1;
      for (let i = 0; i < chunks.length; i++) if (chunks[i].startMs <= ms + 80) index = i;
      if (index < 0) return "";
      const chunk = chunks[index];
      const next = chunks[index + 1];
      const until = next ? Math.min(next.startMs, chunk.endMs + 900) : chunk.endMs + 900;
      const enter = spring(frame - (Math.round((chunk.startMs / 1000) * FPS) - 3), 8);
      const opacity = step(Math.min(enter, (until + 180 - ms) / 180));
      if (opacity <= 0) return "";
      let active = -1;
      chunk.words.forEach((w, i) => { if (w.startMs <= ms) active = i; });
      if (active >= 0 && ms > chunk.words[active].endMs + 250) active = -2; // fala terminou
      return captionFrag(chunk.words, active, centerX, maxWidth, opacity);
    },
  };
}

export function demoLanes(m: RenderManifest, index: number): Lane[] {
  const scene = m.scenes[index];
  const starts = sceneStarts(m);
  const timelines = criterionTimelines(m, starts);
  const criterion = m.acceptanceCriteria.find((c) => c.id === scene.criterionId);
  const dur = scene.durationInFrames / FPS;
  const demos = m.scenes.map((s, i) => (s.type === "demo" ? i : -1)).filter((i) => i >= 0);
  const hudStart = starts[demos[0]];
  const lastDemo = demos[demos.length - 1];
  const hudEnd = starts[lastDemo] + m.scenes[lastDemo].durationInFrames;
  const chapterSec = Math.min(dur, scene.videoStartSec ?? 0);
  const lookDelay = chapterSec ? Math.round(chapterSec * FPS) - 6 : 10;

  // O destaque some quando a tela muda (proximo evento ou troca de pagina) ou depois de 4s.
  const changes = [...scene.telemetry.map((e) => e.timeSec), ...(scene.urlTimeline ?? []).map((u) => u.timeSec)];
  const proofs = scene.telemetry
    .filter((e) => e.box && PROOF_ACTIONS.includes(e.action))
    .map((ev) => ({ ev, from: ev.timeSec, to: Math.min(dur, ev.timeSec + 4, ...changes.filter((c) => c > ev.timeSec + 0.01)) }));

  const steps = scene.telemetry.filter((e) => e.box && e.step);

  return [
    // Os quatro ladrilhos + o clipe cobrem a tela inteira, sem sobra nem sobreposicao.
    { name: "margem", rect: { x: 0, y: CLIP.y, w: BX, h: BH }, alpha: false, html: () => "" },
    {
      name: "topo",
      rect: { x: 0, y: 0, w: BX + BW, h: CLIP.y },
      alpha: false,
      html: (f) => {
        const look = spring(f - lookDelay, 16);
        return chromeFrag(urlAt(scene.urlTimeline, f / FPS, m.appUrl ?? ""), Math.floor(f / FPS)) + headerFrag(scene, criterion?.id, clamp01(f / 12)) + (scene.lookFor && look > 0 ? lookForFrag(scene.lookFor, look, (1 - look) * 16) : "");
      },
    },
    {
      name: "checklist",
      rect: { x: BX + BW, y: 0, w: W - BX - BW, h: H },
      alpha: false,
      html: (f) => {
        const g = starts[index] + f;
        const items: HudItemView[] = timelines.map((t) => ({ id: t.id, label: t.label, status: g >= t.doneFrame ? "done" : g >= t.startFrame ? "active" : "pending" }));
        const opacity = Math.min(clamp01((g - hudStart) / 14), clamp01((hudEnd - g) / 14));
        return items.length ? hudFrag(items, opacity, (1 - spring(g - hudStart, 22)) * 36) : "";
      },
    },
    captionsLane(scene.words, { x: 0, y: CLIP.y + BH, w: BX + BW, h: H - CLIP.y - BH }, LAYOUT.captions.demoCenterX, LAYOUT.captions.demoMaxWidth, false),
    {
      name: "destaque",
      rect: { x: 20, y: 60, w: 1480, h: 900 },
      alpha: true,
      html: (f) => {
        const t = f / FPS;
        const chapter = t < chapterSec ? step(Math.min((f + 1) / 6, (chapterSec - t) / 0.22)) : 0;
        return (
          windowEdgeFrag() +
          steps.filter((e) => t >= e.timeSec && t < e.untilSec!).map(stepFrag).join("") +
          proofs.filter((p) => t >= p.from && t < p.to).map((p) => proofFrag(p.ev)).join("") +
          (chapter > 0 && criterion ? chapterFrag(scene.chapter!.index, scene.chapter!.total, criterion.label, scene.lookFor, chapter) : "")
        );
      },
    },
  ];
}

export function cardLanes(scene: ManifestScene): Lane[] {
  return [captionsLane(scene.words, { x: 200, y: 860, w: 1520, h: 216 }, W / 2, LAYOUT.captions.cardMaxWidth, true)];
}

/* ------------------------------------------------------------------ */
/* Cartoes de abertura e encerramento (tela inteira, quadro a quadro)   */
/* ------------------------------------------------------------------ */

const px3 = (n: number) => n.toFixed(3);
const chip = "display:inline-flex;align-items:center;border-radius:999px;text-transform:uppercase";

export function introCard(m: RenderManifest, frame: number): string {
  const up = (delay: number, distance = 26) => {
    const p = spring(frame - delay, 24);
    return `opacity:${px3(p)};transform:translateY(${px3((1 - p) * distance)}px)`;
  };
  const changes = m.changesSummary.slice(0, 4);
  const total = m.acceptanceCriteria.length;
  const size = m.featureTitle.length > 46 ? 66 : m.featureTitle.length > 30 ? 76 : 88;
  const card = (title: string, accent: string, icon: string, delay: number, rows: string) =>
    `<div style="flex:1;min-width:0;background:rgba(15,20,36,0.74);border:1px solid ${THEME.panelBorder};border-radius:26px;padding:28px 32px;box-shadow:0 30px 70px rgba(0,0,0,0.35),inset 0 1px 0 rgba(255,255,255,0.05);${up(delay, 34)}">
      <div style="display:flex;align-items:center;gap:12px;font-size:18px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${accent}"><svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="${accent}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>${title}</div>
      <div style="margin-top:20px;display:flex;flex-direction:column;gap:14px">${rows}</div></div>`;
  const row = (i: number, delay: number, badge: string, text: string, fontSize: number) =>
    `<div style="${up(delay + i * 4, 16)};display:flex;align-items:flex-start;gap:14px">${badge}<div style="font-size:${fontSize}px;line-height:1.35;color:#E2E8F0">${esc(text)}</div></div>`;
  const more = (n: number, what: string) => (n > 0 ? `<div style="font-size:21px;color:${THEME.textDim}">+ ${n} ${what}</div>` : "");
  const plus = `<div style="flex-shrink:0;margin-top:5px;width:24px;height:24px;border-radius:8px;background:${tint(THEME.indigo, 0.22)};color:${THEME.indigoLight};display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:800">+</div>`;
  const lead = (text: string) => `<div style="font-size:30px;line-height:1.35;font-weight:600">${esc(text)}</div>`;
  return `<div style="position:absolute;left:140px;right:140px;top:60px;bottom:150px;display:flex;flex-direction:column;justify-content:center;color:${THEME.text}">
    <div style="${up(0, 14)};align-self:flex-start;${chip};gap:12px;padding:9px 18px;background:${tint(THEME.indigo, 0.14)};border:1px solid ${tint(THEME.indigoLight, 0.38)};color:${THEME.indigoLight};font-size:19px;font-weight:700;letter-spacing:0.12em">
      <div style="width:10px;height:10px;border-radius:99px;background:${THEME.red};box-shadow:0 0 10px ${THEME.red}"></div>${m.brand?.name ? `${esc(m.brand.name)} · Demonstração` : "Demonstração da feature"}</div>
    <h1 style="${up(5)};margin:26px 0 0;font-size:${size}px;line-height:1.04;font-weight:800;letter-spacing:-0.035em;max-width:1560px;background:linear-gradient(92deg,#FFFFFF 10%,${THEME.indigoLight} 70%,#A7F3D0 100%);-webkit-background-clip:text;background-clip:text;color:transparent;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;padding-bottom:6px">${esc(m.featureTitle)}</h1>
    <p style="${up(10)};margin:16px 0 0;font-size:31px;line-height:1.35;color:${THEME.textMuted};max-width:1450px">${esc(m.featureSubtitle)}</p>
    <div style="display:flex;align-items:flex-start;gap:32px;margin-top:48px;min-height:0">
      ${card("Como era antes", THEME.amber, `<circle cx="11" cy="11" r="9"/><path d="M11 6v5l3.5 2"/>`, 16, lead(m.before))}
      ${card("Como ficou", THEME.emeraldLight, `<circle cx="11" cy="11" r="9"/><path d="M7 11.3l2.7 2.7 5.3-5.6"/>`, 20, lead(m.after) + changes.map((c, i) => row(i, 26, plus, c, 23)).join("") + more(m.changesSummary.length - changes.length, "outras alterações"))}
    </div>
    <div style="${up(40, 16)};margin-top:30px;font-size:25px;color:${THEME.textMuted}"><span style="color:${THEME.emeraldLight};font-weight:800">${total}</span> ${total === 1 ? "critério de aceite vai ser validado" : "critérios de aceite vão ser validados"} na aplicação real</div></div>`;
}

export function outroCard(m: RenderManifest, frame: number): string {
  const enter = (delay: number) => spring(frame - delay, 24);
  const criteria = m.acceptanceCriteria;
  const total = criteria.length;
  const compact = total > 5;
  const dense = total > 8;
  // Lista longa: comprime as linhas para o cartao caber acima da legenda.
  const tight = total > 10;
  const rows = criteria
    .map((c, i) => {
      const p = enter(16 + i * 6);
      const stamp = spring(frame - (22 + i * 6), 18, 12, 170);
      return `<div style="opacity:${px3(p)};transform:translateX(${px3((1 - p) * -40)}px);display:flex;align-items:center;gap:20px;padding:${tight ? "4px 20px" : dense ? "11px 22px" : compact ? "14px 24px" : "18px 26px"};border-radius:${tight ? 12 : 18}px;background:rgba(15,20,36,0.74);border:1px solid rgba(52,211,153,0.22);box-shadow:0 18px 40px rgba(0,0,0,0.28)">
        <span style="flex-shrink:0;font-size:15px;font-weight:800;letter-spacing:0.1em;text-transform:uppercase;color:${THEME.emeraldLight};min-width:74px">${esc(c.id)}</span>
        <span style="flex:1;min-width:0;font-size:${dense ? 20 : compact ? 22 : 25}px;line-height:1.3;color:#E2E8F0">${esc(c.label)}</span>
        <span style="flex-shrink:0;display:inline-flex;align-items:center;gap:8px;padding:${tight ? "3px 14px 3px 8px" : "7px 16px 7px 10px"};border-radius:999px;background:rgba(16,185,129,0.16);border:1px solid rgba(52,211,153,0.5);color:${THEME.emeraldLight};font-size:${tight ? 16 : 19}px;font-weight:800;transform:scale(${px3(0.6 + 0.4 * stamp)});opacity:${px3(Math.min(1, stamp * 1.4))}">
          <svg width="22" height="22" viewBox="0 0 22 22" fill="none"><circle cx="11" cy="11" r="10" fill="${THEME.emerald}"/><path d="M6.5 11.3l3 3 6-6.4" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>Validado</span></div>`;
    })
    .join("");
  const badge = tight ? 72 : 104;
  return `<div style="position:absolute;left:160px;right:160px;top:${compact ? 40 : 60}px;bottom:150px;display:flex;flex-direction:column;align-items:center;justify-content:center;color:${THEME.text}">
    <svg width="${badge}" height="${badge}" viewBox="0 0 104 104" style="flex-shrink:0;overflow:visible;transform:scale(${px3(spring(frame, 26, 11, 150))});filter:drop-shadow(0 0 30px rgba(16,185,129,0.55))"><circle cx="52" cy="52" r="48" fill="${THEME.emerald}"/><path d="M31 53.5l14 14 28-29" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="70" stroke-dashoffset="${px3(70 * (1 - spring(frame - 6, 16)))}"/></svg>
    <h1 style="margin:${tight ? 12 : 26}px 0 0;font-size:${tight ? 50 : compact ? 58 : 68}px;font-weight:800;letter-spacing:-0.03em;text-align:center;opacity:${px3(enter(4))};transform:translateY(${px3((1 - enter(4)) * 20)}px)">${total ? "Todos os critérios foram comprovados" : "Feature demonstrada"}</h1>
    <p style="margin:${tight ? 6 : 12}px 0 0;font-size:${tight ? 24 : 28}px;color:${THEME.textMuted};text-align:center;opacity:${px3(enter(9))}">${esc(m.featureTitle)}</p>
    <div style="margin-top:${tight ? 18 : compact ? 30 : 44}px;width:100%;max-width:1320px;display:flex;flex-direction:column;gap:${tight ? 6 : dense ? 8 : 12}px">${rows}</div>
    ${total ? `<div style="margin-top:${tight ? 14 : 26}px;font-size:22px;color:${THEME.textMuted};opacity:${px3(enter(24 + total * 6))}"><span style="color:${THEME.emeraldLight};font-weight:800">${total} de ${total}</span> critérios validados com a aplicação rodando de verdade</div>` : ""}
  </div>`;
}

/** Ultimo quadro em que o cartao ainda se mexe; dali em diante a imagem e a mesma. */
export function cardSettledFrame(card: (frame: number) => string, frames: number): number {
  let last = frames - 1;
  const final = card(last);
  while (last > 0 && card(last - 1) === final) last--;
  return last;
}
