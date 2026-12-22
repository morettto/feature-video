/**
 * timeline.ts - amarra cada trecho da fala ao instante da tela em que ele acontece (funcoes puras).
 *
 * A narracao e dividida por "|" e a gravacao marca o mesmo numero de pontos com rec.beat().
 * O trecho N so comeca quando a tela chega no ponto N. O app roda SEMPRE em velocidade real:
 * fala mais longa que a acao = a tela espera parada no resultado; acao mais longa = a fala espera.
 */
import { PROOF_ACTIONS, STEP_ACTIONS, type AudioSegment, type SceneRecordingMeta, type TelemetryEvent, type TimePoint, type WordTiming } from "../src/types";

/** A tela mostra primeiro, a voz comenta logo depois. */
export const SPEECH_LAG_SEC = 0.15;
/** Tempo para ler o resultado final depois da ultima palavra. */
export const TAIL_SEC = 1.0;
/** Respiro entre um trecho de fala e o proximo, com a tela parada no que acabou de ser dito. */
export const PHRASE_GAP_SEC = 0.45;
/** Antes de cada clique ou digitacao a tela para com o alvo destacado por pelo menos este tanto. */
export const STEP_HOLD_SEC = 0.9;
/** A parada comeca este tanto depois do mouse chegar (a captura ja mostra o cursor no alvo). */
const STEP_AT_SEC = 0.08;
/** Sobra de fala que cabe antes de cada acao; o resto espera no fim do trecho, com o resultado na tela. */
const STEP_EXTRA_MAX_SEC = 2.5;
/** Mais acoes que isso num trecho so e corrido demais: quem assiste nao ouve onde clicar. */
export const MAX_ACTIONS_PER_PHRASE = 2;
/** Folga do cartao do criterio antes e depois da fala de apresentacao. */
export const CARD_PAD_SEC = 0.4;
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

/** O que a gravacao precisa ter para o sync aceitar (lista vazia = ok). Conferido logo apos gravar cada cena. */
export function recordingProblems(narration: string, meta: SceneRecordingMeta, telemetry: TelemetryEvent[]): string[] {
  const phrases = splitNarration(narration).length;
  const out: string[] = [];
  if (meta.beats.length !== phrases - 1) {
    out.push(
      `a narracao tem ${phrases} trecho(s) (separados por "|") e a gravacao marcou ${meta.beats.length} rec.beat(); ` +
        `precisa de exatamente ${phrases - 1}. Cada "|" da fala corresponde a um rec.beat() no ponto da tela que ela descreve.`,
    );
  }
  else {
    const from = [0, ...meta.beats];
    from.forEach((at, k) => {
      const acts = telemetry.filter((e) => STEP_ACTIONS.includes(e.action) && e.timeSec >= at && e.timeSec < (from[k + 1] ?? Infinity));
      if (acts.length > MAX_ACTIONS_PER_PHRASE)
        out.push(`trecho ${k + 1} da fala tem ${acts.length} acoes (${acts.map((a) => a.label).join(", ")}); maximo ${MAX_ACTIONS_PER_PHRASE}: explique cada passo num trecho proprio ("|" + rec.beat()) ou tire o que nao interessa com rec.offCamera()`);
    });
  }
  const proofs = telemetry.filter((e) => PROOF_ACTIONS.includes(e.action));
  if (!proofs.length) out.push("nenhum evento de prova (error_shown/success_shown/field_appeared...): o criterio nao fica evidente");
  for (const p of proofs) if (!p.box && p.action !== "field_disappeared") out.push(`evento de prova "${p.label}" sem boundingBox (elemento nao localizado na tela)`);
  return out;
}

export interface Timeline {
  audio: AudioSegment[];
  timeMap: TimePoint[];
  /** Segundo em que o app aparece (depois do cartao do criterio). */
  startSec: number;
  durationSec: number;
  /** Segundos de tela sem fala em cada trecho (para avisar o agente). */
  silences: number[];
}

/**
 * @param beats instantes da gravacao (s), um a menos que os trechos de fala.
 * @param opening o audio comeca com a apresentacao do criterio, falada sobre o cartao antes do app aparecer.
 * @param actions instantes da gravacao (s) em que o mouse chega no alvo de um clique ou digitacao. A tela para
 *   ali, com o alvo destacado, enquanto a fala diz o que vai ser feito; so depois a acao acontece.
 * @param proofs instantes da gravacao (s) das provas (erro, sucesso, carregamento...). Se a fala do trecho
 *   e mais longa que ele, a tela espera logo depois da prova, que e o que a fala descreve, e nao no fim
 *   do trecho, quando a tela ja pode estar mostrando o proximo resultado.
 */
export function buildTimeline(o: { videoSec: number; beats: number[]; cuts: Cut[]; audioSec: number; opening?: boolean; actions?: number[]; proofs?: number[] }): Timeline {
  const { videoSec, audioSec } = o;
  const src = [0, ...o.beats.map((b) => Math.min(Math.max(b, 0), videoSec)), videoSec];
  const from = [0, ...o.cuts.map((c) => c.start)];
  const to = [...o.cuts.map((c) => c.end), audioSec];
  const tl: Timeline = { audio: [], timeMap: [], startSec: 0, durationSec: 0, silences: [] };
  let t = 0;
  if (o.opening) {
    const [a, b] = [from.shift()!, to.shift()!];
    tl.audio.push({ atSec: CARD_PAD_SEC, fromSec: a, toSec: b });
    t = tl.startSec = b - a + 2 * CARD_PAD_SEC;
  }
  for (let k = 0; k + 1 < src.length; k++) {
    const last = k + 2 === src.length;
    const inside = (x: number) => x >= src[k] && x < src[k + 1];
    const acts = (o.actions ?? []).filter(inside);
    const proof = (o.proofs ?? []).find(inside);
    const videoAt = t;
    const pauses = acts.length * STEP_HOLD_SEC;
    const videoEnd = videoAt + (src[k + 1] - src[k]) + pauses;
    const speechLen = to[k] - from[k];
    let speechAt = videoAt + SPEECH_LAG_SEC;
    // fala curta: termina junto com a primeira acao, em vez de acabar antes e deixar o mouse andando mudo
    if (acts.length) speechAt = Math.max(speechAt, videoAt + (acts[0] - src[k]) + STEP_HOLD_SEC - speechLen);
    const speechEnd = speechAt + speechLen;
    tl.audio.push({ atSec: speechAt, fromSec: from[k], toSec: to[k] });
    const wait = Math.max(0, speechEnd + (last ? TAIL_SEC : PHRASE_GAP_SEC) - videoEnd);

    // Onde a tela para: antes de cada acao; a sobra da fala, depois da prova, senao antes das acoes, senao no fim.
    const extra = proof === undefined && acts.length ? Math.min(STEP_EXTRA_MAX_SEC, wait / acts.length) : 0;
    const holds = acts.map((a) => ({ at: Math.min(src[k + 1], a + STEP_AT_SEC), sec: STEP_HOLD_SEC + extra }));
    const left = wait - extra * acts.length;
    if (left > 0) holds.push({ at: proof === undefined ? src[k + 1] : Math.min(src[k + 1], proof + PROOF_HOLD_AFTER_SEC), sec: left });
    holds.sort((a, b) => a.at - b.at);
    let at = src[k];
    for (const h of holds) {
      tl.timeMap.push({ out: t, src: at }, { out: t + h.at - at, src: h.at });
      t += h.at - at + h.sec;
      at = h.at;
    }
    if (at < src[k + 1] || !holds.length) tl.timeMap.push({ out: t, src: at }, { out: t + src[k + 1] - at, src: src[k + 1] });
    t += src[k + 1] - at;
    tl.silences.push(Math.max(0, Math.max(videoEnd, speechEnd) - videoAt - speechLen - pauses));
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

/**
 * Desloca as palavras junto com o trecho de audio a que pertencem. O trecho vem da contagem de letras do
 * roteiro, nao do tempo: o reconhecimento de fala erra 0,1 a 0,3s e jogava a 1a palavra na legenda anterior.
 */
export function retimeWords(words: WordTiming[], audio: AudioSegment[], phrases: string[]): WordTiming[] {
  let k = 0;
  let left = letters(phrases[0] ?? "");
  return words.map((w) => {
    while (left <= 0 && k + 1 < audio.length) left += letters(phrases[++k]);
    left -= letters(w.word);
    const seg = audio[k];
    const inside = (ms: number) => Math.round((seg.atSec + Math.min(Math.max(ms / 1000, seg.fromSec), seg.toSec) - seg.fromSec) * 1000);
    return { ...w, startMs: inside(w.startMs), endMs: inside(w.endMs) };
  });
}
