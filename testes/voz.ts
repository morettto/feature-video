/**
 * voz.ts - a página de voz, do jeito que a pessoa usa: ouvir, escolher, gravar com o microfone, salvar, remover e concluir.
 * O microfone é uma gravação da voz do Antonio. Nada toca na configuração de voz real do computador (FV_HOME é outro).
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const { FV_CLI, FV_PROJECT, FV_HOME, FV_FFMPEG } = process.env as Record<string, string>;
const OUT = path.resolve("tmp", "telas");
fs.mkdirSync(OUT, { recursive: true });
const config = () => JSON.parse(fs.readFileSync(path.join(FV_HOME, "config.json"), "utf8"));
const recordings = () => (fs.existsSync(path.join(FV_HOME, "recordings")) ? fs.readdirSync(path.join(FV_HOME, "recordings")) : []);

async function main() {
  const PORT = 4490;
  const cli = spawn(process.execPath, [FV_CLI, "voice", "--no-open", "--port", String(PORT), "--project", FV_PROJECT], { env: { ...process.env, FV_HOME }, windowsHide: true });
  let log = "";
  for (const s of [cli.stdout, cli.stderr]) s.on("data", (d) => (log += d));
  const closed = new Promise<number | null>((done) => cli.on("close", done));
  for (let i = 0; i < 100 && !log.includes("VOICE_URL"); i++) await new Promise((r) => setTimeout(r, 100));

  const mic = path.resolve("tmp", "microfone.wav");
  const read = fs.readFileSync(path.join(path.dirname(FV_CLI), "..", "studio", "scripts", "voice_studio.html"), "utf8").split('id="script">')[1].split("</p>")[0].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  execFileSync(process.env.FV_PYTHON!, ["-m", "edge_tts", "--voice", "pt-BR-AntonioNeural", "--text", read, "--write-media", `${mic}.mp3`]);
  execFileSync(FV_FFMPEG, ["-v", "error", "-y", "-i", `${mic}.mp3`, "-ar", "48000", "-ac", "1", mic]);

  const browser = await chromium.launch({ channel: "chromium", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${mic}`, "--autoplay-policy=no-user-gesture-required"] });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["microphone"] })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => d.accept());
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText("Antonio").first().waitFor();
    assert.ok(await page.evaluate(() => [...document.fonts].some((f) => f.family.includes("Hanken Grotesk Variable") && f.status === "loaded" && getComputedStyle(document.body).fontFamily.includes(f.family))), "fonte da página");
    await page.screenshot({ path: path.join(OUT, "1-inicio.png"), fullPage: true });
    assert.ok(!log.includes("preparando"), "abrir a página não pode baixar o motor da voz clonada");

    // ouvir
    const francisca = page.locator(".voz", { hasText: "Francisca" });
    await francisca.getByRole("button", { name: "Ouvir a voz Francisca" }).click();
    await francisca.getByText("Parar").waitFor({ timeout: 30_000 });
    await francisca.getByRole("button").click();
    await francisca.getByText("Ouvir", { exact: true }).waitFor();

    // escolher, inclusive pelo teclado
    await francisca.getByRole("radio").check();
    await page.locator("#now", { hasText: "Francisca" }).waitFor();
    assert.equal(config().voice, "pt-BR-FranciscaNeural");
    await page.keyboard.press("ArrowUp");
    await page.locator("#now", { hasText: "Antonio" }).waitFor();
    assert.equal(config().voice, "pt-BR-AntonioNeural");

    // gravar pouco: a página recusa
    await page.locator("#rec").click();
    await page.getByText("Gravando.").waitFor();
    await page.waitForTimeout(2500);
    await page.locator("#rec").click();
    await page.getByText(/Ficou curto: [23] segundos/).waitFor();

    // gravar direito
    await page.locator("#rec").click();
    await page.waitForTimeout(12_000);
    await page.screenshot({ path: path.join(OUT, "2-gravando.png"), fullPage: true });
    await page.waitForTimeout(10_000);
    await page.locator("#rec").click();
    await page.getByText("Agora dê um nome para a voz.").waitFor();
    await page.getByLabel("Nome da voz").fill("Voz de Teste");
    assert.equal(await page.getByLabel("Nome da voz").inputValue(), "voz-de-teste");
    assert.ok(await page.locator("#save").isDisabled(), "sem a autorização não salva");
    await page.getByRole("checkbox").check();
    await page.screenshot({ path: path.join(OUT, "3-gravado.png"), fullPage: true });
    await page.locator("#save").click();
    await page.getByText('A voz "voz-de-teste" está pronta').waitFor({ timeout: 300_000 });
    await page.getByRole("button", { name: "Continuar nesta página" }).click();
    await page.locator("#now", { hasText: "voz-de-teste" }).waitFor();
    assert.equal(config().voiceClone, "voz-de-teste");
    assert.equal(recordings().length, 1);
    await page.screenshot({ path: path.join(OUT, "4-salvo.png"), fullPage: true });

    // ouvir a voz clonada: o motor fala, confere e termina sem erro
    const mine = page.locator(".voz", { hasText: "voz-de-teste" });
    await mine.getByRole("button", { name: "Ouvir a voz voz-de-teste" }).click();
    const failure = mine.locator(".falha").filter({ visible: true });
    await mine.getByText("Parar").or(failure).first().waitFor({ timeout: 180_000 });
    assert.equal((await failure.allInnerTexts()).join(), "", "a amostra da voz clonada falhou");
    await mine.getByRole("button", { name: "Parar a voz voz-de-teste" }).click();

    // celular ou janela estreita
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(OUT, "5-estreita.png") });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, "a página não rola para o lado");
    await page.setViewportSize({ width: 1440, height: 900 });

    // remover apaga a voz e a gravação
    await page.getByRole("button", { name: "Remover" }).click();
    await page.getByText("Nenhuma ainda.").waitFor();
    assert.equal(recordings().length, 0);
    assert.equal(fs.existsSync(path.join(FV_HOME, "voices", "voz-de-teste")), false);

    await page.getByRole("button", { name: "Concluir" }).click();
    await page.getByText("Voz escolhida").waitFor();
    await page.screenshot({ path: path.join(OUT, "6-fim.png") });
    assert.equal(await closed, 0, "o comando termina junto com a página");
    assert.deepEqual(errors, []);
    console.log(`voz: ok (telas em ${OUT})`);
  } catch (e) {
    console.error(log);
    throw e;
  } finally {
    await browser.close();
    cli.kill();
  }
}
main().catch((e) => (console.error(e), process.exit(1)));
