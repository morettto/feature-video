/**
 * rodar.mjs - testes da skill. Uso: node testes/rodar.mjs [unidade] [portoes] [video] [auditar] [voz] [leve] [numeros]
 *
 *   unidade   contas do vídeo, tipos, serviço de voz que cai e 66 mil valores, datas e horas sorteados, lidos por extenso
 *             e convertidos de volta, sem navegador (segundos)
 *   portoes   35 roteiros com defeito, que a skill precisa recusar com a mensagem certa; tudo que o vídeo desenha, com os
 *             maiores textos aceitos; abas, arquivos, PDF, campos com calendário e critérios que atrapalham um ao outro
 *             (~2 min)
 *   video     gera os vídeos dos dois aplicativos de teste, do começo ao fim (~3 min)
 *   auditar   abre os MP4 gerados por `video`, transcreve e mede: fala, pausas, volume, tela preta e troca de tela
 *   voz       a página de voz: ouvir, escolher, gravar pelo microfone, salvar, ouvir a clonada, remover e concluir (~2 min)
 *   leve      o motor de voz do notebook comum: instala numa pasta à parte (~2 GB na primeira vez), clona e fala 12 frases
 *             difíceis, que a conferência da skill precisa aprovar sem insistir
 *   numeros   as vozes prontas falam frases com números e o Whisper confere cada valor
 *
 * Sem argumentos: unidade e portoes. `auditar`, `voz` e `numeros` usam o motor da voz clonada (fv.mjs voice setup).
 * unidade e portoes rodam numa cópia do estúdio com o código do repositório. As dependências vêm do estúdio já instalado
 * em app-clinica (na primeira vez: node skills/feature-video/scripts/fv.mjs setup --project testes/app-clinica).
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, "..", "skills", "feature-video");
const READY = path.join(HERE, "app-clinica", ".feature-video-studio");
const CLI = path.join(SKILL, "scripts", "fv.mjs");
const APPS = [["app-clinica", 4410], ["app-casos", 4420]];
const WIN = process.platform === "win32";
const python = path.join(READY, ".venv", WIN ? "Scripts/python.exe" : "bin/python");
const picked = process.argv.slice(2);

/** Python com o Whisper: o mesmo que a skill instala para conferir a voz clonada. */
const EARS_HOME = path.join(os.homedir(), ".feature-video");
const EARS_ENV = { PYTHONUTF8: "1", FV_VOICE_ENGINE: "omni", FV_HOME: EARS_HOME };
function ears() {
  const py = path.join(EARS_HOME, "voice-v3", WIN ? "Scripts/python.exe" : "bin/python");
  if (fs.existsSync(py)) return py;
  console.error("Falta o Whisper: node skills/feature-video/scripts/fv.mjs voice setup");
  process.exit(2);
}

if (!fs.existsSync(python)) {
  console.error("Falta preparar o estúdio de teste: node skills/feature-video/scripts/fv.mjs setup --project testes/app-clinica");
  process.exit(2);
}

function studio(name) {
  const dir = path.join(os.tmpdir(), "fv-testes", name);
  for (const d of ["scripts", "src", "assets", "tmp"]) fs.rmSync(path.join(dir, d), { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "tmp", "raw"), { recursive: true });
  for (const d of ["scripts", "src", "assets", "tsconfig.json", "package.json"]) fs.cpSync(path.join(SKILL, "studio", d), path.join(dir, d), { recursive: true });
  for (const d of ["node_modules", ".venv"]) if (!fs.existsSync(path.join(dir, d))) fs.symlinkSync(path.join(READY, d), path.join(dir, d), "junction");
  fs.writeFileSync(path.join(dir, "tmp", "roteiro.ts"), "export default {};\n");
  return dir;
}

const run = (cmd, args, opts = {}) =>
  new Promise((done) => {
    const child = spawn(cmd, args, { stdio: "inherit", windowsHide: true, ...opts, env: { ...process.env, ...opts.env } });
    child.on("error", (e) => (console.error(e.message), done(1)));
    child.on("close", (code) => done(code ?? 1));
  });

const bin = fs.readdirSync(path.join(READY, ".venv", WIN ? "Lib/site-packages" : `lib/${WIN ? "" : fs.readdirSync(path.join(READY, ".venv", "lib"))[0]}/site-packages`, "imageio_ffmpeg", "binaries")).find((n) => n.startsWith("ffmpeg-"));
const FV_FFMPEG = path.join(READY, ".venv", WIN ? "Lib/site-packages" : `lib/${WIN ? "" : fs.readdirSync(path.join(READY, ".venv", "lib"))[0]}/site-packages`, "imageio_ffmpeg", "binaries", bin);

function tsx(name, env = {}) {
  const dir = studio(name);
  fs.copyFileSync(path.join(HERE, `${name}.ts`), path.join(dir, "tmp", `${name}.ts`));
  return run(process.execPath, [path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), `tmp/${name}.ts`], { cwd: dir, env: { FV_FFMPEG, ...env } });
}

async function withApp(name, port, fn) {
  const up = () => fetch(`http://localhost:${port}/`).then(() => true, () => false);
  if (await up()) {
    console.error(`A porta ${port} está ocupada. Pare o programa que a usa: um ${name} iniciado antes da última mudança daria um resultado falso.`);
    return 1;
  }
  const app = spawn(process.execPath, [path.join(HERE, name, "server.mjs")], { stdio: "ignore", env: { ...process.env, PORT: String(port) } });
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 100));
  try {
    return await fn();
  } finally {
    app.kill();
  }
}

/** Projeto sem git: uma gravação só é reaproveitada se nenhum arquivo do app mudou. */
function withoutGit() {
  const [source] = /function filesState[\s\S]*?\n}\r?\n/.exec(fs.readFileSync(CLI, "utf8"));
  const state = new Function("fs", "path", "crypto", `${source}; return filesState;`)(fs, path, crypto);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fv-sem-git-"));
  const put = (rel, text) => (fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }), fs.writeFileSync(path.join(dir, rel), text));
  put("src/app.js", "1");
  const before = state(dir);
  for (const rel of ["node_modules/x/i.js", "logs/app.txt", "app.log", "dados.sqlite", ".vite/cache"]) put(rel, "1");
  const same = state(dir) === before;
  put("src/app.js", "12");
  const changed = state(dir) !== before;
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${same && changed ? "ok    " : "FALHOU"}  projeto sem git: ${same ? "" : "não "}ignora o que o app grava sozinho e ${changed ? "" : "não "}vê a mudança no código`);
  return same && changed ? 0 : 1;
}

/** A página de voz só atende a ela mesma: outro site aberto no navegador, ou um domínio apontado para este computador, não lê nem muda a voz. */
async function voicePageIsPrivate() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fv-voz-"));
  const cli = spawn(process.execPath, [CLI, "voice", "--no-open", "--project", path.join(HERE, "app-clinica")], { env: { ...process.env, FV_HOME: home }, windowsHide: true });
  const port = await new Promise((done) => {
    let log = "";
    cli.stdout.on("data", (d) => /VOICE_URL: \S+:(\d+)/.test((log += d)) && done(/VOICE_URL: \S+:(\d+)/.exec(log)[1]));
    cli.on("close", () => done(0));
  });
  const ask = (method, to, headers) =>
    new Promise((done) => http.request({ host: "127.0.0.1", port, path: to, method, headers }, (r) => (r.resume(), done(r.statusCode))).on("error", () => done(0)).end());
  const host = `localhost:${port}`;
  const got = [await ask("GET", "/state", { host }), await ask("GET", "/state", { host: `outro.example:${port}` }), await ask("POST", "/remove", { host, origin: "https://outro.example" })];
  const code = await new Promise((done) => (cli.on("close", done), ask("POST", "/done", { host, origin: `http://${host}` })));
  fs.rmSync(home, { recursive: true, force: true });
  const ok = String([...got, code]) === "200,403,403,0";
  console.log(`${ok ? "ok    " : "FALHOU"}  página de voz: atende a própria página e recusa as outras (${[...got, code].join(", ")})`);
  return ok ? 0 : 1;
}

const tests = {
  unidade: async () => {
    const dir = studio("tipos");
    const codes = await Promise.all([
      withoutGit(),
      voicePageIsPrivate(),
      tsx("unidade"),
      run(python, [path.join(SKILL, "studio", "scripts", "speech_text.py")], { env: { PYTHONUTF8: "1" } }),
      run(python, [path.join(HERE, "valores.py")], { env: { PYTHONUTF8: "1" } }),
      run(python, [path.join(HERE, "voz-instavel.py")], { env: { PYTHONUTF8: "1" } }),
      run(process.execPath, [path.join(dir, "node_modules", "typescript", "bin", "tsc"), "--noEmit"], { cwd: dir }),
    ]);
    return codes.find(Boolean) ?? 0;
  },
  portoes: () => withApp("app-clinica", 4410, () => tsx("portoes", { FV_TIMEOUT_MS: process.env.FV_TIMEOUT_MS ?? "4000" })),
  voz: () => {
    ears();
    const home = path.join(os.tmpdir(), "fv-testes", "casa-voz"); // o motor é o do computador; a escolha e as vozes, não
    for (const d of ["voices", "recordings", "config.json"]) fs.rmSync(path.join(home, d), { recursive: true, force: true });
    fs.mkdirSync(home, { recursive: true });
    for (const d of ["voice-v3", "models"]) if (!fs.existsSync(path.join(home, d))) fs.symlinkSync(path.join(EARS_HOME, d), path.join(home, d), "junction");
    fs.copyFileSync(path.join(EARS_HOME, "voice-ready.json"), path.join(home, "voice-ready.json"));
    return tsx("voz", { FV_HOME: home, FV_CLI: CLI, FV_PROJECT: path.join(HERE, "app-clinica"), FV_PYTHON: python });
  },
  leve: async () => {
    const env = { FV_HOME: path.join(os.tmpdir(), "fv-testes", "casa do João"), FV_VOICE_ENGINE: "pocket", FV_VOICE_DEVICE: "cpu" };
    const voice = (...args) => run(process.execPath, [CLI, "voice", ...args, "--project", path.join(HERE, "app-clinica")], { env });
    const sample = path.join(env.FV_HOME, "amostra.mp3");
    fs.mkdirSync(env.FV_HOME, { recursive: true });
    const text = "Bom dia. Eu abro o sistema, entro no menu de cadastros e procuro a tabela que acabou de ser criada. A lista mostra o nome da empresa, a data de início e o valor combinado. Depois eu volto para a tela inicial, confiro o resumo do dia e aviso a equipe que está tudo certo. Se aparecer alguma dúvida, a gente conversa na reunião da tarde, com calma.";
    return (
      (await run(python, ["-m", "edge_tts", "--voice", "pt-BR-AntonioNeural", "--text", text, "--write-media", sample])) ||
      (await voice("setup")) ||
      (await voice("clone", sample, "--name", "leve", "--consent")) ||
      run(path.join(env.FV_HOME, "voice-v3", WIN ? "Scripts/python.exe" : "bin/python"), [path.join(HERE, "leve.py"), "leve"], { env: { PYTHONUTF8: "1", ...env } })
    );
  },
  numeros: async () => {
    const dir = path.join(os.tmpdir(), "fv-testes", "numeros");
    const file = path.join(HERE, "numeros.py");
    return (await run(python, [file, "falar", dir], { env: { PYTHONUTF8: "1" } })) || run(ears(), [file, "ouvir", dir], { env: EARS_ENV });
  },
  video: async () => {
    let bad = 0;
    for (const [name, port] of APPS) {
      const project = path.join(HERE, name);
      const tmp = path.join(project, ".feature-video-studio", "tmp");
      fs.mkdirSync(tmp, { recursive: true });
      fs.copyFileSync(path.join(project, "roteiro.ts"), path.join(tmp, "roteiro.ts"));
      bad ||= await withApp(name, port, async () => {
        await fetch(`http://localhost:${port}/api/reset`);
        return run(process.execPath, [CLI, "run", "all", "--project", project]);
      });
    }
    return bad;
  },
  auditar: async () => {
    let bad = 0;
    for (const [name] of APPS) bad ||= await run(ears(), [path.join(HERE, "auditar.py"), path.join(HERE, name, ".feature-video-studio")], { env: EARS_ENV });
    return bad;
  },
};

const names = picked.length ? picked : ["unidade", "portoes"];
const unknown = names.filter((n) => !tests[n]);
if (unknown.length) {
  console.error(`Teste desconhecido: ${unknown.join(", ")}. Use: ${Object.keys(tests).join(" | ")}`);
  process.exit(2);
}
const LIGHT = ["unidade", "portoes"]; // os outros já usam tudo que podem da máquina: um de cada vez
const codes = {};
await Promise.all(names.filter((n) => LIGHT.includes(n)).map(async (n) => (codes[n] = await tests[n]())));
for (const n of names.filter((n) => !LIGHT.includes(n))) codes[n] = await tests[n]();
for (const n of names) console.log(`${codes[n] ? "FALHOU" : "ok    "}  ${n}`);
process.exit(names.some((n) => codes[n]) ? 1 : 0);
