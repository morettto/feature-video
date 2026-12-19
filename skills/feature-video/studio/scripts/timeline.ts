/**
 * timeline.ts - amarra cada trecho da fala ao instante da tela em que ele acontece (funcoes puras).
 *
 * A narracao e dividida por "|" e a gravacao marca o mesmo numero de pontos com rec.beat().
 * O trecho N so comeca quando a tela chega no ponto N. O app roda SEMPRE em velocidade real:
 * fala mais longa que a acao = a tela espera parada no resultado; acao mais longa = a fala espera.
 */
import type { AudioSegment, TimePoint, WordTiming } from "../src/types";

/** A tela mostra primeiro, a voz comenta logo depois. */
export const SPEECH_LAG_SEC = 0.15;
/** Tempo para ler o resultado final depois da ultima palavra. */
export const TAIL_SEC = 0.5;
/** A fala do clique termina este tanto depois do mouse chegar no alvo (o clique sai ~0,15s depois). */
export const CLICK_SPEECH_END_SEC = 0.3;
/** No cartao de capitulo, a fala comeca este tanto antes dele sair (quem apresenta ja vai falando). */
export const CARD_OVERLAP_SEC = 0.9;
/** Fala mais longa que o trecho: a tela espera este tanto depois da prova (destaque ja desenhado). */
export const PROOF_HOLD_AFTER_SEC = 0.5;
/** Tela sem fala por mais que isso (s) num trecho e erro: o video fica mudo e parado. */
export const MAX_SILENCE_SEC = 2.0;

export const splitNarration = (narration: string): string[] => narration.split("|").map((p) => p.trim()).filter(Boolean);

const letters = (s: string) => s.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").length;

/** Emenda entre dois trechos: o anterior toca ate `end` e o proximo comeca em `start` (s do MP3). */
export interface Cut {
  end: number;
  start: number;
}
/** Da pausa gravada entre as frases (ate 1s) so fica isto de cada lado: a voz nao para entre os trechos. */
const PAUSE_AFTER_SEC = 0.2;
const PAUSE_BEFORE_SEC = 0.12;

/** Energia (RMS) do audio em janelas de ENVELOPE_SEC: e onde a voz de fato pausa. */
export const ENVELOPE_SEC = 0.01;
export function envelope(samples: Float32Array, sampleRate: number): Float32Array {
  const n = Math.max(1, Math.round(sampleRate * ENVELOPE_SEC));
  const out = new Float32Array(Math.ceil(samples.length / n));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    const end = Math.min(samples.length, (i + 1) * n);
    for (let j = i * n; j < end; j++) sum += samples[j] * samples[j];
    out[i] = Math.sqrt(sum / Math.max(1, end - i * n));
  }
  return out;
}

/**
 * Leva o corte para a pausa REAL da voz entre `lo` e `hi` (s). O tempo das palavras vem do reconhecimento
 * de fala e erra por 0,1 a 0,3s: cortar ali partia a palavra no meio e ela voltava depois da espera.
 * Escolhe a pausa mais longa da janela e apara o excesso dela; sem pausa, o ponto mais baixo.
 */
export function snapToPause(env: Float32Array, estSec: number, lo: number, hi: number): Cut {
  const a = Math.max(0, Math.floor(lo / ENVELOPE_SEC));
  const b = Math.min(env.length - 1, Math.ceil(hi / ENVELOPE_SEC));
  if (b <= a) return { end: estSec, start: estSec };
  let peak = 0;
  let low = Infinity;
  let lowAt = a;
  for (let i = a; i <= b; i++) {
    peak = Math.max(peak, env[i]);
    if (env[i] < low) [low, lowAt] = [env[i], i];
  }
  const quiet = Math.max(low * 2, peak * 0.06);
  let best: [number, number] | null = null;
  for (let i = a; i <= b; i++) {
    if (env[i] > quiet) continue;
    let j = i;
    while (j + 1 <= b && env[j + 1] <= quiet) j++;
    if (!best || j - i > best[1] - best[0] || (j - i === best[1] - best[0] && Math.abs((i + j) / 2 * ENVELOPE_SEC - estSec) < Math.abs((best[0] + best[1]) / 2 * ENVELOPE_SEC - estSec))) best = [i, j];
    i = j;
  }
  if (!best || best[1] - best[0] < 2) return { end: lowAt * ENVELOPE_SEC, start: lowAt * ENVELOPE_SEC };
  let [from, to] = best;
  while (from > 0 && env[from - 1] <= quiet) from--;
  while (to + 1 < env.length && env[to + 1] <= quiet) to++;
  const mid = ((from + to) / 2) * ENVELOPE_SEC;
  return { end: Math.min(mid, from * ENVELOPE_SEC + PAUSE_AFTER_SEC), start: Math.max(mid, to * ENVELOPE_SEC - PAUSE_BEFORE_SEC) };
}

/**
 * Instantes (s) do MP3 em que cada trecho comeca: no meio do silencio antes da 1a palavra dele.
 * Com `env` (energia do audio), o corte vai para a pausa real da voz perto dali.
 */
export function phraseCuts(phrases: string[], words: WordTiming[], env?: Float32Array): Cut[] {
  const cuts: Cut[] = [];
  let target = 0;
  for (const phrase of phrases.slice(0, -1)) {
    target += letters(phrase);
    let seen = 0;
    let i = 0;
    while (i < words.length && seen < target) seen += letters(words[i++].word);
    const prevEnd = words[i - 1]?.endMs ?? 0;
    const nextStart = words[i]?.startMs ?? prevEnd;
    const est = (prevEnd + nextStart) / 2000;
    if (!env) cuts.push({ end: est, start: est });
    else {
      // janela: do inicio da ultima palavra do trecho ao fim da primeira do proximo, folga para o erro do ASR
      const lo = Math.max((words[i - 1]?.startMs ?? 0) / 1000 + 0.05, est - 0.45);
      const hi = Math.min((words[i]?.endMs ?? nextStart) / 1000 - 0.05, est + 0.45);
      cuts.push(snapToPause(env, est, Math.min(lo, est), Math.max(hi, est)));
    }
  }
  return cuts;
}

/**
 * Problemas de ritmo da narracao de uma cena demo (lista vazia = ok). O sync trata todos como erro:
 * cada trecho precisa terminar em pontuacao antes do "|" e nenhum trecho pode passar de MAX_SILENCE_SEC
 * sem fala.
 */
export function narrationProblems(phrases: string[], silences: number[]): string[] {
  const out: string[] = [];
  if (phrases.length < 2) out.push('narracao sem "|": divida em trechos (cada "|" vira um rec.beat()) para a fala acompanhar a tela');
  phrases.slice(0, -1).forEach((p, i) => {
    if (!/[.,:;!?…]$/.test(p)) out.push(`trecho ${i + 1} "...${p.slice(-30)}" acaba sem pontuacao: ponha o "|" depois de virgula ou ponto`);
  });
  silences.forEach((sec, k) => {
    if (sec > MAX_SILENCE_SEC) out.push(`trecho ${k + 1} tem ${sec.toFixed(1)}s de tela sem fala (maximo ${MAX_SILENCE_SEC}s): fale mais nesse trecho (cerca de ${Math.ceil(sec * 2.5)} palavras) ou use rec.offCamera() no que nao interessa`);
  });
  return out;
}

export interface Timeline {
  audio: AudioSegment[];
  timeMap: TimePoint[];
  durationSec: number;
  /** Segundos de tela sem fala em cada trecho (para avisar o agente). */
  silences: number[];
}

/**
 * @param beats instantes da gravacao (s), um a menos que os trechos de fala.
 * @param clicks instantes da gravacao (s) em que o mouse chega num botao (eventos de clique). Num trecho
 *   com clique, a fala termina junto com o clique, como quem fala enquanto faz ("...e salvamos" + clique),
 *   em vez de acabar antes e deixar o mouse andando em silencio.
 * @param proofs instantes da gravacao (s) das provas (erro, sucesso, carregamento...). Se a fala do trecho
 *   e mais longa que ele, a tela espera logo depois da prova, que e o que a fala descreve, e nao no fim
 *   do trecho, quando a tela ja pode estar mostrando o proximo resultado.
 */
export function buildTimeline(o: { videoSec: number; beats: number[]; cuts: Cut[]; audioSec: number; leadSec: number; clicks?: number[]; proofs?: number[] }): Timeline {
  const { videoSec, audioSec, leadSec } = o;
  const src = [0, ...o.beats.map((b) => Math.min(Math.max(b, 0), videoSec)), videoSec];
  const from = [0, ...o.cuts.map((c) => c.start)];
  const to = [...o.cuts.map((c) => c.end), audioSec];
  const tl: Timeline = { audio: [], timeMap: [], durationSec: 0, silences: [] };
  let t = 0;
  for (let k = 0; k + 1 < src.length; k++) {
    const last = k + 2 === src.length;
    const videoAt = t + (k === 0 ? leadSec : 0);
    const videoEnd = videoAt + (src[k + 1] - src[k]);
    const speechLen = to[k] - from[k];
    // no capitulo, a fala entra enquanto o cartao sai; fora dele, logo depois da tela
    let speechAt = k === 0 ? Math.max(t, videoAt - (leadSec ? CARD_OVERLAP_SEC : 0)) : videoAt + SPEECH_LAG_SEC;
    const click = (o.clicks ?? []).find((c) => c >= src[k] && c < src[k + 1]);
    if (click !== undefined) speechAt = Math.max(speechAt, videoAt + (click - src[k]) + CLICK_SPEECH_END_SEC - speechLen);
    const speechEnd = speechAt + speechLen;
    tl.audio.push({ atSec: speechAt, fromSec: from[k], toSec: to[k] });
    const wait = Math.max(0, speechEnd + (last ? TAIL_SEC : 0) - videoEnd);
    const proof = (o.proofs ?? []).find((p) => p >= src[k] && p < src[k + 1]);
    const hold = proof === undefined ? src[k + 1] : Math.min(src[k + 1], proof + PROOF_HOLD_AFTER_SEC);
    t = videoEnd + wait;
    if (wait > 0 && hold < src[k + 1]) {
      const holdAt = videoAt + (hold - src[k]);
      tl.timeMap.push({ out: videoAt, src: src[k] }, { out: holdAt, src: hold }, { out: holdAt + wait, src: hold }, { out: t, src: src[k + 1] });
    } else tl.timeMap.push({ out: videoAt, src: src[k] }, { out: videoEnd, src: src[k + 1] });
    tl.silences.push(Math.max(0, Math.max(videoEnd, speechEnd) - Math.min(videoAt, speechAt) - speechLen));
  }
  tl.durationSec = t;
  return tl;
}

/** Instante do video final em que a tela chega no segundo `srcSec` da gravacao. */
export function outputTime(map: TimePoint[], srcSec: number): number {
  let out = map[0]?.out ?? 0;
  for (let i = 0; i + 1 < map.length; i += 2) if (srcSec >= map[i].src) out = Math.min(map[i].out + (srcSec - map[i].src), map[i + 1].out);
  return out;
}

/** Desloca as palavras junto com o trecho de audio a que pertencem. */
export function retimeWords(words: WordTiming[], audio: AudioSegment[]): WordTiming[] {
  return words.map((w) => {
    const mid = (w.startMs + w.endMs) / 2000;
    const seg = audio.find((a) => mid < a.toSec) ?? audio[audio.length - 1];
    const d = (seg.atSec - seg.fromSec) * 1000;
    return { ...w, startMs: Math.round(w.startMs + d), endMs: Math.round(w.endMs + d) };
  });
}
