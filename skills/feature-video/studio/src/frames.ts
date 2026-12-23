/**
 * frames.ts - o desenho do vídeo, como função pura: (manifesto, quadro) -> HTML. Nada aqui toca disco ou processo.
 *
 * O quadro é um cartão de embarque. O corpo mostra os textos lidos em voz alta ou o sistema gravado; o canhoto, à
 * direita, fica o vídeo todo e diz qual critério está sendo provado. O render.ts desenha só os estados que mudam.
 *
 * Quem assiste muitas vezes vê o vídeo pela metade do tamanho: nenhum texto daqui tem menos de 26 px (24 no
 * encerramento com muitos critérios e no canhoto que tem uma palavra muito comprida). Sobre o sistema gravado só entram o mouse, o contorno e a janela do navegador.
 */
import { FPS, LAYOUT, SCALE, VIEWPORT, type Box, type Chapter, type Demo, type Manifest, type Move, type Pointer, type Popup, type Span } from "./types";
import { buttonBox, listRowBox } from "./popup";

export const { canvas: CANVAS, app: APP, rail: RAIL, captions: CAPTIONS } = LAYOUT;
export const BODY = { x: 0, y: 0, width: APP.width, height: CANVAS.height };

export const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Texto do quadro: o valor não se separa da moeda entre duas linhas ("R$ 320,50"). */
export const flow = (s: string) => esc(s.trim().replace(/(?<=R\$) (?=\d)/g, "\u00a0"));
/** Como o texto aparece no cartão: inicial maiúscula e ponto final. */
export const phrase = (s: string) => flow(s.trim().replace(/^./, (c) => c.toUpperCase()).replace(/(?<![.!?…])$/, "."));
const pct = (n: number) => `${(100 * n).toFixed(2)}%`;
/** Desacelera até parar. */
const settle = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - 2 ** (-9 * t));

/* ------------------------------------------------------------------ */
/* Estilo                                                              */
/* ------------------------------------------------------------------ */

export const FONT = "Hanken Grotesk Variable";
/** Cor de quem gera o vídeo; sem ela, petróleo. O quadro usa só o matiz: claro ou escuro, o contraste é sempre o mesmo. */
const HOLE = (x: number) => `radial-gradient(circle at ${x}px 15px,var(--papel) 8px,transparent 8.8px)`;
/** Picote entre o corpo e o canhoto: furos de 16 px a cada 30. Cada peça desenha a metade que cai do lado dela. */
const HOLES = { left: `${HOLE(0)} 0 0/16px 30px repeat-y`, right: `${HOLE(16)} 100% 0/16px 30px repeat-y`, torn: `${HOLE(0)} 18px 0/16px 30px repeat-y,linear-gradient(90deg,var(--papel) 18px,var(--fundo) 18px)` };
export const styles = (accent = "#0E6F7C") => `
:root{--cor:${accent};--fundo:oklch(from var(--cor) .31 min(c,.068) h);--fosso:oklch(from var(--cor) .215 min(c,.045) h);--realce:oklch(from var(--cor) .62 min(c,.08) h);
--claro:oklch(from var(--cor) .87 min(c,.055) h);--papel:oklch(from var(--cor) .982 min(c,.006) h);--tinta:oklch(from var(--cor) .2 min(c,.03) h);--meia:oklch(from var(--cor) .43 min(c,.05) h);--marca:#FFC83D}
*{box-sizing:border-box;margin:0;padding:0;font-weight:inherit}
html,body{background:transparent;font-family:"${FONT}",sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;color:var(--tinta)}
ol{list-style:none}
.peca{position:absolute;left:0;top:0;overflow:hidden}
.canhoto{width:${RAIL.width}px;height:${RAIL.height}px;padding:40px 26px 38px 42px;display:flex;flex-direction:column;justify-content:space-between;gap:26px;background:${HOLES.left},var(--fundo);color:#fff;font-size:26px;line-height:1.24}
.canhoto.solto{background:${HOLES.torn}}
.canhoto .casa-marca{font-weight:750;margin-bottom:8px;text-wrap:balance}
.canhoto .feature{color:var(--claro);text-wrap:balance}
.canhoto h2{font-size:28px;line-height:1.15;font-weight:600;color:var(--claro)}
.canhoto h2 b{display:block;font-size:168px;line-height:.86;font-weight:760;letter-spacing:-.04em;color:#fff;margin:10px 0 12px -7px}
.nomes{display:grid;grid-template-columns:100%;margin-top:18px;font-size:28px}
.nomes p{grid-area:1/1;visibility:hidden;font-weight:620;text-wrap:balance}.nomes .este{visibility:visible}
.casas{display:grid;gap:9px;margin-top:18px}
.casas li{aspect-ratio:1;border-radius:7px;display:grid;place-items:center;font-size:26px;letter-spacing:-.02em;font-weight:650;color:var(--claro);box-shadow:inset 0 0 0 2px var(--realce)}
.casas .feita{background:var(--claro);color:var(--fundo);box-shadow:none}.casas .feita svg{width:58%}
.casas .agora{background:#fff;color:var(--fundo);box-shadow:none}
.canhoto dt{color:var(--claro)}.canhoto dd{font-weight:600;letter-spacing:-.012em}
.legenda{width:${CAPTIONS.width}px;height:${CAPTIONS.height}px;color:#fff;display:grid;grid-template:1fr 50px/100%;background:${HOLES.right},linear-gradient(var(--fosso) ${CAPTIONS.height - 50}px,var(--fundo) 0)}
.legenda p{align-self:center;margin:0 64px;font-size:42px;line-height:1.2;font-weight:560;text-wrap:balance;letter-spacing:-.006em;max-height:118px}
.tira{display:flex;align-items:center;gap:28px;padding:0 56px 0 64px;font-size:26px;line-height:34px;font-weight:600;white-space:nowrap;color:var(--claro)}
.tira .onde{flex:1;min-width:0;overflow:hidden;font-weight:560;color:#fff}
.tira .aviso{padding:0 14px;border-radius:7px;background:var(--claro);color:var(--fundo);font-weight:650}
.corpo{width:${BODY.width}px;height:${BODY.height}px;background:var(--papel);display:flex;flex-direction:column}
.faixa{background:${HOLES.right},var(--fundo);color:#fff;display:flex}
.abertura .faixa{height:450px;padding:64px 96px 60px;align-items:flex-end}
.abertura h1{font-size:116px;line-height:1;font-weight:760;letter-spacing:-.034em;text-wrap:balance;width:100%;max-height:328px}
.campos{flex:1;display:grid;grid-template:1fr 212px/1fr 92px 1fr;padding:0 96px 56px;align-items:start}
.campos h3{font-size:30px;line-height:1.2;font-weight:700;color:var(--meia);margin-bottom:14px}
.campos p{font-size:38px;line-height:1.3;font-weight:470;text-wrap:balance}
.campos>div{padding-top:52px;height:100%}
.campos .objetivo{grid-column:1/-1;padding-top:30px;border-top:3px solid oklch(from var(--cor) .87 min(c,.03) h);display:grid;grid-template-columns:200px 1fr;align-items:start}
.campos .objetivo p{max-height:104px;font-weight:600}.campos .objetivo h3{line-height:49px;margin:0}
.campos .de p,.campos .para p{max-height:250px}.campos .para p{font-weight:600}
.campos .seta{padding-top:116px}.campos .seta svg{width:64px;display:block;color:var(--meia)}
.criterio .faixa{height:630px;padding:0 96px 0 88px;align-items:flex-end;gap:64px}
.criterio .numero{font-size:560px;line-height:.74;font-weight:780;letter-spacing:-.04em;color:var(--marca);padding-bottom:66px;margin-left:-14px}
.criterio .numero.dois{font-size:440px}.criterio .numero.tres{font-size:300px}
.criterio h1{flex:1;min-width:0;margin-bottom:60px;font-size:98px;line-height:1.03;font-weight:740;letter-spacing:-.03em;text-wrap:balance;max-height:410px}
.criterio .motivo{padding:56px 96px 0}.criterio .motivo p{font-size:46px;line-height:1.34;font-weight:480;text-wrap:balance;max-width:1390px;max-height:320px}
.fecho .faixa{height:390px;padding:0 96px 58px;align-items:flex-end}
.fecho h1{font-size:124px;line-height:.98;font-weight:760;letter-spacing:-.036em}
.lista{margin:56px 96px 0;max-height:586px;display:grid;gap:.56em 1.4em;grid-auto-flow:column}
.cheio .faixa{height:210px;padding-bottom:40px}.cheio h1{font-size:92px}.cheio .lista{margin-top:42px;max-height:790px}
.lista li{display:grid;grid-template-columns:1.36em auto 1fr;gap:.5em;line-height:1.24;font-weight:560;text-wrap:balance}
.lista b{font-weight:760}.lista.dez b{min-width:1.24em}
.lista i{height:1.36em;margin-top:-.06em;border-radius:.2em;display:grid;place-items:center;box-shadow:inset 0 0 0 .07em var(--fundo)}.lista .feita i{background:var(--fundo);color:#fff}.lista i svg{width:58%}
.alvo,.prova{position:absolute;border-radius:10px;box-shadow:0 0 0 5px var(--marca),0 0 0 7px rgba(20,24,28,.62),inset 0 0 0 1.5px rgba(20,24,28,.5)}
.janela{position:absolute;transform:scale(${SCALE});transform-origin:0 0;background:#fff;color:#1f1f1f;font:400 13px/20px "Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;letter-spacing:0}
.opcoes{border:1px solid #767676;padding:3px 0;box-shadow:0 4px 12px rgba(0,0,0,.18)}.opcoes div{height:26px;line-height:26px;padding:0 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.opcoes .em{background:#1967d2;color:#fff}
.nativa{border-radius:0 0 12px 12px;padding:16px 16px 0;box-shadow:0 12px 40px rgba(0,0,0,.34),0 0 0 1px rgba(0,0,0,.08)}.nativa b{display:block;font-weight:600;font-size:14px;margin-bottom:10px}.nativa p{white-space:pre-wrap;overflow-wrap:anywhere}
.nativa input{display:block;width:100%;height:32px;margin-top:12px;padding:0 8px;border:1px solid #a8adb3;border-radius:4px;font:inherit}
.nativa button{position:absolute;height:32px;border:0;border-radius:16px;font:600 13px "Segoe UI",Roboto,Arial,sans-serif;background:#d3e3fd;color:#0b2e6f}.nativa button:first-of-type{background:#0b57d0;color:#fff}
.baixado{border-radius:12px;padding:12px 14px;display:flex;gap:12px;align-items:center;box-shadow:0 8px 28px rgba(0,0,0,.3),0 0 0 1px rgba(0,0,0,.08)}.baixado b{display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:226px}.baixado svg{flex:none;width:28px}
`;

const CHECK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.8 9.8 18 19.6 7"/></svg>`;

/* ------------------------------------------------------------------ */
/* Canhoto e legenda                                                   */
/* ------------------------------------------------------------------ */

/** "https://app.empresa.com/a/b?x=1" -> "app.empresa.com/a/b?x=1". */
export function address(url: string): string {
  try {
    const u = new URL(url);
    return decodeURI(`${u.host}${u.pathname === "/" && !u.search && !u.hash ? "" : u.pathname}${u.search}${u.hash}`) || url;
  } catch {
    return url; // endereço fora do padrão aparece como veio
  }
}

function progress(m: Manifest, current: number): string {
  const n = m.criteria.length;
  if (n > 42) return "";
  const fit = n <= 4 ? 4 : n <= 20 ? 5 : n <= 30 ? 6 : 7;
  const cols = Math.ceil(n / Math.ceil(n / fit)); // linhas parecidas: 6 critérios são 3 e 3, e não 5 e 1
  const cells = m.criteria.map((_, i) => `<li class="${i < current ? "feita" : i === current ? "agora" : ""}">${i < current ? CHECK : n <= 20 ? i + 1 : ""}</li>`).join(""); // acima de 20 a casa é pequena demais para o número
  return `<ol class="casas" style="grid-template-columns:repeat(${cols},calc((100% - ${9 * (fit - 1)}px) / ${fit}))">${cells}</ol>`;
}

/**
 * O canhoto. `index`: critério em cena; -1 na abertura, `criteria.length` no encerramento, quando ele sai destacado.
 * Nada muda de lugar entre um corte e outro: todos os nomes ocupam a mesma casa, e só o da vez aparece.
 */
export function rail(m: Manifest, index: number): string {
  const n = m.criteria.length;
  const inside = !!m.criteria[index];
  const label = inside ? "Critério" : index < 0 ? "Neste vídeo" : "Comprovados";
  const unit = inside ? `de ${n}` : n === 1 ? "critério de aceite" : "critérios de aceite";
  const [version, local] = (m.commit ?? "").split(/ (?=com )/); // "53318c5 com mudanças locais"
  const when = [new Date(m.recordedAt).toLocaleDateString("pt-BR"), version && `versão ${version}`, local].filter(Boolean);
  return `<div class="peca canhoto${index >= n ? " solto" : ""}"><div>${m.brand?.name ? `<p class="casa-marca" data-fit="24" data-wide>${flow(m.brand.name)}</p>` : ""}<p class="feature" data-fit="24" data-wide data-spare>${flow(m.title)}</p></div>
<div><h2>${label}<b data-fit="110">${inside ? index + 1 : n}</b>${unit}</h2>${progress(m, index)}<div class="nomes" data-fit="24" data-wide>${m.criteria.map((c, i) => `<p${i === index ? ' class="este"' : ""}>${flow(c.name)}</p>`).join("")}</div></div>
<dl><dt>Gravado em</dt>${when.map((w) => `<dd>${esc(w!)}</dd>`).join("")}</dl></div>`;
}

/** Na legenda, a linha também não termina em palavra curta nem separa o nome do número: "de Gil", "a Tabela 214". */
const spoken = (s: string) => flow(s).replace(/(?<![\p{L}\p{N}])(\p{L}{1,3}) (?=\S)/gu, "$1\u00a0").replace(/(?<=\p{L}) (?=\d)/gu, "\u00a0");

/** A frase em cena e, na tira de baixo, o endereço da página, os avisos do momento e o passo. */
export const caption = (text: string, step: number, steps: number, url: string, notices: string[] = []): string =>
  `<div class="peca legenda"><p data-fit="32">${spoken(text)}</p><div class="tira"><span class="onde">${esc(address(url))}</span>${notices.map((n) => `<span class="aviso">${esc(n)}</span>`).join("")}<span>Passo ${step} de ${steps}</span></div></div>`;

/* ------------------------------------------------------------------ */
/* Cartões                                                             */
/* ------------------------------------------------------------------ */

/** O texto é impresso de cima para baixo quando a voz chega nele. */
const PRINT = 12;
const printed = (frame: number, cue: number, extra = "") => {
  const t = settle((frame - cue + 1) / PRINT);
  return t >= 1 ? (extra ? ` style="${extra}"` : "") : ` style="${extra}clip-path:inset(-4px -20px ${pct(1 - t)} -20px)"`;
};

export function introCard(m: Manifest, cues: number[], f: number): string {
  return `<div class="peca corpo abertura"><div class="faixa"><h1 data-fit="60">${flow(m.title)}</h1></div><div class="campos">
<div class="de"><h3>Antes</h3><p data-fit="27"${printed(f, cues[1])}>${phrase(m.before)}</p></div>
<div class="seta"><svg viewBox="0 0 64 40" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"${printed(f, cues[2])}><path d="M4 20h54M42 5l17 15-17 15"/></svg></div>
<div class="para"><h3>Agora</h3><p data-fit="27"${printed(f, cues[2])}>${phrase(m.after)}</p></div>
<div class="objetivo"><h3>Objetivo</h3><p data-fit="27"${printed(f, cues[3])}>${phrase(m.goal)}</p></div></div></div>`;
}

export function criterionCard(m: Manifest, index: number, cues: number[], f: number): string {
  const c = m.criteria[index];
  const digits = String(index + 1).length;
  return `<div class="peca corpo criterio"><div class="faixa"><div class="numero${digits === 1 ? "" : digits === 2 ? " dois" : " tres"}">${index + 1}</div><h1 data-fit="52">${flow(c.name)}</h1></div>
<div class="motivo"><p data-fit="32"${printed(f, cues[1])}>${phrase(c.why)}</p></div></div>`;
}

export function outroCard(m: Manifest, f: number): string {
  const n = m.criteria.length;
  const cols = n <= 5 ? 1 : n <= 12 ? 2 : 3;
  const full = n > 15 || m.criteria.reduce((sum, c) => sum + c.name.length, 0) > 600;
  const items = m.criteria.map((c, i) => `<li${f >= 6 + i * 3 ? ` class="feita"><i>${CHECK}` : "><i>"}</i><b>${i + 1}</b><span>${flow(c.name)}</span></li>`);
  return `<div class="peca corpo fecho${full ? " cheio" : ""}"><div class="faixa"><h1>${n === 1 ? "Critério comprovado" : `${n} critérios comprovados`}</h1></div>
<ol class="lista${n > 9 ? " dez" : ""}" data-fit="24" style="font-size:${[56, 42, 34][cols - 1]}px;grid-template-rows:repeat(${Math.ceil(n / cols)},auto);grid-template-columns:repeat(${cols},1fr)">${items.join("")}</ol></div>`;
}

/* ------------------------------------------------------------------ */
/* Por cima do sistema gravado                                         */
/* ------------------------------------------------------------------ */

/** Caixa do sistema (px da página) -> px do vídeo, com folga e sem sair da tela. */
function place(b: Box, pad: number): Box {
  const x = Math.max(8, b.x * SCALE - pad);
  const y = Math.max(8, b.y * SCALE - pad);
  return { x, y, width: Math.min(APP.width - 8, (b.x + b.width) * SCALE + pad) - x, height: Math.min(APP.height - 8, (b.y + b.height) * SCALE + pad) - y };
}
const at = (b: Box) => `left:${b.x.toFixed(1)}px;top:${b.y.toFixed(1)}px;width:${b.width.toFixed(1)}px;height:${b.height.toFixed(1)}px`;

function popupHtml(p: Popup, mouse: { x: number; y: number }, url: string): string {
  const box = `left:${p.box.x * SCALE}px;top:${p.box.y * SCALE}px;width:${p.box.width}px;height:${p.box.height}px`;
  if (p.kind === "list") {
    const over = p.items.findIndex((_, i) => {
      const r = listRowBox(p, i);
      return mouse.x >= r.x && mouse.x <= r.x + r.width && mouse.y >= r.y && mouse.y < r.y + r.height;
    });
    return `<div class="janela opcoes" style="${box}">${p.items.map((o, i) => `<div${i === over ? ' class="em"' : ""}>${esc(o)}</div>`).join("")}</div>`;
  }
  if (p.kind === "download") {
    return `<div class="janela baixado" style="${box}"><svg viewBox="0 0 24 24" fill="none" stroke="#0b57d0" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5v11M7 10l5 5 5-5M4.5 20h15"/></svg><div><b>${esc(p.file)}</b>Download concluído</div></div>`;
  }
  const buttons = p.buttons.map((b, i) => {
    const r = buttonBox(p, i);
    return `<button style="left:${r.x - p.box.x}px;top:${r.y - p.box.y}px;width:${r.width}px">${esc(b)}</button>`;
  });
  return `<div class="janela nativa" style="${box}"><b>${esc(new URL(url).host)} diz</b><p>${esc(p.message)}</p>${p.prompt ? `<input value="${esc(p.typed ?? "")}">` : ""}${buttons.join("")}</div>`;
}

/** O que aparece sobre o app no quadro `f`: alvo do clique, prova e janela do navegador. "" = nada. */
export function notes(d: Demo, f: number): string {
  const inside = (s: Span) => f >= s.from && f < s.to;
  const fade = (s: Span) => Math.min(1, (f - s.from + 1) / 3, (s.to - f) / 3).toFixed(2);
  const out: string[] = [];
  for (const p of d.popups) if (inside(p)) out.push(popupHtml(p.popup, mouseAt(d.moves, f), [...d.urls].reverse().find((u) => u.at <= f)?.url ?? d.urls[0].url));
  for (const r of d.rings) {
    if (!inside(r)) continue;
    const box = place(r.box, r.kind === "target" ? 7 : r.box.height < 30 ? 2 : 5); // uma linha só: justo, para não encostar na linha vizinha
    // só o contorno: uma cor por cima desbotaria justamente o texto que prova o critério
    out.push(`<div class="${r.kind === "target" ? "alvo" : "prova"}" style="${at(box)};opacity:${fade(r)}"></div>`);
  }
  return out.join("");
}

const REMADE: Record<Popup["kind"], string> = { list: "Reprodução da lista do navegador", dialog: "Reprodução da janela do navegador", download: "Reprodução do aviso do navegador" };

/**
 * Os avisos da tira de baixo no quadro `f`: a tecla apertada ou quanto durou a espera que o vídeo encurtou e, junto, que a
 * janela do navegador em cena foi redesenhada (a captura da página não a enxerga, e quem audita precisa saber).
 */
export function notices(d: Demo, f: number): string[] {
  const now = <T extends Span>(list: T[]) => list.findLast((s) => f >= s.from && f < s.to);
  const [key, wait, popup] = [now(d.keys), now(d.skips), now(d.popups)];
  const done = key ? `${key.label.includes("+") ? "Teclas" : "Tecla"} ${key.label}` : wait ? `Espera de ${String(wait.sec).replace(".", ",")} s encurtada` : "";
  return [done, popup ? REMADE[popup.popup.kind] : ""].filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* Mouse                                                               */
/* ------------------------------------------------------------------ */

/** Leve curva no trajeto, como a mão. */
export const bend = (m: Move): { x: number; y: number } => {
  const dist = Math.hypot(m.x1 - m.x0, m.y1 - m.y0);
  const size = Math.min(26, dist * 0.06);
  return dist ? { x: (-(m.y1 - m.y0) / dist) * size, y: ((m.x1 - m.x0) / dist) * size } : { x: 0, y: 0 };
};

export function mouseAt(moves: Move[], f: number): { x: number; y: number; pointer: Pointer } {
  const m = moves.findLast((x) => x.from <= f) ?? moves[0];
  const t = Math.min(1, (f - m.from + 1) / (m.to - m.from));
  const s = t ** 3 * (10 - 15 * t + 6 * t * t);
  const arc = Math.sin(Math.PI * s);
  const b = bend(m);
  return { x: m.x0 + (m.x1 - m.x0) * s + b.x * arc, y: m.y0 + (m.y1 - m.y0) * s + b.y * arc, pointer: t >= 1 ? m.pointer : "default" };
}

/** Folha do cursor: uma linha por formato; colunas = 16 posições de meio pixel e depois os quadros da onda do clique. */
export const CURSOR = { cell: 112, shapes: ["default", "pointer", "text"] as Pointer[], sub: 4, ripple: 8 };
const SHAPES: Record<Pointer, string> = {
  default: `<path d="M0 0v33.5l7.9-7.4 5.2 12.2 6.3-2.7-5.2-12h11z" fill="#fff" stroke="#111" stroke-width="2.3" stroke-linejoin="round"/>`,
  pointer: `<g transform="translate(-13 -3)" fill="#fff" stroke="#111" stroke-width="2.3" stroke-linejoin="round"><path d="M10 5.8a3.4 3.4 0 0 1 6.8 0v12.4c.5-2.6 5.6-2.4 5.9.4.9-2.2 5.2-1.7 5.5.9 1.2-1.6 5-1 5 2.1v7.6c0 6.7-3.7 11.6-10.4 11.6h-3.2c-3.9 0-6.4-1.6-8.4-4.7L4 25.9c-1.7-2.9 1.6-5.4 4-3.2l2 2z"/><path d="M16.8 18v6.4M22.7 19.2v5.6M28.2 20.6v4.8" fill="none" stroke-linecap="round"/></g>`,
  text: `<path d="M-6.5-17.5C-3-17.5 0-16 0-13.500 0-16 3-17.5 6.500-17.5M-6.500 17.5C-3 17.5 0 16 0 13.5 0 16 3 17.500 6.500 17.5M0-13.500v27" fill="none" stroke="#fff" stroke-width="6.500" stroke-linecap="round"/><path d="M-6.500-17.5C-3-17.5 0-16 0-13.500 0-16 3-17.500 6.500-17.500M-6.500 17.500C-3 17.500 0 16 0 13.500 0 16 3 17.500 6.500 17.500M0-13.500v27" fill="none" stroke="#111" stroke-width="2.800" stroke-linecap="round"/>`,
};
export function cursorSheet(): string {
  const { cell, shapes, sub, ripple } = CURSOR;
  const cols = sub * sub + ripple;
  const cells = shapes.flatMap((shape, row) =>
    Array.from({ length: cols }, (_, col) => {
      const wave = col - sub * sub;
      const [dx, dy] = wave < 0 ? [(col % sub) / 2, Math.floor(col / sub) / 2] : [0, 0];
      const t = settle((wave + 1) / ripple);
      const ring = wave < 0 ? "" : `<circle r="${(9 + 35 * t).toFixed(1)}" fill="rgba(255,200,61,${(0.5 * (1 - t)).toFixed(3)})" stroke="#FFC83D" stroke-width="${(6 - 3 * t).toFixed(1)}" stroke-opacity="${(1 - t ** 3).toFixed(3)}"/><circle r="${(12.500 + 35 * t).toFixed(1)}" fill="none" stroke="#14181c" stroke-width="1.6" stroke-opacity="${(0.55 * (1 - t ** 3)).toFixed(3)}"/>`;
      return `<svg x="${col * cell}" y="${row * cell}" width="${cell}" height="${cell}" viewBox="${-cell / 2} ${-cell / 2} ${cell} ${cell}">${ring}<g transform="translate(${dx} ${dy})" style="filter:drop-shadow(0 1.500px 1.500px rgba(0,0,0,.32))">${SHAPES[shape]}</g></svg>`;
    }),
  );
  return `<svg class="peca" width="${cols * cell}" height="${shapes.length * cell}">${cells.join("")}</svg>`;
}

/** Em que critério (posição em `criteria`) o capítulo está: -1 na abertura, o total no encerramento. */
export const criterionIndex = (m: Manifest, c: Chapter): number => (c.kind === "intro" ? -1 : c.kind === "outro" ? m.criteria.length : m.criteria.findIndex((x) => x.id === c.id));
export const seconds = (frames: number) => frames / FPS;
export { VIEWPORT };
