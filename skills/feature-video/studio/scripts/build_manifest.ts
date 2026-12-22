/**
 * build_manifest.ts - confluencia roteiro + voz + gravacoes -> tmp/manifest.json (AUDIO-DRIVEN).
 *
 *  1. Le tmp/storyboard.json e, de cada cena, a fala (tmp/audio) e a gravacao (tmp/raw).
 *  2. Amarra cada trecho da fala ("|" na narracao) ao rec.beat() da gravacao (timeline.ts): a tela roda em
 *     velocidade real, a fala nunca adianta a tela e a tela espera parada enquanto a fala termina.
 *  3. Escreve tmp/manifest.json (+ out/feature-demo.srt com as legendas).
 *
 * So faz conta: o clipe ja sai pronto da gravacao e o render le os arquivos de onde estao.
 *
 * Uso: node scripts/fv.mjs run sync [--allow-uncovered]
 */
import fs from "node:fs";
import path from "node:path";
import { FPS } from "../src/frames";
import { decodePcm } from "./media";
import { buildTimeline, envelope, narrationProblems, outputTime, phraseCuts, recordingProblems, retimeWords, splitNarration } from "./timeline";
import {
  STEP_ACTIONS,
  chunkWords,
  PROOF_ACTIONS,
  type AudioSceneResult,
  type ManifestScene,
  type RenderManifest,
  type SceneRecordingMeta,
  type Storyboard,
  type TelemetryEvent,
  type TimePoint,
  type UrlMark,
} from "../src/types";

const STUDIO_ROOT = path.resolve(__dirname, "..");
const TMP_DIR = path.join(STUDIO_ROOT, "tmp");
const RAW_DIR = path.join(TMP_DIR, "raw");
const AUDIO_TMP_DIR = path.join(TMP_DIR, "audio");
const MANIFEST_PATH = path.join(TMP_DIR, "manifest.json");
const SRT_PATH = path.join(STUDIO_ROOT, "out", "feature-demo.srt");

/** Respiro depois da fala nos cartoes de abertura e encerramento. */
const BREATHING_SEC = 0.45;
const AUDIO_HZ = 16000;

const args = new Set(process.argv.slice(2));
const ALLOW_UNCOVERED = args.has("--allow-uncovered");

const warnings: string[] = [];
const warn = (msg: string) => {
  warnings.push(msg);
  console.warn(`[sync] AVISO: ${msg}`);
};
const fail = (msg: string): never => {
  console.error(`[sync] ERRO: ${msg}`);
  process.exit(1);
};
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const rel = (p: string) => path.relative(STUDIO_ROOT, p).split(path.sep).join("/");

function readJson<T>(file: string, what: string): T {
  if (!fs.existsSync(file)) fail(`${what} nao encontrado: ${rel(file)}`);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch (err) {
    return fail(`${what} invalido (${rel(file)}): ${(err as Error).message}`);
  }
}

function validateStoryboard(sb: Storyboard): void {
  const required: (keyof Storyboard)[] = ["featureTitle", "featureSubtitle", "appUrl", "voice", "changesSummary", "acceptanceCriteria", "scenes"];
  for (const key of required) if (sb[key] === undefined) fail(`storyboard sem o campo "${key}"`);
  if (!Array.isArray(sb.scenes) || sb.scenes.length === 0) fail("storyboard sem cenas");
  const ids = new Set<string>();
  for (const s of sb.scenes) {
    if (ids.has(s.id)) fail(`id de cena duplicado: ${s.id}`);
    ids.add(s.id);
    if (!["intro", "demo", "outro"].includes(s.type)) fail(`cena ${s.id}: type invalido "${s.type}"`);
  }
  const criteria = new Set(sb.acceptanceCriteria.map((c) => c.id));
  for (const s of sb.scenes) {
    if (s.criterionId && !criteria.has(s.criterionId)) fail(`cena ${s.id}: criterionId "${s.criterionId}" nao existe em acceptanceCriteria`);
    if (s.type === "demo" && !s.criterionId) warn(`cena demo ${s.id} sem criterionId (nao marca nenhum item do checklist)`);
  }
  const uncovered = sb.acceptanceCriteria.filter((c) => !sb.scenes.some((s) => s.type === "demo" && s.criterionId === c.id));
  if (uncovered.length > 0) {
    const list = uncovered.map((c) => `${c.id} (${c.label})`).join("; ");
    if (ALLOW_UNCOVERED) warn(`criterios SEM cena demo: ${list}`);
    else fail(`criterios de aceite sem cena demo que os comprove: ${list}. Grave-os ou use --allow-uncovered.`);
  }
  if (sb.scenes[0].type !== "intro") warn("a primeira cena nao e 'intro'");
  if (sb.scenes[sb.scenes.length - 1].type !== "outro") warn("a ultima cena nao e 'outro'");
}

/** Leva os eventos para o tempo da cena e numera os passos: o destaque do alvo dura ate a acao acontecer. */
function adjustTelemetry(events: TelemetryEvent[], map: TimePoint[]): TelemetryEvent[] {
  let step = 0;
  return [...events]
    .sort((a, b) => a.timeSec - b.timeSec)
    .map((e) => ({
      ...e,
      timeSec: round3(outputTime(map, e.timeSec)),
      ...(STEP_ACTIONS.includes(e.action) ? { step: ++step, untilSec: round3(outputTime(map, e.timeSec + (e.action === "type" ? 1.5 : 0.2))) } : {}),
    }));
}

function adjustUrlTimeline(marks: UrlMark[], map: TimePoint[]): UrlMark[] {
  const real = marks.filter((m) => m.url && m.url !== "about:blank");
  return real.map((m, i) => ({ url: m.url, timeSec: i === 0 ? 0 : round3(outputTime(map, m.timeSec)) }));
}

/** SRT no tempo do video: uma linha por bloco de legenda. */
function srt(scenes: ManifestScene[]): string {
  const stamp = (ms: number) => new Date(Math.round(ms)).toISOString().slice(11, 23).replace(".", ",");
  const blocks: string[] = [];
  let startFrame = 0;
  for (const s of scenes) {
    const at = (startFrame / FPS) * 1000;
    for (const c of chunkWords(s.words)) blocks.push(`${blocks.length + 1}\n${stamp(at + c.startMs)} --> ${stamp(at + c.endMs)}\n${c.words.map((w) => w.word).join(" ")}\n`);
    startFrame += s.durationInFrames;
  }
  return blocks.join("\n");
}

async function main(): Promise<void> {
  const syncErrors: string[] = [];
  const storyboard = readJson<Storyboard>(path.join(TMP_DIR, "storyboard.json"), "storyboard");
  validateStoryboard(storyboard);

  const scenes: ManifestScene[] = [];
  const report: string[][] = [];

  const audioClones = new Set<string>();
  for (const sb of storyboard.scenes) {
    const audio = readJson<AudioSceneResult>(path.join(AUDIO_TMP_DIR, `${sb.id}.json`), `audio da cena ${sb.id} (rode: node scripts/fv.mjs run tts)`);
    const mp3Src = path.join(AUDIO_TMP_DIR, `${sb.id}.mp3`);
    if (!fs.existsSync(mp3Src)) fail(`MP3 ausente: ${rel(mp3Src)} (rode: node scripts/fv.mjs run tts)`);
    const pcm = await decodePcm(mp3Src, AUDIO_HZ);
    const audioDurationSec = round3(pcm.length / AUDIO_HZ); // mede de novo: fonte da verdade
    if (Math.abs(audioDurationSec - audio.durationSec) > 0.05) warn(`${sb.id}: duracao do MP3 mudou desde o TTS (${audio.durationSec}s -> ${audioDurationSec}s)`);
    if (!audio.words?.length) fail(`cena ${sb.id} sem timestamps de palavras (rode: node scripts/fv.mjs run tts --force)`);
    audioClones.add(audio.voiceClone ? `clone:${audio.voiceClone}` : `edge:${audio.voice ?? storyboard.voice}`);
    if (audio.wordsSource === "fallback") warn(`${sb.id}: legendas com tempo estimado (edge-tts nao enviou WordBoundary)`);

    const baseSec = audioDurationSec + BREATHING_SEC;
    let durationInFrames = Math.ceil(baseSec * FPS);
    const scene: ManifestScene = {
      id: sb.id,
      type: sb.type,
      title: sb.title,
      ...(sb.criterionId ? { criterionId: sb.criterionId } : {}),
      ...(sb.lookFor?.trim() ? { lookFor: sb.lookFor.trim() } : {}),
      durationInFrames,
      audio: rel(mp3Src),
      audioDurationSec,
      words: audio.words,
      telemetry: [],
    };

    if (sb.type === "demo") {
      const clip = path.join(RAW_DIR, `${sb.id}.mp4`);
      if (!fs.existsSync(clip)) fail(`gravacao ausente para a cena demo ${sb.id}: ${rel(clip)} (rode: node scripts/fv.mjs run record)`);
      const telemetry = readJson<TelemetryEvent[]>(path.join(RAW_DIR, `${sb.id}.telemetry.json`), `telemetria da cena ${sb.id}`);
      const meta = readJson<SceneRecordingMeta>(path.join(RAW_DIR, `${sb.id}.meta.json`), `meta da cena ${sb.id}`);
      if (!meta.frames) fail(`${sb.id}: gravacao de uma versao anterior da skill; grave de novo (node scripts/fv.mjs run record)`);
      const videoSec = meta.frames / FPS;

      // Primeira cena do criterio: a apresentacao (`opening`) e falada sobre o cartao; o app aparece depois.
      const opening = sb.opening?.trim() ?? "";
      const phrases = [...(opening ? [opening] : []), ...splitNarration(sb.narration)];
      const broken = recordingProblems(sb.narration, meta, telemetry);
      if (broken.length) {
        syncErrors.push(...broken.map((p) => `${sb.id}: ${p}`));
        continue;
      }
      const times = (keep: (e: TelemetryEvent) => boolean) => telemetry.filter(keep).map((e) => e.timeSec);
      const cuts = phrases.length > 1 ? phraseCuts(phrases, audio.words, envelope(Float32Array.from(pcm, (v) => v / 32768), AUDIO_HZ)) : [];
      const tl = buildTimeline({
        videoSec, beats: meta.beats, cuts, audioSec: audioDurationSec, opening: !!opening,
        actions: times((e) => STEP_ACTIONS.includes(e.action)),
        proofs: times((e) => PROOF_ACTIONS.includes(e.action)),
      });
      const problems = narrationProblems(splitNarration(sb.narration), tl.silences);
      if (problems.length) syncErrors.push(`${sb.id}: ${problems.join("; ")}`);
      durationInFrames = Math.ceil(tl.durationSec * FPS);

      Object.assign(scene, {
        durationInFrames,
        clip: rel(clip),
        timeMap: tl.timeMap,
        audioSegments: tl.audio,
        words: retimeWords(audio.words, tl.audio, phrases),
        telemetry: adjustTelemetry(telemetry, tl.timeMap),
        urlTimeline: adjustUrlTimeline(meta.urlTimeline, tl.timeMap),
        ...(opening ? { videoStartSec: round3(tl.startSec) } : {}),
      });
      report.push([sb.id, sb.type, audioDurationSec.toFixed(2), videoSec.toFixed(2), String(phrases.length), String(durationInFrames), String(telemetry.length)]);
    } else {
      report.push([sb.id, sb.type, audioDurationSec.toFixed(2), "-", "-", String(durationInFrames), "-"]);
    }

    scene.durationInFrames = Math.max(1, scene.durationInFrames);
    scenes.push(scene);
  }

  if (syncErrors.length) {
    for (const e of syncErrors) console.error(`[sync] ERRO: ${e}`);
    fail(`${syncErrors.length} problema(s) de ritmo/prova acima; corrija e rode de novo (o audio e a gravacao ficam em cache).`);
  }

  // Capitulos didaticos: a cena com cartao ganha "Criterio N de T".
  const totalCriteria = storyboard.acceptanceCriteria.length;
  for (const sc of scenes) {
    if (!sc.videoStartSec || !sc.criterionId) continue;
    const index = storyboard.acceptanceCriteria.findIndex((c) => c.id === sc.criterionId) + 1;
    if (index > 0) sc.chapter = { index, total: totalCriteria };
  }
  // Uma voz so no video inteiro: cenas com vozes diferentes = narracao desatualizada (rode o tts de novo).
  if (audioClones.size > 1) fail(`cenas com vozes diferentes (${[...audioClones].join(", ")}): rode node scripts/fv.mjs run tts --force`);
  const [voiceKind, voiceId] = ([...audioClones][0] ?? `edge:${storyboard.voice}`).split(/:(.*)/);
  const clonedWith = voiceKind === "clone" ? voiceId : undefined;

  const manifest: RenderManifest = {
    fps: 30,
    width: 1920,
    height: 1080,
    viewportWidth: 1280,
    viewportHeight: 720,
    featureTitle: storyboard.featureTitle,
    featureSubtitle: storyboard.featureSubtitle,
    before: storyboard.before,
    after: storyboard.after,
    changesSummary: storyboard.changesSummary,
    acceptanceCriteria: storyboard.acceptanceCriteria,
    scenes,
    appUrl: storyboard.appUrl,
    voice: voiceKind === "edge" ? voiceId : storyboard.voice,
    ...(clonedWith ? { voiceClone: clonedWith } : {}),
    ...(storyboard.brand ? { brand: storyboard.brand } : {}),
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n");
  fs.mkdirSync(path.dirname(SRT_PATH), { recursive: true });
  fs.writeFileSync(SRT_PATH, srt(scenes));

  const totalFrames = scenes.reduce((acc, s) => acc + s.durationInFrames, 0);
  const header = ["cena", "tipo", "audio(s)", "video(s)", "trechos", "frames", "eventos"];
  const widths = header.map((h, i) => Math.max(h.length, ...report.map((r) => r[i].length)));
  const fmt = (row: string[]) => row.map((c, i) => c.padEnd(widths[i])).join("  ");
  console.log(`\n${fmt(header)}\n${widths.map((w) => "-".repeat(w)).join("  ")}`);
  for (const row of report) console.log(fmt(row));
  console.log(
    `\n[sync] OK - ${scenes.length} cenas, ${totalFrames} frames (${(totalFrames / FPS).toFixed(1)}s). ` +
      `Manifesto: ${rel(MANIFEST_PATH)} | Legendas: ${rel(SRT_PATH)}${warnings.length ? ` | ${warnings.length} aviso(s)` : ""}`,
  );
}

main().catch((err) => fail((err as Error).message));
