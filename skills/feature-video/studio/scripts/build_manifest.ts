/**
 * build_manifest.ts - confluencia roteiro + voz + gravacoes -> src/manifest.json (AUDIO-DRIVEN).
 *
 *  1. Le tmp/storyboard.json e tmp/audio/<id>.json.
 *  2. Cenas "demo": converte tmp/raw/<id>.mp4 (captura Full HD) -> public/assets/clips/<id>.mp4 (CFR 30fps),
 *     mede a duracao real com ffprobe e le a telemetria.
 *  3. Copia tmp/audio/<id>.mp3 -> public/assets/audio/<id>.mp3.
 *  4. Amarra cada trecho da fala ("|" na narracao) ao rec.beat() da gravacao (timeline.ts): a tela roda em
 *     velocidade real, a fala nunca adianta a tela e a tela espera parada enquanto a fala termina.
 *  5. Escreve src/manifest.json (+ out/feature-demo.srt com as legendas).
 *
 * Uso: node scripts/fv.mjs run sync [--allow-uncovered] [--reencode]
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { serializeSrt, type Caption } from "@remotion/captions";
import { mediaBinary } from "./media";
import { buildTimeline, envelope, narrationProblems, outputTime, phraseCuts, retimeWords, splitNarration } from "./timeline";
import {
  CHAPTER_SEC,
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
const CONVERT_CACHE_DIR = path.join(TMP_DIR, "clips");
const CLIPS_DIR = path.join(STUDIO_ROOT, "public", "assets", "clips");
const AUDIO_PUBLIC_DIR = path.join(STUDIO_ROOT, "public", "assets", "audio");
const MANIFEST_PATH = path.join(STUDIO_ROOT, "src", "manifest.json");
const SRT_PATH = path.join(STUDIO_ROOT, "out", "feature-demo.srt");

const FPS = 30;
const BREATHING_SEC = 0.45;
const TRANSITION_FRAMES = 0; // corte seco entre cenas: sem sobreposicao/fantasma
/** Mantem um respiro antes do instante em que a pagina ficou pronta. */
const TRIM_LEAD_SEC = 0.15;

const args = new Set(process.argv.slice(2));
const ALLOW_UNCOVERED = args.has("--allow-uncovered");
const FORCE_REENCODE = args.has("--reencode");
const NO_CHAPTERS = args.has("--no-chapters");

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

function run(cmd: string, cmdArgs: string[]): string {
  const res = spawnSync(cmd, cmdArgs, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.error) fail(`nao consegui executar "${cmd}" (${res.error.message}). Rode o setup da skill (o FFmpeg vem com as dependencias npm).`);
  if (res.status !== 0) {
    const tail = (res.stderr || "").trim().split(/\r?\n/).slice(-12).join("\n");
    fail(`"${cmd} ${cmdArgs.join(" ")}" falhou (codigo ${res.status}):\n${tail}`);
  }
  return res.stdout;
}

function ffprobeDuration(file: string): number {
  const out = run(mediaBinary("ffprobe"), ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file]);
  const value = Number.parseFloat(out.trim());
  if (!Number.isFinite(value) || value <= 0) fail(`duracao invalida medida pelo ffprobe em ${rel(file)}: "${out.trim()}"`);
  return value;
}

function ffprobeFrameRates(file: string): { r: string; avg: string } {
  const out = run(mediaBinary("ffprobe"), [
    "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=r_frame_rate,avg_frame_rate",
    "-of", "default=noprint_wrappers=1", file,
  ]);
  const r = /r_frame_rate=(\S+)/.exec(out)?.[1] ?? "?";
  const avg = /avg_frame_rate=(\S+)/.exec(out)?.[1] ?? "?";
  return { r, avg };
}

/** WebM do Playwright (VFR) -> MP4 H.264 CFR 30fps, sem audio. Usa cache se nada mudou. */
function convertToCfr(sceneId: string, webm: string, mp4: string, trimSec: number): void {
  const cacheFile = path.join(CONVERT_CACHE_DIR, `${sceneId}.convert.json`);
  const signature = JSON.stringify({ trimSec, size: fs.statSync(webm).size, mtime: fs.statSync(webm).mtimeMs });
  if (!FORCE_REENCODE && fs.existsSync(mp4) && fs.existsSync(cacheFile) && fs.readFileSync(cacheFile, "utf8") === signature) {
    console.log(`[sync] ${sceneId}: clipe CFR em cache`);
    return;
  }
  // Gravacao nova ja sai H264 CFR 30fps 1920x1080 CRF12: se nao precisa cortar, copia sem reencodar.
  if (trimSec <= 0.001 && path.extname(webm).toLowerCase() === ".mp4") {
    const fr = ffprobeFrameRates(webm);
    if (fr.r === "30/1" && fr.avg === "30/1") {
      fs.copyFileSync(webm, mp4);
      fs.mkdirSync(CONVERT_CACHE_DIR, { recursive: true });
      fs.writeFileSync(cacheFile, signature);
      return;
    }
  }
  const ffArgs = ["-y", "-hide_banner", "-loglevel", "error", "-i", webm];
  if (trimSec > 0) ffArgs.push("-ss", trimSec.toFixed(3));
  ffArgs.push("-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", mp4);
  run(mediaBinary("ffmpeg"), ffArgs);
  fs.mkdirSync(CONVERT_CACHE_DIR, { recursive: true });
  fs.writeFileSync(cacheFile, signature);
}

/** Energia do MP3 (mono 16 kHz) para cortar a fala nas pausas reais da voz. (O FFmpeg do Remotion so tem WAV.) */
function audioEnvelope(file: string): Float32Array {
  const res = spawnSync(mediaBinary("ffmpeg"), ["-v", "error", "-i", file, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav", "-"], { maxBuffer: 512 * 1024 * 1024 });
  const buf = res.stdout as Buffer | null;
  const data = buf ? buf.indexOf("data") : -1;
  if (res.status !== 0 || !buf || data < 0) fail(`nao consegui ler o audio ${rel(file)} para achar as pausas da fala`);
  const pcm = new Float32Array(Math.floor((buf!.length - data - 8) / 2));
  for (let i = 0; i < pcm.length; i++) pcm[i] = buf!.readInt16LE(data + 8 + i * 2) / 32768;
  return envelope(pcm, 16000);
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

function adjustTelemetry(events: TelemetryEvent[], trimSec: number, map: TimePoint[]): TelemetryEvent[] {
  return events
    .map((e) => ({ ...e, timeSec: round3(outputTime(map, Math.max(0, e.timeSec - trimSec))) }))
    .sort((a, b) => a.timeSec - b.timeSec);
}

function adjustUrlTimeline(marks: UrlMark[], trimSec: number, map: TimePoint[]): UrlMark[] {
  const real = marks.filter((m) => m.url && m.url !== "about:blank");
  const adjusted = real.map((m) => ({ url: m.url, timeSec: round3(outputTime(map, Math.max(0, m.timeSec - trimSec))) }));
  if (adjusted.length > 0) adjusted[0] = { ...adjusted[0], timeSec: 0 };
  return adjusted;
}

function cleanStale(dir: string, keep: Set<string>): void {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (!keep.has(name)) fs.rmSync(path.join(dir, name), { force: true });
  }
}

function main(): void {
  const syncErrors: string[] = [];
  const storyboard = readJson<Storyboard>(path.join(TMP_DIR, "storyboard.json"), "storyboard");
  validateStoryboard(storyboard);
  fs.mkdirSync(CLIPS_DIR, { recursive: true });
  fs.mkdirSync(AUDIO_PUBLIC_DIR, { recursive: true });

  const scenes: ManifestScene[] = [];
  const keepClips = new Set<string>();
  const keepAudio = new Set<string>();
  const report: string[][] = [];

  const audioClones = new Set<string>();
  const chapterSeen = new Set<string>();
  for (const sb of storyboard.scenes) {
    const audio = readJson<AudioSceneResult>(path.join(AUDIO_TMP_DIR, `${sb.id}.json`), `audio da cena ${sb.id} (rode: node scripts/fv.mjs run tts)`);
    const mp3Src = path.join(AUDIO_TMP_DIR, `${sb.id}.mp3`);
    if (!fs.existsSync(mp3Src)) fail(`MP3 ausente: ${rel(mp3Src)} (rode: node scripts/fv.mjs run tts)`);
    const audioDurationSec = round3(ffprobeDuration(mp3Src)); // mede de novo: fonte da verdade
    if (Math.abs(audioDurationSec - audio.durationSec) > 0.05) warn(`${sb.id}: duracao do MP3 mudou desde o TTS (${audio.durationSec}s -> ${audioDurationSec}s)`);
    if (!audio.words?.length) fail(`cena ${sb.id} sem timestamps de palavras (rode: node scripts/fv.mjs run tts --force)`);
    audioClones.add(audio.voiceClone ? `clone:${audio.voiceClone}` : `edge:${audio.voice ?? storyboard.voice}`);
    if (audio.wordsSource === "fallback") warn(`${sb.id}: legendas com tempo estimado (edge-tts nao enviou WordBoundary)`);
    fs.copyFileSync(mp3Src, path.join(AUDIO_PUBLIC_DIR, `${sb.id}.mp3`));
    keepAudio.add(`${sb.id}.mp3`);

    const baseSec = audioDurationSec + BREATHING_SEC;
    let durationInFrames = Math.ceil(baseSec * FPS);
    const scene: ManifestScene = {
      id: sb.id,
      type: sb.type,
      title: sb.title,
      ...(sb.criterionId ? { criterionId: sb.criterionId } : {}),
      ...(sb.lookFor?.trim() ? { lookFor: sb.lookFor.trim() } : {}),
      durationInFrames,
      audioPublicPath: `assets/audio/${sb.id}.mp3`,
      audioDurationSec,
      words: audio.words,
      telemetry: [],
    };

    if (sb.type === "demo") {
      const webm = ["mp4", "webm"].map((ext) => path.join(RAW_DIR, `${sb.id}.${ext}`)).find((f) => fs.existsSync(f)) ?? path.join(RAW_DIR, `${sb.id}.mp4`);
      if (!fs.existsSync(webm)) fail(`gravacao ausente para a cena demo ${sb.id}: ${rel(webm)} (rode o script do Playwright)`);
      const telemetry = readJson<TelemetryEvent[]>(path.join(RAW_DIR, `${sb.id}.telemetry.json`), `telemetria da cena ${sb.id}`);
      const metaFile = path.join(RAW_DIR, `${sb.id}.meta.json`);
      const meta: SceneRecordingMeta | null = fs.existsSync(metaFile) ? readJson<SceneRecordingMeta>(metaFile, `meta da cena ${sb.id}`) : null;

      const rawDuration = ffprobeDuration(webm);
      let trimSec = meta?.readyAtSec != null ? Math.max(0, meta.readyAtSec - TRIM_LEAD_SEC) : 0;
      const firstEvent = telemetry.length ? Math.min(...telemetry.map((e) => e.timeSec)) : Infinity;
      trimSec = round3(Math.min(trimSec, Math.max(0, firstEvent - 0.3), Math.max(0, rawDuration - 1)));

      const mp4 = path.join(CLIPS_DIR, `${sb.id}.mp4`);
      convertToCfr(sb.id, webm, mp4, trimSec);
      keepClips.add(`${sb.id}.mp4`);
      const videoDurationSec = round3(ffprobeDuration(mp4));
      const fr = ffprobeFrameRates(mp4);
      if (fr.r !== "30/1" || fr.avg !== "30/1") warn(`${sb.id}: clipe nao ficou CFR 30fps (r=${fr.r}, avg=${fr.avg})`);

      // Primeira cena do criterio: cartao de capitulo antes do video (didatica). O video comeca depois dele.
      const isChapter = !!sb.criterionId && !chapterSeen.has(sb.criterionId) && !NO_CHAPTERS;
      if (sb.criterionId) chapterSeen.add(sb.criterionId);
      const lead = isChapter ? CHAPTER_SEC : 0;
      const phrases = splitNarration(sb.narration);
      const beats = (meta?.beats ?? []).map((t) => Math.max(0, t - trimSec));
      if (beats.length !== phrases.length - 1) {
        fail(
          `${sb.id}: a narracao tem ${phrases.length} trecho(s) (separados por "|") e a gravacao marcou ${beats.length} rec.beat(); ` +
            `precisa de exatamente ${phrases.length - 1}. Cada "|" da fala corresponde a um rec.beat() no ponto da tela que ela descreve.`,
        );
      }
      const clicks = telemetry.filter((e) => e.action === "click").map((e) => Math.max(0, e.timeSec - trimSec));
      const cuts = phrases.length > 1 ? phraseCuts(phrases, audio.words, audioEnvelope(mp3Src)) : [];
      const proofTimes = telemetry.filter((e) => PROOF_ACTIONS.includes(e.action)).map((e) => Math.max(0, e.timeSec - trimSec));
      const tl = buildTimeline({ videoSec: videoDurationSec, beats, cuts, audioSec: audioDurationSec, leadSec: lead, clicks, proofs: proofTimes });
      const problems = narrationProblems(phrases, tl.silences);
      if (problems.length) syncErrors.push(`${sb.id}: ${problems.join("; ")}`);
      durationInFrames = Math.ceil(tl.durationSec * FPS);

      const adjusted = adjustTelemetry(telemetry, trimSec, tl.timeMap);
      const proofs = adjusted.filter((e) => PROOF_ACTIONS.includes(e.action));
      if (proofs.length === 0) syncErrors.push(`${sb.id}: nenhum evento de prova (error_shown/success_shown/field_appeared...): o criterio nao fica evidente`);
      for (const p of proofs) if (!p.box && p.action !== "field_disappeared") syncErrors.push(`${sb.id}: evento de prova "${p.label}" sem boundingBox (elemento nao localizado na tela)`);

      Object.assign(scene, {
        durationInFrames,
        videoPublicPath: `assets/clips/${sb.id}.mp4`,
        videoDurationSec,
        timeMap: tl.timeMap,
        audioSegments: tl.audio,
        words: retimeWords(audio.words, tl.audio),
        telemetry: adjusted,
        urlTimeline: adjustUrlTimeline(meta?.urlTimeline ?? [], trimSec, tl.timeMap),
        ...(lead ? { videoStartSec: lead } : {}),
      });
      report.push([sb.id, sb.type, audioDurationSec.toFixed(2), videoDurationSec.toFixed(2), String(phrases.length), String(durationInFrames), String(adjusted.length)]);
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
    transitionFrames: TRANSITION_FRAMES,
    featureTitle: storyboard.featureTitle,
    featureSubtitle: storyboard.featureSubtitle,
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
  cleanStale(CLIPS_DIR, keepClips);
  cleanStale(AUDIO_PUBLIC_DIR, keepAudio);

  // Legendas .srt no mesmo tempo global do video (inicio de cada cena descontando as transicoes).
  const lines: Caption[][] = [];
  let startFrame = 0;
  for (const s of scenes) {
    const offsetMs = (startFrame / FPS) * 1000;
    for (const chunk of chunkWords(s.words)) {
      lines.push(
        chunk.words.map((w, i) => ({
          text: i === 0 ? w.word : ` ${w.word}`,
          startMs: Math.round(offsetMs + w.startMs),
          endMs: Math.round(offsetMs + w.endMs),
          timestampMs: Math.round(offsetMs + (w.startMs + w.endMs) / 2),
          confidence: null,
        })),
      );
    }
    startFrame += s.durationInFrames - TRANSITION_FRAMES;
  }
  fs.mkdirSync(path.dirname(SRT_PATH), { recursive: true });
  fs.writeFileSync(SRT_PATH, serializeSrt({ lines }) + "\n");

  const totalFrames = scenes.reduce((acc, s) => acc + s.durationInFrames, 0) - (scenes.length - 1) * TRANSITION_FRAMES;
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

main();
