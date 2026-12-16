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
export const TAIL_SEC = 0.9;

export const splitNarration = (narration: string): string[] => narration.split("|").map((p) => p.trim()).filter(Boolean);

const letters = (s: string) => s.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").length;

/** Instantes (s) do MP3 em que cada trecho comeca: no meio do silencio antes da 1a palavra dele. */
export function phraseCuts(phrases: string[], words: WordTiming[]): number[] {
  const cuts: number[] = [];
  let target = 0;
  for (const phrase of phrases.slice(0, -1)) {
    target += letters(phrase);
    let seen = 0;
    let i = 0;
    while (i < words.length && seen < target) seen += letters(words[i++].word);
    const prevEnd = words[i - 1]?.endMs ?? 0;
    const nextStart = words[i]?.startMs ?? prevEnd;
    cuts.push((prevEnd + nextStart) / 2000);
  }
  return cuts;
}

export interface Timeline {
  audio: AudioSegment[];
  timeMap: TimePoint[];
  durationSec: number;
  /** Segundos de tela sem fala em cada trecho (para avisar o agente). */
  silences: number[];
}

/** @param beats instantes da gravacao (s), um a menos que os trechos de fala. */
export function buildTimeline(o: { videoSec: number; beats: number[]; cuts: number[]; audioSec: number; leadSec: number }): Timeline {
  const { videoSec, audioSec, leadSec } = o;
  const src = [0, ...o.beats.map((b) => Math.min(Math.max(b, 0), videoSec)), videoSec];
  const aud = [0, ...o.cuts, audioSec];
  const tl: Timeline = { audio: [], timeMap: [], durationSec: 0, silences: [] };
  let t = 0;
  for (let k = 0; k + 1 < src.length; k++) {
    const last = k + 2 === src.length;
    const videoAt = t + (k === 0 ? leadSec : 0);
    const videoEnd = videoAt + (src[k + 1] - src[k]);
    const speechAt = videoAt + (k === 0 ? 0 : SPEECH_LAG_SEC); // no capitulo, a fala espera o cartao sair
    const speechEnd = speechAt + (aud[k + 1] - aud[k]);
    tl.audio.push({ atSec: speechAt, fromSec: aud[k], toSec: aud[k + 1] });
    t = Math.max(videoEnd, speechEnd + (last ? TAIL_SEC : 0));
    tl.timeMap.push({ out: videoAt, src: src[k] }, { out: videoEnd, src: src[k + 1] });
    tl.silences.push(Math.max(0, videoEnd - speechEnd));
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
