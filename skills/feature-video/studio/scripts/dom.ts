/**
 * dom.ts - funções que rodam DENTRO da página. O Playwright as envia como texto: cada uma precisa ser
 * autossuficiente (nada de fora do próprio corpo).
 */
import type { Box } from "../src/types";

/** Chega antes dos scripts da página: some com o cursor de texto piscando e define o ajudante que o esbuild espera. */
export const INIT_SCRIPT = `globalThis.__name ??= (f) => f;
(() => { try { const s = new CSSStyleSheet(); s.replaceSync("*{caret-color:transparent!important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; } catch {} })();`;

/**
 * O que uma pessoa consegue ler em `root` agora: dentro da tela, não cortado por área de rolagem e não coberto
 * por outra coisa (modal, menu). Inclui o valor dos campos. `clip`: a parte visível de um iframe. Com "página", conta
 * também o que se alcança rolando: é como se prova que um texto não está em lugar nenhum.
 */
export function visibleText(root: Element, clip: Box | "página" | null): string {
  type Area = { x0: number; y0: number; x1: number; y1: number };
  const whole = clip === "página";
  if (whole && (innerWidth < 4 || innerHeight < 4)) return ""; // iframe escondido
  const view: Area = { x0: 0, y0: 0, x1: innerWidth, y1: innerHeight };
  const screen: Area = whole ? { x0: -scrollX, y0: -1e7, x1: 1e7, y1: 1e7 } : clip ? { x0: clip.x, y0: clip.y, x1: clip.x + clip.width, y1: clip.y + clip.height } : view;
  const cross = (a: Area, r: { left: number; top: number; right: number; bottom: number }): Area => ({ x0: Math.max(a.x0, r.left), y0: Math.max(a.y0, r.top), x1: Math.min(a.x1, r.right), y1: Math.min(a.y1, r.bottom) });
  const parentOf = (el: Element): Element | null => el.assignedSlot ?? el.parentElement ?? ((el.getRootNode() as ShadowRoot).host || null);
  const clips = new Map<Element, Area>();
  const clipOf = (el: Element): Area => {
    const known = clips.get(el);
    if (known) return known;
    const s = getComputedStyle(el);
    const up = s.position === "fixed" ? null : s.position === "absolute" ? (el as HTMLElement).offsetParent : parentOf(el);
    let area = up && up !== document.documentElement ? clipOf(up) : whole && s.position === "fixed" ? view : screen;
    if (el !== document.body && el !== document.documentElement && (s.overflowX !== "visible" || s.overflowY !== "visible")) {
      const cut = cross(area, el.getBoundingClientRect());
      // na página inteira só o recolhido some: o que rolou para fora de uma lista continua lá
      if (!whole || cut.x1 - cut.x0 < 4 || cut.y1 - cut.y0 < 4) area = cut;
      else if (/auto|scroll/.test(s.overflowX + s.overflowY)) area = { x0: -1e7, y0: -1e7, x1: 1e7, y1: 1e7 };
    }
    clips.set(el, area);
    return area;
  };
  const onScreen = (el: Element, rects: Iterable<DOMRect>): boolean => {
    const scope = el.getRootNode() as Document | ShadowRoot;
    const area = clipOf(el);
    for (const r of rects) {
      const v = cross(area, r);
      if (v.x1 - v.x0 < 3 || v.y1 - v.y0 < 3) continue;
      if (whole) return true;
      const y = (v.y0 + v.y1) / 2;
      for (const x of [(v.x0 + v.x1) / 2, v.x0 + 2, v.x1 - 2]) {
        const hit = scope.elementFromPoint(x, y);
        if (hit && (hit === el || el.contains(hit) || hit.contains(el))) return true;
      }
    }
    return false;
  };
  const visible = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const fieldText = (el: Element): string => {
    if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.label ?? "";
    if (el instanceof HTMLTextAreaElement) return el.value || el.placeholder;
    if (!(el instanceof HTMLInputElement) || ["checkbox", "radio", "hidden", "range", "color"].includes(el.type)) return "";
    if (el.type === "password") return el.value ? "" : el.placeholder;
    const day = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(el.value);
    if (day && /^date/.test(el.type)) return `${day[3]}/${day[2]}/${day[1]} ${day[4] ?? ""}`;
    return el.value || el.placeholder;
  };
  const out: string[] = [];
  const read = (scope: Element | ShadowRoot): void => {
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n: Node | null = walker.currentNode; n; n = walker.nextNode()) {
      if (n.nodeType === 3) {
        const text = n.nodeValue!.trim();
        const el = n.parentElement;
        if (!text || !el || !visible(el)) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        if (onScreen(el, range.getClientRects())) out.push(text);
      } else if (n.nodeType === 1) {
        const el = n as Element;
        if (el.shadowRoot) read(el.shadowRoot);
        const text = fieldText(el);
        if (text && visible(el) && onScreen(el, [el.getBoundingClientRect()])) out.push(text);
      }
    }
  };
  read(root);
  // campo e rótulo são uma coisa só para quem olha: a prova do campo contém o nome dele
  const pair = root instanceof HTMLLabelElement ? [root.control] : [...((root as HTMLInputElement).labels ?? [])];
  for (const other of pair) if (other && !root.contains(other)) read(other);
  return out.join("\n");
}

/** Dá para ver e usar? Item de menu recolhido (altura zero, fora da tela, transparente) existe na página e não está aqui. */
export function exposed(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2 || r.right <= 0 || r.left >= innerWidth || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if ((s.overflowY !== "visible" && p.clientHeight < 4 && p.offsetHeight < 4) || (s.overflowX !== "visible" && p.clientWidth < 4 && p.offsetWidth < 4)) return false;
  }
  return true;
}

/** Para onde vai o que for digitado agora: o campo, outro lugar onde dá para escrever (a busca de uma lista) ou nenhum dos dois. */
export function typingAt(field: Element): "campo" | "outro" | "nenhum" {
  let on = document.activeElement;
  while (on?.shadowRoot?.activeElement) on = on.shadowRoot.activeElement;
  if (on === field) return "campo";
  const writes = on?.matches("textarea,input:not([type=button],[type=submit],[type=checkbox],[type=radio],[type=file],[type=range])") ? !(on as HTMLInputElement).readOnly : !!(on as HTMLElement | null)?.isContentEditable;
  return writes ? "outro" : "nenhum";
}

/**
 * Qual destes itens de menu é o procurado? Conta só o elemento mais de fora (o link, não o texto dentro dele) e ignora a
 * trilha "Início / Cadastros" e os que já estavam à vista antes de abrir o grupo (`old`). Nome repetido em dois grupos:
 * vale o mais perto do grupo `under`. `inside`: só serve se for dele com certeza, porque ele já está aberto.
 * Devolve a posição na lista; -1 = nenhum; -2 = mais de um, sem como escolher.
 */
export function pickItem({ els, under, old, inside }: { els: Element[]; under: Element | null; old: Element[]; inside: boolean }): number {
  const levels = (e: Element | null): number => {
    let n = 0;
    for (; e; e = e.parentElement) n++;
    return n;
  };
  const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const mine = (e: Element): boolean => {
    if (!under) return false;
    const state = [under, under.parentElement, under.querySelector("[aria-expanded]")].find((x) => x?.hasAttribute("aria-expanded"))?.getAttribute("aria-expanded");
    if (state) return state === "true";
    // sem outro título de grupo (mesma marca, mesmo nível) entre os dois
    return before(under, e) && ![...document.getElementsByTagName(under.tagName)].some((o) => o !== under && !o.contains(e) && before(under, o) && before(o, e) && levels(o) === levels(under));
  };
  const outer = els.filter((e) => !old.includes(e) && !els.some((o) => o !== e && o.contains(e)) && !e.closest("[aria-label*=breadcrumb i],[class*=breadcrumb i]") && (!inside || mine(e)));
  if (outer.length < 2) return outer.length ? els.indexOf(outer[0]) : -1;
  if (!under?.isConnected) return -2;
  const shared = (e: Element): number => {
    let p: Element | null = e;
    while (p && !p.contains(under)) p = p.parentElement;
    return levels(p);
  };
  const near = Math.max(...outer.map(shared));
  const next = outer.find((e) => shared(e) === near && before(under, e));
  return next ? els.indexOf(next) : -2;
}

/** Onde o mouse pode apontar para `b` sem cobrir texto nem campo vizinho. null = está tudo ocupado em volta. */
export function freeSpot(b: Box): { x: number; y: number } | null {
  const [w, h] = [21, 31]; // o mouse do vídeo, em pixels de layout
  const busy = (x: number, y: number): boolean => {
    if (x < 6 || y < 6 || x + w > innerWidth - 6 || y + h > innerHeight - 6) return true;
    const under = new Set<Element>();
    for (const px of [1, w / 3, (2 * w) / 3, w - 1]) for (const py of [1, h / 3, (2 * h) / 3, h - 1]) {
      const e = document.elementFromPoint(x + px, y + py);
      if (e) under.add(e);
    }
    for (const e of under) {
      if (e.closest("input,select,textarea,button,a,img,svg,canvas,video,iframe,[role=button]")) return true;
      for (const n of e.childNodes) {
        if (n.nodeType !== 3 || !n.nodeValue!.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) if (r.left < x + w && r.right > x && r.top < y + h && r.bottom > y) return true;
      }
    }
    return false;
  };
  const right = b.x + b.width;
  const below = b.y + b.height + 5;
  const middle = b.y + Math.min(b.height / 2, 60) - h / 3;
  const along = [Math.min(150, b.width * 0.5), b.width * 0.3, b.width * 0.7, b.width * 0.15, b.width * 0.85, b.width - 12, 8].map((dx) => b.x + dx);
  const spots = [...along.map((x) => ({ x, y: below })), { x: right + 9, y: middle }, { x: b.x - w - 9, y: middle }, ...along.map((x) => ({ x, y: b.y - h - 6 }))];
  return spots.find((s) => !busy(s.x, s.y)) ?? null;
}

export interface Target {
  /** Nome como a pessoa o vê: rótulo, texto do botão, dica do ícone. */
  name: string;
  tag: string;
  type: string;
  cursor: string;
  disabled: boolean;
  /** O que está por cima do ponto do clique (null = nada). */
  covered: string | null;
  /** Ponto do clique, a partir do canto do elemento. */
  dx: number;
  dy: number;
  options: string[];
}

/** Formato do mouse naquele ponto da tela, como o navegador mostraria. */
export function pointerAt(p: { x: number; y: number }): "default" | "pointer" | "text" {
  const e = document.elementFromPoint(p.x, p.y);
  const cursor = e ? getComputedStyle(e).cursor : "default";
  if (cursor === "pointer" || cursor === "text") return cursor;
  return cursor === "auto" && e!.matches("input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=file]),textarea") ? "text" : "default";
}

export function inspectTarget(el: Element): Target {
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").replace(/\s*[*:]+\s*$/, "").trim();
  const byIds = (ids: string | null) => (ids ?? "").split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? "").join(" ");
  const field = el.matches("input,select,textarea,[contenteditable='true']");
  const labels = [...((el as HTMLInputElement).labels ?? [])].map((l) => l.innerText).join(" ");
  const firstLine = ((el as HTMLElement).innerText ?? "").split("\n").map((l) => l.trim()).find(Boolean);
  const button = el instanceof HTMLInputElement && /^(button|submit|reset)$/.test(el.type) ? el.value : "";
  const name =
    clean(el.getAttribute("aria-label")) || clean(byIds(el.getAttribute("aria-labelledby"))) || clean(labels) || clean(field ? "" : firstLine) || clean(button) ||
    clean(el.getAttribute("placeholder")) || clean(el.getAttribute("title")) || clean(el.querySelector("[title]")?.getAttribute("title")) || clean(el.querySelector("img[alt]")?.getAttribute("alt")) || clean(el.querySelector("svg title")?.textContent);
  const r = el.getBoundingClientRect();
  const scope = el.getRootNode() as Document | ShadowRoot;
  let covered: string | null = "nada (fora da tela)";
  let [dx, dy] = [r.width / 2, r.height / 2];
  for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]]) {
    const hit = scope.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
    const label = (el as HTMLInputElement).labels;
    if (hit && (hit === el || el.contains(hit) || (label && [...label].some((l) => l.contains(hit))) || hit.shadowRoot?.contains(el))) {
      covered = null;
      [dx, dy] = [r.width * fx, r.height * fy];
      break;
    }
    if (hit && fx === 0.5 && fy === 0.5) covered = `<${hit.tagName.toLowerCase()}${hit.id ? ` id="${hit.id}"` : ""}${typeof hit.className === "string" && hit.className ? ` class="${hit.className.slice(0, 60)}"` : ""}>`;
  }
  return {
    name: name.slice(0, 80),
    tag: el.tagName.toLowerCase(),
    type: (el as HTMLInputElement).type ?? "",
    cursor: getComputedStyle(el).cursor,
    disabled: el.matches(":disabled,[aria-disabled='true']"),
    covered,
    dx,
    dy,
    options: el instanceof HTMLSelectElement ? [...el.options].filter((o) => !o.hidden).map((o) => o.label) : [],
  };
}

/**
 * O que o destaque deve cercar, a partir do canto do elemento. Bloco sem fundo nem borda: só o texto, para não cercar
 * espaço vazio. Campo e rótulo, um perto do outro: os dois juntos.
 */
export function inkOf(el: Element): Box {
  type Edges = { left: number; top: number; right: number; bottom: number };
  const edges = (e: Element): Edges => {
    const b = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    const painted = parseFloat(s.borderTopWidth) + parseFloat(s.borderLeftWidth) > 0 || !/^(rgba\(.*, 0\)|transparent)$/.test(s.backgroundColor) || s.backgroundImage !== "none" || s.boxShadow !== "none";
    if (painted || !e.childNodes.length || e.matches("input,select,textarea,button,table,tr,td,th,svg,iframe")) return b;
    const range = document.createRange();
    range.selectNodeContents(e);
    const r = range.getBoundingClientRect();
    const ink = { left: Math.max(r.left, b.left), top: Math.max(r.top, b.top), right: Math.min(r.right, b.right), bottom: Math.min(r.bottom, b.bottom) };
    return ink.right - ink.left < 4 || ink.bottom - ink.top < 4 ? b : ink;
  };
  const box = el.getBoundingClientRect();
  let area = edges(el);
  const pair = el instanceof HTMLLabelElement ? [el.control] : [...((el as HTMLInputElement).labels ?? [])];
  for (const other of pair) {
    if (!other || !other.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const o = edges(other);
    if (o.right - o.left < 3 || Math.max(o.left - area.right, area.left - o.right, o.top - area.bottom, area.top - o.bottom) > 40) continue;
    area = { left: Math.min(area.left, o.left), top: Math.min(area.top, o.top), right: Math.max(area.right, o.right), bottom: Math.max(area.bottom, o.bottom) };
  }
  return { x: area.left - box.left, y: area.top - box.top, width: area.right - area.left, height: area.bottom - area.top };
}

export type ScrollPlan = { el: Element; left: [number, number]; top: [number, number] }[];

/** Quanto cada área de rolagem em volta do elemento precisa andar para ele ficar no meio da tela. Vazio = já está bom. */
export function scrollPlan(el: Element): ScrollPlan {
  const r = el.getBoundingClientRect();
  const at = { x: [r.left, r.right], y: [r.top, r.bottom] };
  const root = document.scrollingElement;
  const plan: ScrollPlan = [];
  const parentOf = (e: Element): Element | null => e.assignedSlot ?? e.parentElement ?? ((e.getRootNode() as ShadowRoot).host || null);
  const axis = (pos: number[], from: number, to: number, scroll: number, max: number): number => {
    const size = to - from;
    const margin = Math.min(56, size * 0.12);
    const length = pos[1] - pos[0];
    if (pos[0] >= from + margin - 1 && pos[1] <= to - margin + 1) return scroll;
    if (length > size - 2 * margin && pos[0] <= from + margin && pos[1] >= to - margin) return scroll; // já toma a área toda
    const want = length > size - 2 * margin ? from + margin : from + (size - length) / 2;
    return Math.max(0, Math.min(max, scroll + pos[0] - want));
  };
  for (let p = parentOf(el); p; p = parentOf(p)) {
    const s = getComputedStyle(p);
    const isRoot = p === root;
    if (!isRoot && p === document.documentElement) continue;
    const b = isRoot ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight } : p.getBoundingClientRect();
    const canY = p.scrollHeight - p.clientHeight > 1 && (isRoot || /auto|scroll|overlay/.test(s.overflowY));
    const canX = p.scrollWidth - p.clientWidth > 1 && (isRoot || /auto|scroll|overlay/.test(s.overflowX));
    if (!canX && !canY) continue;
    const top = canY ? axis(at.y, b.top, b.bottom, p.scrollTop, p.scrollHeight - p.clientHeight) : p.scrollTop;
    const left = canX ? axis(at.x, b.left, b.right, p.scrollLeft, p.scrollWidth - p.clientWidth) : p.scrollLeft;
    const [dx, dy] = [left - p.scrollLeft, top - p.scrollTop];
    at.x = at.x.map((v) => v - dx);
    at.y = at.y.map((v) => v - dy);
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) plan.push({ el: p, left: [p.scrollLeft, left], top: [p.scrollTop, top] });
  }
  return plan;
}

export function scrollStep(plan: ScrollPlan, p: number): void {
  for (const s of plan) s.el.scrollTo({ left: s.left[0] + (s.left[1] - s.left[0]) * p, top: s.top[0] + (s.top[1] - s.top[0]) * p, behavior: "instant" });
}
