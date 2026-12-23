/**
 * sync.ts - junta voz e gravação: prepara cada frase (sem silêncio nas pontas, mesmo volume), calcula o tempo do
 * vídeo (timeline.ts) e escreve tmp/manifest.json, tmp/voz.pcm (a trilha pronta) e a legenda .srt.
 */
import fs from "node:fs";
import path from "node:path";
import { FPS, type Chapter, type Manifest, type Recording, type SpeechFile, type Video, type Word } from "../src/types";
import { steady, thumbnails } from "./flicker";
import { AUDIO_HZ, decodePcm, limiter } from "./media";
import { unseen } from "./facts";
import { criterionChapter, frameAt, introChapter, outroChapter, type Said } from "./timeline";
import { delivered, lines, loadVideo, outOf, RAW, STUDIO, TMP } from "./video";

const ms = (n: number) => Math.round((n * AUDIO_HZ) / 1000);
const FRAME = AUDIO_HZ / FPS;
const db = (x: number) => 20 * Math.log10(x + 1e-9);
/** Volume da fala (RMS dos trechos falados). -19 dBFS equivale a cerca de -17 LUFS, o usual em vídeo na web. */
const LOUDNESS = -19;
/**
 * Ritmo máximo da voz clonada, em letras por segundo. A voz pronta fala a 16. Quem conversa depressa passa de 20, e quem
 * assiste não acompanha a tela: a frase é desacelerada, sem mudar o tom.
 */
const PACE = 17;

/** Pausa máxima dentro da frase, em ms. Sem pontuação, mais que isso soa como voz travada; na vírgula, um respiro basta. */
const PAUSE = { word: 120, comma: 280, sentence: 420 };

export interface Clip { pcm: Int16Array; words: Word[] }

/** Deixa a frase pronta: sem silêncio nas pontas, sem pausa fora de lugar, no volume certo e sem estalo nas bordas. */
export function prepare(raw: Int16Array, words: Word[]): Clip {
  const hop = ms(10);
  const levels: number[] = [];
  for (let i = 0; i + hop <= raw.length; i += hop) {
    let sum = 0;
    for (let j = i; j < i + hop; j++) sum += (raw[j] / 32768) ** 2;
    levels.push(Math.sqrt(sum / hop));
  }
  const top = Math.max(...levels);
  if (!levels.length || db(top) < -50) throw new Error("áudio mudo");
  const loud = levels.map((l) => db(l) > db(top) - 40);
  const first = Math.max(0, loud.indexOf(true) - 2);
  const last = Math.min(levels.length, loud.lastIndexOf(true) + 9); // o "s" final é fraco e demora a sumir

  // trechos que ficam, em blocos de 10 ms: tudo, menos o miolo das pausas longas demais
  const keep: [number, number][] = [];
  let from = first;
  for (let i = first; i < last; i++) {
    if (loud[i]) continue;
    let end = i;
    while (end < last && !loud[end]) end++;
    if (end < last) {
      const before = words.filter((w) => w.startMs < (i + 1) * 10).at(-1)?.word ?? "";
      const limit = /[.;:!?…]["”)]*$/.test(before) ? PAUSE.sentence : /,["”)]*$/.test(before) ? PAUSE.comma : PAUSE.word;
      const extra = end - i - limit / 10;
      if (extra > 0) {
        const cut = i + Math.ceil(limit / 20); // corta no meio do silêncio: as duas pontas da palavra ficam inteiras
        keep.push([from, cut]);
        from = cut + extra;
      }
    }
    i = end;
  }
  keep.push([from, last]);
  const moved = (t: number) => {
    let out = 0;
    for (const [a, b] of keep) out += Math.min(Math.max(t / 10 - a, 0), b - a);
    return out * 10;
  };
  const pcm = new Int16Array(keep.reduce((n, [a, b]) => n + (b - a) * hop, 0));
  let at = 0;
  for (const [a, b] of keep) {
    pcm.set(raw.subarray(a * hop, b * hop), at);
    at += (b - a) * hop;
  }

  const speech = levels.filter((l) => db(l) > db(top) - 25);
  const rms = Math.sqrt(speech.reduce((a, l) => a + l * l, 0) / speech.length);
  let peak = 1;
  for (const x of pcm) peak = Math.max(peak, Math.abs(x));
  const gain = Math.min(10 ** ((LOUDNESS - db(rms)) / 20), (32767 * 0.89) / peak);
  const [fadeIn, fadeOut] = [ms(8), ms(50)];
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(pcm[i] * gain * Math.min(1, i / fadeIn, (pcm.length - 1 - i) / fadeOut));
  return { pcm, words: words.map((w) => ({ word: w.word, startMs: moved(w.startMs), endMs: moved(w.endMs) })) };
}

const srtTime = (frame: number) => {
  const t = Math.round((frame * 1000) / FPS);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(t / 3.6e6))}:${p(Math.floor(t / 6e4) % 60)}:${p(Math.floor(t / 1000) % 60)},${p(t % 1000, 3)}`;
};

export async function sync(v: Video): Promise<{ manifest: Manifest; problems: string[] }> {
  const spoken = JSON.parse(fs.readFileSync(path.join(TMP, "audio", "falas.json"), "utf8")) as SpeechFile;
  const script = lines(v);
  const slot = limiter(6);
  const clips = new Map<string, Clip>();
  const said = new Map<string, Said>();
  await Promise.all(script.map((l) => slot(async () => {
    const s = spoken.lines[l.id];
    if (!s) throw new Error(`falta a voz da frase ${l.id}: rode de novo`);
    const file = path.join(STUDIO, s.file);
    let clip = prepare(await decodePcm(file, AUDIO_HZ), s.words);
    const tempo = Math.max(0.85, (PACE * clip.pcm.length) / AUDIO_HZ / s.letters);
    if (spoken.clone && tempo < 0.98) clip = prepare(await decodePcm(file, AUDIO_HZ, tempo), s.words.map((w) => ({ ...w, startMs: w.startMs / tempo, endMs: w.endMs / tempo })));
    clips.set(l.id, clip);
    said.set(l.id, { id: l.id, frames: Math.ceil(clip.pcm.length / FRAME), words: clip.words });
  })));
  const of = (group: string) => script.filter((l) => l.group === group).map((l) => said.get(l.id)!);

  const problems: string[] = [];
  const dates: string[] = [];
  const recorded = new Map<string, Recording>();
  const built = await Promise.all(v.criteria.map((c) => slot(async () => {
    const rec = JSON.parse(fs.readFileSync(path.join(RAW, `${c.id}.json`), "utf8")) as Recording;
    recorded.set(c.id, rec);
    const { chapter, problems: slow } = criterionChapter(c, rec, of(c.id));
    problems.push(...slow);
    dates.push(rec.recordedAt);
    const scrolls = rec.steps.flatMap((s) => s.actions).filter((a) => a.kind === "scroll").map((a) => [frameAt(rec.frames, a.down), frameAt(rec.frames, a.end)]);
    const calm = steady(chapter.demo!.source, await thumbnails(path.join(RAW, c.id), rec.frames.length), (f) => scrolls.some(([a, b]) => f >= a && f <= b));
    chapter.demo!.source = calm.source;
    return chapter;
  })));
  const chapters: Chapter[] = [introChapter(of("intro")), ...built, outroChapter(of("outro"))];

  const manifest: Manifest = {
    title: v.title, app: v.app, before: v.before, after: v.after, goal: v.goal, brand: v.brand,
    criteria: v.criteria.map(({ id, name, why }) => ({ id, name, why })),
    chapters,
    out: outOf(v.title),
    notes: v.criteria.flatMap((c) => c.steps.flatMap((s, k) => {
      const only = unseen(s, recorded.get(c.id)!.steps[k]); // a gravação já recusou o que não está em offscreen
      return only.length ? [`${c.id}, passo ${k + 1}: a voz diz ${only.join(", ")}, que a tela não mostra como texto`] : [];
    })),
    voice: spoken.clone ? `voz clonada ${spoken.voice}` : spoken.voice,
    recordedAt: dates.sort()[0],
    commit: process.env.FV_COMMIT || undefined,
  };

  // a trilha inteira de uma vez: cada frase cai na amostra exata do quadro dela
  const total = chapters.reduce((n, c) => n + c.frames, 0);
  const track = new Int16Array(Math.round(total * FRAME));
  const srt: string[] = [];
  let base = 0;
  for (const c of chapters) {
    for (const s of c.speech) track.set(clips.get(s.line)!.pcm, Math.round((base + s.at) * FRAME));
    const texts = c.captions.length ? c.captions : [];
    const cards = c.speech.slice(0, c.speech.length - texts.length).map((s) => ({ from: s.at, to: s.at + said.get(s.line)!.frames, text: script.find((l) => l.id === s.line)!.text }));
    for (const t of [...cards, ...texts]) srt.push(`${srt.length + 1}\n${srtTime(base + t.from)} --> ${srtTime(base + t.to)}\n${t.text}\n`);
    base += c.frames;
  }
  fs.mkdirSync(path.join(STUDIO, manifest.out), { recursive: true });
  fs.writeFileSync(path.join(TMP, "voz.pcm"), Buffer.from(track.buffer));
  fs.writeFileSync(path.join(TMP, "manifest.json"), JSON.stringify(manifest));
  fs.writeFileSync(delivered(manifest, ".srt"), srt.join("\n"));
  return { manifest, problems };
}

if (require.main === module) {
  loadVideo()
    .then(sync)
    .then(({ manifest, problems }) => {
      const sec = manifest.chapters.reduce((n, c) => n + c.frames, 0) / FPS;
      console.log(`[sync] ${manifest.chapters.length} capítulos, ${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")} de vídeo`);
      if (!problems.length) return;
      console.error(`[sync] ${problems.length} problema(s) de ritmo:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
      process.exit(1);
    })
    .catch((e) => {
      console.error(`[sync] ERRO: ${e instanceof Error ? e.message : e}`);
      process.exit(1);
    });
}
