/**
 * timeline.ts - monta o tempo do vídeo a partir da FALA. Funções puras, tudo em quadros.
 *
 * A frase é a unidade: ela toca inteira, sem corte, e a frase seguinte vem em seguida. A tela se encaixa nela:
 *   - o clique cai quando a voz acaba de dizer o nome do alvo;
 *   - antes do clique a tela fica no último quadro ANTES dele, nunca na tela seguinte;
 *   - depois do clique o app reage na velocidade real, sem os trechos parados;
 *   - a frase seguinte só começa com a tela pronta para ela.
 */
import { FPS, VIEWPORT, type Action, type Chapter, type Criterion, type Demo, type Pointer, type RecordedStep, type Recording, type Word } from "../src/types";
import { plain, sameWord } from "./facts";

const F = (sec: number) => Math.round(sec * FPS);

/** Respiro entre frases. */
const GAP = F(0.34);
/** O mouse para no alvo antes de clicar. */
const DWELL = F(0.27);
/** Tela parada depois de um clique (servidor respondendo) aparece no máximo por este tempo. */
const STILL_MS = 200;
/** Uma prova fica na tela pelo menos por este tempo. */
const PROOF = F(0.9);
/** Reação do app depois que a frase acabou. Passou disso, vira silêncio: o meio da espera sai. */
const TAIL_REACTION = F(0.8);
/** O vídeo não passa disto sem fala. */
const QUIET = F(2);
/** Fim do critério: quanto o resultado fica na tela depois da frase e, se ele chegou depois dela, depois da prova. */
const OUTRO_HOLD = F(0.9);
const LATE_HOLD = F(0.3);
/** O vídeo escondeu isto da espera, em segundos? Então ele diz quanto ela durou. Um carregamento comum não precisa de aviso. */
const HIDDEN_WAIT = 2;
/** Tempo do aviso na tela: o bastante para ler. */
const SKIP_NOTE = F(1.2);
/** Onda do clique: o mouse só sai do lugar depois dela. */
export const RIPPLE = 8;

export interface Said {
  id: string;
  /** Quadros de fala, já sem o silêncio das pontas. */
  frames: number;
  words: Word[];
}

/* ------------------------------------------------------------------ */
/* Fala                                                                */
/* ------------------------------------------------------------------ */

const tokens = (s: string) => plain(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Quadro, contado do começo da frase, em que a voz acaba de dizer o nome do alvo. null = a frase não diz. */
export function mention(words: Word[], label: string, afterMs = 0): number | null {
  const all = tokens(label);
  const wanted = all.some((w) => w.length > 3 || /\d/.test(w)) ? all.filter((w) => w.length > 3 || /\d/.test(w)) : all;
  const hit = (w: Word) => tokens(w.word).some((t) => wanted.some((x) => sameWord(t, x)));
  const first = words.findIndex((w) => w.startMs >= afterMs - 1 && hit(w));
  if (first < 0) return null;
  let last = first;
  while (last + 1 < words.length && hit(words[last + 1]) && words[last + 1].endMs - words[first].endMs <= 500) last++;
  return F(words[last].endMs / 1000);
}

/* ------------------------------------------------------------------ */
/* Tela                                                                */
/* ------------------------------------------------------------------ */

/** Último quadro gravado que já existia em `ms`. */
export function frameAt(frames: number[], ms: number): number {
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid] <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** O que muda na tela entre dois instantes, na velocidade real, sem os trechos parados. `limit`: máximo de quadros. */
export function reaction(frames: number[], from: number, to: number, limit: number): number[] {
  const first = frameAt(frames, from);
  const last = frameAt(frames, to);
  const at: number[] = [0]; // ms de cada quadro gravado, já sem os trechos parados
  let previous = from;
  for (let i = first + 1; i <= last; i++) {
    at.push(at[at.length - 1] + Math.min(frames[i] - previous, STILL_MS));
    previous = frames[i];
  }
  const source: number[] = [];
  const total = Math.ceil((at[at.length - 1] * FPS) / 1000);
  for (let f = 1, i = 0; f <= total; f++) {
    while (i + 1 < at.length && at[i + 1] <= (f * 1000) / FPS + 1) i++;
    source.push(first + i);
  }
  if (source.length && source[source.length - 1] !== last) source.push(last);
  if (source.length > limit) source.splice(Math.floor(limit * 0.4), source.length - limit);
  return source;
}

/**
 * O vídeo escondeu boa parte da espera: quem assiste precisa ler quanto ela durou antes de o resultado entrar. Se a tela
 * ficou parada esperando, para nela em `play` o tempo do aviso. Devolve em quantos quadros o aviso acaba.
 */
function holdWait(frames: number[], a: Action, play: number[]): number {
  const began = a.typed ?? a.down;
  const first = frameAt(frames, began);
  const last = frameAt(frames, a.end);
  const lasted = (i: number) => (i < last ? frames[i + 1] : a.end) - Math.max(frames[i], began);
  let still = first;
  for (let i = first + 1; i <= last; i++) if (lasted(i) > lasted(still)) still = i;
  if (lasted(still) < 2 * STILL_MS) return Math.max(play.length, SKIP_NOTE); // espera com animação: o aviso cobre ela toda
  const until = play.filter((s) => s <= still).length;
  play.splice(until, 0, ...new Array<number>(Math.max(0, SKIP_NOTE - until)).fill(still));
  return Math.max(until, SKIP_NOTE);
}

/** Tempo do mouse até o alvo: cresce com a distância e com o alvo pequeno (lei de Fitts), como a mão. */
function glideFrames(dist: number, size: number): number {
  return F(Math.min(0.75, Math.max(0.34, 0.2 + 0.1 * Math.log2(1 + dist / Math.max(14, size)))));
}

/* ------------------------------------------------------------------ */
/* Capítulos                                                           */
/* ------------------------------------------------------------------ */

/** Cartões: as frases uma depois da outra. */
export function cardChapter(id: string, kind: "intro" | "outro", lines: Said[], lead: number, hold: number): Chapter {
  const speech: Chapter["speech"] = [];
  let at = lead;
  for (const l of lines) {
    speech.push({ line: l.id, at });
    at += l.frames + GAP;
  }
  const frames = at - GAP + hold;
  return { id, kind, frames, card: frames, cues: speech.map((s) => s.at), speech, captions: [] };
}

export const introChapter = (lines: Said[]) => cardChapter("intro", "intro", lines, F(0.5), F(0.7));
export const outroChapter = (lines: Said[]) => cardChapter("outro", "outro", lines, F(0.4), F(1.8));

/** Instante da gravação em que a tela está pronta para o que vem depois da ação `j` do passo `k`. */
function readyAfter(steps: RecordedStep[], k: number, j: number): number {
  const next = steps[k].actions[j + 1];
  if (next) return next.ready;
  if (k + 1 < steps.length) return Math.max(steps[k].to, steps[k + 1].actions[0]?.ready ?? steps[k + 1].to);
  return steps[k].to;
}

/** `lines`: nome, motivo e uma frase por passo. */
export function criterionChapter(c: Criterion, rec: Recording, lines: Said[]): { chapter: Chapter; problems: string[] } {
  const problems: string[] = [];
  const { frames, steps } = rec;
  const [name, why, ...says] = lines;
  const lead = F(0.4);
  const speech: Chapter["speech"] = [{ line: name.id, at: lead }, { line: why.id, at: lead + name.frames + GAP }];
  const card = speech[1].at + why.frames + F(0.4);
  const cues = speech.map((s) => s.at);

  // a partir daqui, 0 = primeiro quadro do app
  const demo: Demo = { source: [], moves: [], clicks: [], rings: [], popups: [], keys: [], skips: [], urls: [], proofs: [] };
  const captions: Chapter["captions"] = [];
  const src = demo.source;
  const mouse = { x: VIEWPORT.width * 0.55, y: VIEWPORT.height * 0.6, free: 0 };
  demo.moves.push({ from: -1, to: 0, x0: mouse.x, y0: mouse.y, x1: mouse.x, y1: mouse.y, pointer: "default" });
  const away = (p: { x: number; y: number }) => Math.hypot(p.x - mouse.x, p.y - mouse.y);
  /** Mouse parado depois da ação: a tela embaixo dele trocou, e o formato troca junto. */
  let rest: { at: number; pointer: Pointer } | null = null;
  const settleMouse = (until: number) => {
    if (rest && rest.at < until) demo.moves.push({ from: rest.at, to: rest.at + 1, x0: mouse.x, y0: mouse.y, x1: mouse.x, y1: mouse.y, pointer: rest.pointer });
    rest = null;
  };
  const glide = (from: number, frames: number, p: { x: number; y: number }, pointer: Pointer) => {
    settleMouse(from);
    demo.moves.push({ from, to: from + frames, x0: mouse.x, y0: mouse.y, x1: p.x, y1: p.y, pointer });
    Object.assign(mouse, { x: p.x, y: p.y, free: from + frames });
  };
  src.push(frameAt(frames, steps[0].from));
  const hold = (until: number) => {
    while (src.length < until) src.push(src[src.length - 1]);
  };
  let lastClick = 0;
  let popup: Demo["popups"][number] | null = null;
  const closePopup = (at: number) => {
    if (popup) popup.to = at;
    popup = null;
  };

  let start = F(0.25);
  let previousEnd = 0;
  const quiet = (k: number, frames: number) => void problems.push(`${c.id}, passo ${k}: ${(frames / FPS).toFixed(1)}s de silêncio depois da frase; fale um pouco mais nesse passo ou divida as ações dele`);
  steps.forEach((step, k) => {
    const said = says[k];
    if (k > 0 && start - previousEnd > QUIET) quiet(k, start - previousEnd);
    const s = start;
    const e = s + said.frames;
    speech.push({ line: said.id, at: card + s });
    if (captions.length) captions[captions.length - 1].to = card + s;
    captions.push({ from: card + s, to: card + e, text: c.steps[k].say.trim() });

    // quando a voz fala de cada alvo
    const pointed = step.actions.filter((a) => a.point);
    let heard = 0;
    const wants = new Map<Action, number>();
    pointed.forEach((a, i) => {
      const at = mention(said.words, `${a.label} ${a.text ?? ""}`, heard);
      if (at !== null) heard = (at * 1000) / FPS;
      wants.set(a, s + (at ?? Math.round((said.frames * (i + 1)) / (pointed.length + 1))));
    });

    step.actions.forEach((a, j) => {
      // prova passageira: a tela para nela, e o resto da reação passa depois da frase
      const passing = step.brief !== undefined && j === step.actions.length - 1;
      const until = passing ? step.brief! : readyAfter(steps, k, j);
      if (a.kind === "scroll") {
        hold(Math.max(src.length, s + 2));
        closePopup(src.length);
        for (let i = frameAt(frames, a.down) + 1; i <= frameAt(frames, a.end); i++) src.push(i); // 1 passo por quadro: liso
        src.push(...reaction(frames, a.end, until, TAIL_REACTION));
        return;
      }
      let at: number;
      if (a.point) {
        const g = glideFrames(away(a.point), a.box ? Math.min(a.box.width, a.box.height) : 20);
        const arrival = Math.max(wants.get(a)! - DWELL, src.length + 2, Math.max(mouse.free, lastClick + RIPPLE, s - GAP) + g);
        glide(arrival - g, g, a.point, a.pointer);
        hold(arrival);
        src.push(...reaction(frames, a.ready, a.at, DWELL - 1)); // o alvo reage ao mouse em cima
        at = arrival + DWELL;
        hold(at);
        if (a.box) demo.rings.push({ from: arrival - 4, to: at + 5, box: a.box, kind: "target" });
        if (a.kind !== "hover") demo.clicks.push(at);
      } else {
        at = Math.max(src.length + 2, wants.get(a) ?? s + Math.round(said.frames * 0.5));
        hold(at);
        demo.keys.push({ from: at - 3, to: at + F(0.9), label: a.label });
      }
      lastClick = at;
      closePopup(at + 1);

      if (a.typed) {
        const first = frameAt(frames, a.down) + 1;
        const letters = frameAt(frames, a.typed) - first + 1;
        const n = Math.min(F(1.5), letters * 3);
        hold(at + 4);
        for (let f = 0; f < n; f++) src.push(first + Math.floor((f * letters) / n));
      }
      const nextWant = pointed[pointed.indexOf(a) + 1];
      const limit = Math.max(TAIL_REACTION, (nextWant ? wants.get(nextWant)! - DWELL : e + TAIL_REACTION) - src.length);
      const play = reaction(frames, a.typed ?? a.down, until, limit);
      const waited = (a.end - (a.typed ?? a.down)) / 1000;
      // no estado passageiro parte da espera é da skill, que atrasa a rede
      if (waited - play.length / FPS >= HIDDEN_WAIT && !passing) demo.skips.push({ from: src.length, to: src.length + holdWait(frames, a, play), sec: Math.round(waited * 10) / 10 });
      if (a.popup) {
        popup = { from: a.popup.kind === "list" ? at + 2 : Math.max(at + 2, src.length + play.length), to: 0, popup: a.popup }; // janela e arquivo chegam no fim da espera
        demo.popups.push(popup);
      }
      src.push(...play);
      hold(at + 3);
      if (a.rest && a.rest !== a.pointer && !passing) rest = { at: Math.max(src.length - 1, mouse.free), pointer: a.rest };
    });

    let done = src.length;
    if (step.proof) {
      const from = Math.max(src.length + (step.actions.length ? 3 : 0), s + 5);
      const to = Math.max(e + 3, from + PROOF);
      demo.rings.push({ from, to, box: step.proof, kind: "proof" });
      demo.proofs.push({ at: Math.min(to - 4, from + F(0.6)), step: k });
      const b = step.proof;
      // o mouse aponta por baixo; sem espaço embaixo, pela esquerda
      const below = b.y + b.height + 4;
      const spot = step.spot ?? (below <= VIEWPORT.height - 26 || b.x < 34 ? { x: Math.min(b.x + b.width - 10, b.x + Math.max(16, Math.min(150, b.width * 0.5))), y: Math.min(below, VIEWPORT.height - 26) } : { x: b.x - 26, y: b.y + Math.min(b.height / 2, 60) });
      const g = glideFrames(away(spot), 40);
      if (away(spot) > 12 && to - from > g + 6) glide(Math.max(from, mouse.free, lastClick + RIPPLE), g, spot, "default");
      done = Math.max(done, from + PROOF);
      if (step.brief !== undefined) {
        hold(to);
        src.push(...reaction(frames, step.brief, readyAfter(steps, k, step.actions.length - 1), TAIL_REACTION));
        done = src.length;
      }
    } else if (c.steps[k].gone) {
      const at = Math.max(e - 2, src.length + 2); // o print do que sumiu: a tela já sem ele
      demo.proofs.push({ at, step: k });
      done = at + 1;
    }
    previousEnd = e;
    start = Math.max(e + GAP, done + 3);
  });

  const total = Math.max(previousEnd + OUTRO_HOLD, Math.max(src.length, ...demo.rings.map((r) => r.to)) + LATE_HOLD);
  if (lead + total - previousEnd > QUIET) quiet(steps.length, lead + total - previousEnd);
  const end = steps[steps.length - 1];
  if (end.proof && end.brief === undefined) demo.rings[demo.rings.length - 1].to = total; // a última prova fica destacada até o fim
  hold(total);
  settleMouse(total);
  closePopup(total);
  // o endereço muda no mesmo quadro que a página
  src.forEach((frame, at) => {
    const url = (rec.urls.findLast((u) => u.at <= frames[frame]) ?? rec.urls[0]).url;
    if (demo.urls.at(-1)?.url !== url) demo.urls.push({ at, url });
  });
  if (captions.length) captions[captions.length - 1].to = card + total;
  return { chapter: { id: c.id, kind: "criterion", frames: card + total, card, cues, speech, captions, demo }, problems };
}
