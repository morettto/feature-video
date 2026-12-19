/**
 * smoke_test.ts - teste de fumaca de ponta a ponta do estudio /feature-video.
 *
 *   edge-tts (voz real) -> Playwright (erro + campo condicional) -> sync (CFR 30fps)
 *   -> typecheck -> render MP4 (> 50KB) -> limpeza.
 *
 *   node scripts/fv.mjs run smoke                 # estrito: exige a voz real do edge-tts
 *   node scripts/fv.mjs run smoke --keep          # mantem os arquivos gerados para inspecao
 *   node scripts/fv.mjs run smoke --reuse-audio   # reaproveita tmp/audio existente (NAO valida o edge-tts)
 *   node scripts/fv.mjs run smoke --force         # roda mesmo com um storyboard real em tmp/
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { mediaBinary } from "./media";
import { fileUrl, SceneRecorder, STUDIO_ROOT } from "./playwright_helpers";
import { EMPTY_MANIFEST, type AudioSceneResult, type RenderManifest, type Storyboard, type TelemetryEvent } from "../src/types";

function ensureDirs(): void {
  for (const d of ["public/assets/clips", "public/assets/audio", "tmp/raw", "tmp/clips", "tmp/audio", "out"]) {
    fs.mkdirSync(path.join(STUDIO_ROOT, d), { recursive: true });
  }
}

function resetManifest(): void {
  fs.writeFileSync(path.join(STUDIO_ROOT, "src", "manifest.json"), `${JSON.stringify(EMPTY_MANIFEST, null, 2)}\n`);
}

const argv = new Set(process.argv.slice(2));
const KEEP = argv.has("--keep");
const REUSE_AUDIO = argv.has("--reuse-audio");
const FORCE = argv.has("--force");

const P = (...parts: string[]) => path.join(STUDIO_ROOT, ...parts);
const results: { name: string; ok: boolean; detail: string }[] = [];
let edgeTtsValidated = false;

function record(name: string, ok: boolean, detail: string): boolean {
  results.push({ name, ok, detail });
  console.log(`\n[smoke] ${ok ? "PASSOU" : "FALHOU"} - ${name}: ${detail}`);
  return ok;
}

function npmRun(script: string, extra: string[] = []): boolean {
  const cmd = `npm run ${script}${extra.length ? ` -- ${extra.join(" ")}` : ""}`;
  console.log(`\n[smoke] $ ${cmd}`);
  const r = spawnSync(cmd, { cwd: STUDIO_ROOT, shell: true, stdio: "inherit", env: process.env });
  return r.status === 0;
}

function ffprobe(args: string[]): string {
  const r = spawnSync(mediaBinary("ffprobe"), ["-v", "error", ...args], { encoding: "utf8", windowsHide: true });
  return (r.stdout ?? "").trim();
}

const SMOKE_HTML = String.raw`<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Checkout - Loja Exemplo</title>
<style>
  :root { font-family: Inter, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; }
  body { margin: 0; background: #f1f5f9; }
  header { background: #fff; border-bottom: 1px solid #e2e8f0; padding: 16px 40px; display: flex; align-items: center; gap: 12px; font-weight: 700; font-size: 17px; }
  .logo { width: 28px; height: 28px; border-radius: 8px; background: linear-gradient(135deg, #6366f1, #10b981); }
  main { max-width: 560px; margin: 30px auto; background: #fff; border-radius: 16px; box-shadow: 0 10px 30px rgba(15,23,42,.08); padding: 26px 32px 30px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  p.sub { margin: 0 0 20px; color: #64748b; font-size: 14px; }
  label { display: block; font-size: 14px; font-weight: 600; margin-bottom: 6px; }
  input[type=text] { width: 100%; box-sizing: border-box; padding: 12px 14px; border: 1.5px solid #cbd5e1; border-radius: 10px; font-size: 16px; outline: none; }
  input[type=text]:focus { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,.15); }
  input.invalid { border-color: #ef4444 !important; background: #fef2f2; }
  .error { display: none; margin-top: 8px; color: #b91c1c; font-size: 14px; font-weight: 600; }
  .error.show { display: block; }
  .check { display: inline-flex; align-items: center; gap: 10px; margin: 20px 0 0; font-weight: 500; cursor: pointer; }
  .check input { width: 18px; height: 18px; margin: 0; }
  #address-field { display: none; margin-top: 16px; }
  #address-field.show { display: block; animation: fvin .25s ease-out; }
  @keyframes fvin { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
  button { margin-top: 24px; width: 100%; padding: 14px; border: 0; border-radius: 10px; background: #4f46e5; color: #fff; font-size: 16px; font-weight: 700; cursor: pointer; }
</style>
</head>
<body>
  <header><div class="logo"></div> Loja Exemplo &middot; Checkout</header>
  <main>
    <h1>Dados para entrega</h1>
    <p class="sub">Preencha os dados para concluir o pedido.</p>
    <form id="checkout" novalidate>
      <label for="cpf">CPF</label>
      <input id="cpf" type="text" placeholder="000.000.000-00" autocomplete="off">
      <div id="cpf-error" class="error" role="alert">Informe um CPF válido para continuar.</div>
      <label class="check"><input id="other-address" type="checkbox"> Entregar em outro endereço</label>
      <div id="address-field">
        <label for="address">Endereço de entrega</label>
        <input id="address" type="text" placeholder="Rua, número e bairro">
      </div>
      <button id="submit" type="submit">Finalizar pedido</button>
    </form>
  </main>
  <script>
    var form = document.getElementById("checkout");
    var cpf = document.getElementById("cpf");
    var err = document.getElementById("cpf-error");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var ok = /^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/.test(cpf.value.trim());
      err.classList.toggle("show", !ok);
      cpf.classList.toggle("invalid", !ok);
    });
    document.getElementById("other-address").addEventListener("change", function (e) {
      document.getElementById("address-field").classList.toggle("show", e.target.checked);
    });
  </script>
</body>
</html>
`;

function smokeStoryboard(): Storyboard {
  return {
    featureTitle: "Checkout com validação de CPF",
    featureSubtitle: "Teste de fumaça do estúdio /feature-video",
    appUrl: fileUrl("tmp/smoke.html"),
    voice: "pt-BR-AntonioNeural",
    changesSummary: ["CPF obrigatório ao finalizar o pedido", "Campo condicional de endereço alternativo"],
    acceptanceCriteria: [{ id: "ca-01", label: "Bloqueia o pedido sem CPF e revela o endereço alternativo" }],
    scenes: [
      {
        id: "intro",
        type: "intro",
        title: "Abertura",
        narration: "Neste vídeo, vamos comprovar a nova etapa de checkout: a validação do CPF e o endereço alternativo.",
      },
      {
        id: "ca-01",
        type: "demo",
        title: "Validação de CPF e campo condicional",
        criterionId: "ca-01",
        narration:
          "Ao finalizar sem CPF, | o pedido é bloqueado e o alerta aparece em vermelho. | Marcando outra entrega, o campo de endereço surge na hora.",
        uiStepsDescription: "Clicar em Finalizar sem CPF -> erro; marcar 'Entregar em outro endereço' -> campo aparece; digitar o endereço.",
      },
    ],
  };
}

async function recordSmoke(): Promise<TelemetryEvent[]> {
  const rec = new SceneRecorder();
  try {
    const result = await rec.recordScene("ca-01", async ({ page }) => {
      await rec.goto(fileUrl("tmp/smoke.html"));
      await rec.pause(400);
      await rec.humanClick(page.locator("#submit"), "Finalizar sem CPF");
      const erro = page.locator("#cpf-error");
      await rec.assertVisible(erro, { hasText: "CPF" });
      await rec.beat();
      await rec.markEvent(erro, "error_shown", "Validação de CPF");
      await rec.beat();
      await rec.humanClick(page.locator("label.check"), "Entregar em outro endereço");
      const campo = page.locator("#address-field");
      await rec.assertVisible(campo);
      await rec.markEvent(campo, "field_appeared", "Campo condicional exibido");
      await rec.humanType(page.locator("#address"), "Rua das Flores, 123", "Endereço alternativo");
      await rec.assertValue(page.locator("#address"), "Rua das Flores, 123");
      await rec.pause(500);
    });
    if (!result) throw new Error("a cena ca-01 foi pulada: remova FV_ONLY do ambiente para o teste de fumaca");
    return result.events;
  } finally {
    await rec.close();
  }
}

function cleanup(): void {
  const files = ["tmp/smoke.html", "tmp/storyboard.json", "out/feature-demo.mp4", "out/feature-demo.srt"];
  for (const f of files) fs.rmSync(P(f), { force: true });
  for (const dir of ["tmp/raw", "tmp/audio", "tmp/clips", "public/assets/clips", "public/assets/audio"]) {
    const abs = P(dir);
    if (fs.existsSync(abs)) for (const name of fs.readdirSync(abs)) fs.rmSync(path.join(abs, name), { recursive: true, force: true });
  }
  resetManifest();
  ensureDirs();
}

async function main(): Promise<number> {
  ensureDirs();
  const storyboardPath = P("tmp", "storyboard.json");
  if (fs.existsSync(storyboardPath) && !FORCE) {
    const current = JSON.parse(fs.readFileSync(storyboardPath, "utf8")) as Storyboard;
    if (!current.featureSubtitle?.includes("fumaça")) {
      console.error("[smoke] Existe um storyboard real em tmp/ (trabalho em andamento). Rode `node scripts/fv.mjs run clean --all` ou use --force.");
      return 1;
    }
  }

  // 1. Pagina local + storyboard de 2 cenas
  fs.writeFileSync(P("tmp", "smoke.html"), SMOKE_HTML, "utf8");
  const storyboard = smokeStoryboard();
  fs.writeFileSync(storyboardPath, JSON.stringify(storyboard, null, 2), "utf8");
  record("storyboard", true, "tmp/smoke.html + tmp/storyboard.json (intro + 1 demo)");

  // 2. Voz gratuita (edge-tts)
  const audioReady = () =>
    storyboard.scenes.every((s) => fs.existsSync(P("tmp", "audio", `${s.id}.mp3`)) && fs.existsSync(P("tmp", "audio", `${s.id}.json`)));
  if (REUSE_AUDIO && audioReady()) {
    console.log("\n[smoke] --reuse-audio: usando tmp/audio existente (edge-tts NAO sera exercitado)");
  } else if (!npmRun("tts", ["--force"])) {
    record("tts (edge-tts)", false, "npm run tts falhou (veja a dica acima: rede/proxy/edge-tts)");
    return finish();
  }
  let ttsOk = true;
  const details: string[] = [];
  for (const s of storyboard.scenes) {
    const mp3 = P("tmp", "audio", `${s.id}.mp3`);
    const json = P("tmp", "audio", `${s.id}.json`);
    if (!fs.existsSync(mp3) || fs.statSync(mp3).size < 1024 || !fs.existsSync(json)) {
      ttsOk = false;
      details.push(`${s.id}: arquivos ausentes`);
      continue;
    }
    const audio = JSON.parse(fs.readFileSync(json, "utf8")) as AudioSceneResult;
    if (!audio.words?.length) ttsOk = false;
    details.push(`${s.id}: ${audio.durationSec.toFixed(2)}s, ${audio.words?.length ?? 0} palavras (${audio.wordsSource ?? "?"})`);
    if (audio.wordsSource !== "edge-tts") ttsOk = ttsOk && REUSE_AUDIO;
  }
  edgeTtsValidated =
    ttsOk &&
    !REUSE_AUDIO &&
    storyboard.scenes.every((s) => (JSON.parse(fs.readFileSync(P("tmp", "audio", `${s.id}.json`), "utf8")) as AudioSceneResult).wordsSource === "edge-tts");
  if (!record("tts (edge-tts)", ttsOk, details.join(" | "))) return finish();

  // 3. Gravacao real com Playwright
  try {
    const events = await recordSmoke();
    const has = (a: string) => events.some((e) => e.action === a && e.box);
    const ok = has("error_shown") && has("field_appeared") && fs.statSync(P("tmp", "raw", "ca-01.mp4")).size > 10_000;
    if (!record("gravacao Playwright", ok, `${events.length} eventos (${events.map((e) => e.action).join(", ")})`)) return finish();
  } catch (err) {
    record("gravacao Playwright", false, (err as Error).message.split("\n")[0]);
    return finish();
  }

  // 4. Sync: WebM -> MP4 CFR 30fps + manifest
  if (!npmRun("sync")) {
    record("sync (manifest + CFR)", false, "npm run sync falhou");
    return finish();
  }
  const manifest = JSON.parse(fs.readFileSync(P("src", "manifest.json"), "utf8")) as RenderManifest;
  const clip = P("public", "assets", "clips", "ca-01.mp4");
  const rate = fs.existsSync(clip) ? ffprobe(["-select_streams", "v:0", "-show_entries", "stream=r_frame_rate,avg_frame_rate", "-of", "csv=p=0", clip]) : "";
  const syncOk = manifest.scenes.length === 2 && fs.existsSync(clip) && rate.split(",").filter(Boolean).every((r) => r.trim() === "30/1");
  const totalFrames = manifest.scenes.reduce((a, s) => a + s.durationInFrames, 0) - (manifest.scenes.length - 1) * manifest.transitionFrames;
  if (!record("sync (manifest + CFR)", syncOk, `${manifest.scenes.length} cenas, clipe ${rate || "ausente"} fps, ${totalFrames} frames`)) return finish();

  // 5. Typecheck
  if (!record("typecheck", npmRun("typecheck"), "tsc --noEmit")) return finish();

  // 6. Render final
  const out = P("out", "feature-demo.mp4");
  fs.rmSync(out, { force: true });
  const rendered = npmRun("render:remotion");
  const size = fs.existsSync(out) ? fs.statSync(out).size : 0;
  const duration = size ? Number.parseFloat(ffprobe(["-show_entries", "format=duration", "-of", "csv=p=0", out])) : 0;
  const streams = size
    ? ffprobe(["-show_entries", "stream=codec_type", "-of", "csv=p=0", out])
        .split(/\s+/)
        .map((s) => s.replace(/,/g, ""))
        .filter(Boolean)
        .join("+")
    : "";
  const expected = totalFrames / 30;
  const renderOk = rendered && size > 50 * 1024 && Math.abs(duration - expected) < 0.25 && streams.includes("audio");
  record("render MP4", renderOk, `${(size / 1024).toFixed(0)} KB, ${duration.toFixed(2)}s (esperado ${expected.toFixed(2)}s), streams ${streams}`);
  return finish();
}

function finish(): number {
  const allOk = results.length > 0 && results.every((r) => r.ok) && results.some((r) => r.name === "render MP4");
  if (!KEEP) {
    cleanup();
    console.log("\n[smoke] Arquivos temporarios removidos (use --keep para inspecionar).");
  } else {
    console.log("\n[smoke] --keep: arquivos mantidos em tmp/, public/assets/, src/manifest.json e out/.");
  }
  console.log("\n================ RESULTADO DO TESTE DE FUMACA ================");
  for (const r of results) console.log(`  [${r.ok ? "ok" : "!!"}] ${r.name}`);
  console.log(`  edge-tts real: ${edgeTtsValidated ? "VALIDADO" : "NAO VALIDADO nesta execucao"}`);
  console.log(allOk ? "  => CADEIA COMPLETA OK" : "  => FALHOU - corrija a etapa marcada com !! e rode de novo");
  console.log("==============================================================");
  if (!allOk) return 1;
  return edgeTtsValidated || REUSE_AUDIO ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
