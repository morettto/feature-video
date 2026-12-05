#!/usr/bin/env node
/**
 * fv.mjs - gerenciador da skill /feature-video (sem dependencias; Node 18+).
 * Funciona em Windows, Linux e macOS.
 *
 *   node fv.mjs doctor [--json]          verifica tudo e diz o proximo passo
 *                                        (STATUS: READY | NEEDS_SETUP | NEEDS_SYSTEM)
 *   node fv.mjs setup                    1a execucao / reparo / atualizacao: cria o estudio
 *                                        .feature-video-studio/ no projeto e instala tudo que falta
 *   node fv.mjs install-system <python|chromium-deps>
 *                                        instala um pre-requisito do SISTEMA (peca permissao ao usuario antes)
 *   node fv.mjs go                       FAZ TUDO: prepara o que faltar e gera o video (run all)
 *   node fv.mjs run all                  video inteiro: tts -> record -> sync -> typecheck -> render
 *   node fv.mjs run <tts|record|sync|typecheck|render|studio|smoke|clean> [-- args]
 *   node fv.mjs voice [setup|record|clone|use|test|remove]
 *                                        voz clonada 100% local (OpenVoice V2): grave 30s e os videos falam com a sua voz
 *   node fv.mjs demo <pasta>             cria um projeto de exemplo (git + feature) para testar a skill
 *   node fv.mjs info                     caminhos e estado (JSON)
 *
 * Opcoes: --project <pasta> (padrao: raiz git do diretorio atual), --json, --no-subskills
 *
 * Variaveis uteis: FV_CHROMIUM_EXECUTABLE, FV_BROWSER_CHANNEL, REMOTION_BROWSER_EXECUTABLE,
 * FV_SKIP_BROWSER_DOWNLOAD=1, PLAYWRIGHT_BROWSERS_PATH.
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const IS_WIN = process.platform === "win32";

/*
 * Windows: em alguns PCs a consulta WMI do Python (platform.machine/uname) trava por ~80s,
 * e torch/aiohttp chamam isso ao importar. Um sitecustomize.py desliga a WMI (o Python cai no
 * registro/variaveis de ambiente, que respondem na hora). Vale para todo Python que a skill roda.
 */
const PYFIX_SRC = "import platform as _p\ntry:\n    _p._wmi = None  # /feature-video: WMI lenta travava import torch por ~80s\nexcept Exception:\n    pass\n";
function installPyFix() {
  if (!IS_WIN) return;
  try {
    const dir = path.join(process.env.FV_HOME || path.join(os.homedir(), ".feature-video"), "pyfix");
    const f = path.join(dir, "sitecustomize.py");
    if (!fs.existsSync(f) || fs.readFileSync(f, "utf8") !== PYFIX_SRC) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(f, PYFIX_SRC);
    }
    const cur = (process.env.PYTHONPATH || "").split(path.delimiter).filter(Boolean);
    if (!cur.includes(dir)) process.env.PYTHONPATH = [dir, ...cur].join(path.delimiter);
  } catch {
    /* sem o atalho o Python so fica mais lento nesses PCs */
  }
}
installPyFix();
const withPyPath = (p) => [p, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = ".fv-state.json";
const STUDIO_DIRNAME = ".feature-video-studio";
const GITIGNORE_LINES = [".feature-video-studio/tmp/", ".feature-video-studio/out/"];
const MIN_NODE = 18;
/** Arquivos internos da skill: sempre atualizados (nunca viram ".fv-new"). */
const MANAGED_FILE = /^scripts\//;
const SKIP_COPY = new Set(["node_modules", ".venv", ".pydeps", "tmp", "out", "__pycache__", ".remotion"]);
const EMPTY_MANIFEST = {
  fps: 30,
  width: 1920,
  height: 1080,
  viewportWidth: 1280,
  viewportHeight: 720,
  transitionFrames: 12,
  featureTitle: "Nenhum video gerado ainda",
  featureSubtitle: "Rode /feature-video (ou npm run smoke) para gerar o manifesto",
  changesSummary: [],
  acceptanceCriteria: [],
  scenes: [],
};

/* ------------------------------------------------------------------ */
/* utilitarios                                                         */
/* ------------------------------------------------------------------ */

const out = (msg = "") => process.stdout.write(`${msg}\n`);
const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
};
const writeJson = (p, data) => fs.writeFileSync(p, `${JSON.stringify(data, null, 2)}\n`);
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const exists = (p) => {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
};
const firstLine = (s) => String(s ?? "").trim().split(/\r?\n/)[0] ?? "";
const quote = (a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : IS_WIN ? `"${a.replace(/"/g, '\\"')}"` : `'${a.replace(/'/g, "'\\''")}'`);

/** Versao assincrona com limite de tempo: nunca trava o servidor do seletor de voz. */
function shAsync(cmd, args, opts = {}) {
  const { timeout = 120_000, ...rest } = opts;
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let done = false;
    const child = spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], ...rest });
    const finish = (status, extra = "") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ status, stdout, stderr: stderr + extra });
    };
    const timer = setTimeout(() => {
      try {
        if (IS_WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
        else child.kill("SIGKILL");
      } catch {
        /* ja terminou */
      }
      finish(124, `\n(tempo esgotado depois de ${Math.round(timeout / 1000)}s)`);
    }, timeout);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => finish(1, String(e.message)));
    child.on("close", (code) => finish(code ?? 1));
  });
}

function sh(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, ...opts });
}

/** Executa mostrando a saida ao vivo. Comandos .cmd (npm/npx) exigem shell no Windows. */
function live(cmd, args, opts = {}) {
  const useShell = opts.shell ?? false;
  const r = useShell
    ? spawnSync([cmd, ...args.map(quote)].join(" "), { stdio: "inherit", shell: true, windowsHide: true, ...opts })
    : spawnSync(cmd, args, { stdio: "inherit", windowsHide: true, ...opts });
  if (r.error) out(`   ! falhou ao iniciar ${cmd}: ${r.error.message}`);
  return r.status ?? 1;
}

function parseArgs(argv) {
  const opts = { _: [], passthrough: [] };
  // "run <etapa> ...": tudo depois da etapa vai, NA ORDEM, para o script (o "--" e opcional).
  if (argv[0] === "run") {
    const rest = [...argv.slice(2)];
    const p = rest.indexOf("--project");
    if (p >= 0) {
      opts.project = rest[p + 1];
      rest.splice(p, 2);
    }
    opts._ = ["run", argv[1]];
    opts.passthrough = rest.filter((a, i) => !(a === "--" && i === rest.indexOf("--")));
    opts.all = opts.passthrough.includes("--all");
    return opts;
  }
  const dash = argv.indexOf("--");
  const main = dash >= 0 ? argv.slice(0, dash) : argv;
  if (dash >= 0) opts.passthrough = argv.slice(dash + 1);
  for (let i = 0; i < main.length; i++) {
    const a = main[i];
    if (a === "--project") opts.project = main[++i];
    else if (a === "--name" || a === "--port") opts[a.slice(2)] = main[++i];
    else if (a === "--json") opts.json = true;
    else if (a === "--no-subskills") opts.noSubskills = true;
    else if (a === "--all") opts.all = true;
    else if (a.startsWith("--")) opts.passthrough.push(a);
    else opts._.push(a);
  }
  return opts;
}

/* ------------------------------------------------------------------ */
/* contexto: skill x copia dentro do estudio                           */
/* ------------------------------------------------------------------ */

function resolveProjectRoot(explicit) {
  if (explicit) return path.resolve(explicit);
  const r = sh("git", ["rev-parse", "--show-toplevel"]);
  if (r.status === 0 && r.stdout.trim()) return path.resolve(r.stdout.trim());
  return process.cwd();
}

function detectContext(opts) {
  const parentPkg = readJson(path.join(HERE, "..", "package.json"));
  if (parentPkg?.name === "feature-video-studio") {
    const studioDir = path.resolve(HERE, "..");
    const state = readJson(path.join(studioDir, STATE_FILE)) ?? {};
    const skillDir = state.skillDir && exists(path.join(state.skillDir, "SKILL.md")) ? state.skillDir : null;
    return { studioDir, projectRoot: path.dirname(studioDir), skillDir, templateDir: skillDir ? path.join(skillDir, "studio") : null };
  }
  const skillDir = path.resolve(HERE, "..");
  const projectRoot = resolveProjectRoot(opts.project);
  return { studioDir: path.join(projectRoot, STUDIO_DIRNAME), projectRoot, skillDir, templateDir: path.join(skillDir, "studio") };
}

const statePath = (ctx) => path.join(ctx.studioDir, STATE_FILE);
const loadState = (ctx) => readJson(statePath(ctx)) ?? {};
function saveState(ctx, patch) {
  const next = { ...loadState(ctx), ...patch };
  writeJson(statePath(ctx), next);
  return next;
}
const templateVersion = (ctx) => (ctx.templateDir ? readJson(path.join(ctx.templateDir, "package.json"))?.version ?? null : null);
const studioVersion = (ctx) => readJson(path.join(ctx.studioDir, "package.json"))?.version ?? null;

/* ------------------------------------------------------------------ */
/* deteccoes                                                           */
/* ------------------------------------------------------------------ */

function nodeMajor() {
  return Number(process.versions.node.split(".")[0]);
}

function windowsPythonCandidates() {
  const found = [];
  const roots = [path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Python"), "C:\\Program Files", "C:\\Python"];
  for (const root of roots) {
    if (!exists(root)) continue;
    for (const name of fs.readdirSync(root)) {
      const exe = path.join(root, name, "python.exe");
      if (/^Python3\d+/i.test(name) && exists(exe)) found.push([exe, []]);
    }
  }
  return found.sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }));
}

/** Python 3.9+ do sistema (py -3, python3, python, instalacoes do winget ainda fora do PATH). */
function findSystemPython() {
  const candidates = IS_WIN
    ? [["py", ["-3"]], ["python", []], ["python3", []], ...windowsPythonCandidates()]
    : [["python3", []], ["python", []], ["python3.13", []], ["python3.12", []], ["python3.11", []], ["python3.10", []]];
  for (const [cmd, pre] of candidates) {
    const r = sh(cmd, [...pre, "-c", "import sys; print('%d.%d.%d' % sys.version_info[:3]); print(sys.executable)"]);
    const [version, executable] = String(r.stdout ?? "").trim().split(/\r?\n/);
    if (r.status === 0 && /^\d+\.\d+\.\d+$/.test(version ?? "")) {
      const [major, minor] = version.split(".").map(Number);
      if (major === 3 && minor >= 9) return { cmd, args: pre, version, executable: executable?.trim() || cmd };
    }
  }
  return null;
}

function venvPython(studioDir) {
  return IS_WIN ? path.join(studioDir, ".venv", "Scripts", "python.exe") : path.join(studioDir, ".venv", "bin", "python");
}

/** Como rodar o Python que tem o edge-tts: .venv (preferido) ou .pydeps + Python do sistema. */
function pythonRunner(studioDir) {
  const vpy = venvPython(studioDir);
  if (exists(vpy)) return { cmd: vpy, args: [], env: {}, mode: "venv" };
  const pydeps = path.join(studioDir, ".pydeps");
  if (exists(pydeps)) {
    const sys = findSystemPython();
    if (sys) return { cmd: sys.cmd, args: sys.args, env: { PYTHONPATH: withPyPath(pydeps) }, mode: "pydeps" };
  }
  return null;
}

function edgeTtsVersion(runner) {
  if (!runner) return null;
  const r = sh(runner.cmd, [...runner.args, "-c", "import edge_tts; print(edge_tts.__version__)"], { env: { ...process.env, ...runner.env } });
  return r.status === 0 ? firstLine(r.stdout) : null;
}

/** FFmpeg/FFprobe embutidos no Remotion (@remotion/compositor-*), com fallback para o PATH. */
function resolveMedia(studioDir) {
  const base = path.join(studioDir, "node_modules", "@remotion");
  const ext = IS_WIN ? ".exe" : "";
  if (exists(base)) {
    for (const name of fs.readdirSync(base).filter((n) => n.startsWith("compositor-"))) {
      const ffmpeg = path.join(base, name, `ffmpeg${ext}`);
      const ffprobe = path.join(base, name, `ffprobe${ext}`);
      if (exists(ffmpeg) && exists(ffprobe)) return { ffmpeg, ffprobe, source: `Remotion (${name})` };
    }
  }
  const sys = sh("ffprobe", ["-version"]);
  if (sys.status === 0) return { ffmpeg: "ffmpeg", ffprobe: "ffprobe", source: "PATH do sistema" };
  return null;
}

function playwrightCacheDir() {
  const env = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (env && env !== "0") return env;
  if (IS_WIN) return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "ms-playwright");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Caches", "ms-playwright");
  return path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache"), "ms-playwright");
}

function findFile(dir, names, depth = 3) {
  if (depth < 0 || !exists(dir)) return null;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) if (e.isFile() && names.includes(e.name)) return path.join(dir, e.name);
  for (const e of entries) {
    if (e.isDirectory()) {
      const hit = findFile(path.join(dir, e.name), names, depth - 1);
      if (hit) return hit;
    }
  }
  return null;
}

/** Chrome Headless Shell baixado pelo Playwright (reaproveitado pelo Remotion se o download dele falhar). */
function playwrightHeadlessShell() {
  const cache = playwrightCacheDir();
  if (!exists(cache)) return null;
  const dirs = fs
    .readdirSync(cache)
    .filter((n) => n.startsWith("chromium_headless_shell-"))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  for (const d of dirs) {
    const hit = findFile(path.join(cache, d), ["chrome-headless-shell", "chrome-headless-shell.exe", "headless_shell", "headless_shell.exe"]);
    if (hit) return hit;
  }
  return null;
}

function remotionBrowser(ctx) {
  if (process.env.REMOTION_BROWSER_EXECUTABLE) return { ok: exists(process.env.REMOTION_BROWSER_EXECUTABLE), detail: "REMOTION_BROWSER_EXECUTABLE" };
  const own = findFile(path.join(ctx.studioDir, "node_modules", ".remotion", "chrome-headless-shell"), ["chrome-headless-shell", "chrome-headless-shell.exe", "headless_shell", "headless_shell.exe"], 4);
  if (own) return { ok: true, detail: "Chrome Headless Shell do Remotion" };
  const state = loadState(ctx);
  if (state.remotionBrowser && exists(state.remotionBrowser)) return { ok: true, detail: "reaproveitando o do Playwright" };
  return { ok: false, detail: "nao baixado" };
}

function chromiumLaunchTest(ctx) {
  const script =
    "const { chromium } = require('playwright');" +
    "chromium.launch({ headless: true, executablePath: process.env.FV_CHROMIUM_EXECUTABLE || undefined, channel: process.env.FV_BROWSER_CHANNEL || undefined })" +
    // abre uma pagina gravando video: tambem prova que o FFmpeg de gravacao do Playwright existe
    ".then(async (b) => { const v = b.version(); try { const c = await b.newContext({ recordVideo: { dir: require('os').tmpdir() } });" +
    " const pg = await c.newPage(); await pg.waitForTimeout(600); const vid = pg.video(); await pg.close(); await c.close();" +
    " const f = vid && await vid.path(); if (!f || !require('fs').existsSync(f)) throw new Error('ffmpeg: gravacao de video falhou (arquivo nao gerado)');" +
    " require('fs').rmSync(f, { force: true }); } finally { await b.close(); } console.log(v); })" +
    ".catch((e) => { console.error(String(e && e.message || e)); process.exit(1); });";
  const r = sh(process.execPath, ["-e", script], { cwd: ctx.studioDir, timeout: 90_000 });
  const err = `${r.stderr ?? ""}`;
  const missingLibs = /missing (dependencies|libraries)|shared libraries|install-deps|Host system is missing/i.test(err);
  const missingFfmpeg = /ffmpeg/i.test(err) && /doesn't exist|install ffmpeg/i.test(err);
  const brokenFfmpeg = /gravacao de video falhou/.test(err);
  const error = missingFfmpeg
    ? "FFmpeg de gravacao do Playwright nao baixado"
    : brokenFfmpeg
      ? "o Chromium abre, mas a gravacao de video nao gera arquivo (FFmpeg do Playwright incompativel: rode o setup de novo)"
      : firstLine(err);
  return { ok: r.status === 0, version: firstLine(r.stdout), error, missingLibs };
}

function skillsDirAgent(skillDir) {
  const norm = skillDir.split(path.sep).join("/");
  const map = [
    ["/.claude/skills/", "claude-code"],
    ["/.agents/skills/", "universal"],
    ["/.cursor/skills/", "cursor"],
    ["/.codex/skills/", "codex"],
    ["/.gemini/skills/", "gemini-cli"],
    ["/.windsurf/skills/", "windsurf"],
  ];
  for (const [frag, agent] of map) if (norm.includes(frag)) return { agent, dir: path.dirname(skillDir) };
  return null;
}

function subskillsInstalled(skillDir) {
  const info = skillsDirAgent(skillDir);
  const dirs = [path.dirname(skillDir)];
  if (info) dirs.push(info.dir);
  const has = (re) => dirs.some((d) => exists(d) && fs.readdirSync(d).some((n) => re.test(n) && exists(path.join(d, n, "SKILL.md"))));
  return { remotion: has(/^remotion-best-practices$/), remocn: has(/^remocn$/) };
}

/* ------------------------------------------------------------------ */
/* doctor                                                              */
/* ------------------------------------------------------------------ */

function collectChecks(ctx, { quick = false } = {}) {
  const checks = [];
  const add = (key, ok, label, detail, level = ok ? "ok" : "setup", fix = "") => checks.push({ key, ok, label, detail, level, fix });
  const state = loadState(ctx);
  const tVer = templateVersion(ctx);
  const sVer = studioVersion(ctx);
  const nm = nodeMajor();

  add("node", nm >= MIN_NODE, "Node.js", process.version, nm >= MIN_NODE ? "ok" : "system", "instale o Node.js 20+ (https://nodejs.org)");
  if (!exists(ctx.studioDir) || !sVer) {
    add("studio", false, "Estudio do projeto", `primeira execucao: ${ctx.studioDir} ainda nao existe`);
  } else if (tVer && sVer !== tVer) {
    add("studio", false, "Estudio do projeto", `v${sVer} instalada, skill traz v${tVer} (atualizar)`);
  } else {
    add("studio", true, "Estudio do projeto", `v${sVer}`);
  }
  const hasModules = exists(path.join(ctx.studioDir, "node_modules", "remotion", "package.json")) && exists(path.join(ctx.studioDir, "node_modules", "playwright", "package.json"));
  add("npm", hasModules, "Dependencias npm", hasModules ? "instaladas" : "faltando");
  const media = hasModules ? resolveMedia(ctx.studioDir) : null;
  add("ffmpeg", !!media, "FFmpeg/FFprobe", media ? media.source : "faltando (vem com as dependencias npm)");
  const sysPy = findSystemPython();
  const runner = pythonRunner(ctx.studioDir);
  const edge = edgeTtsVersion(runner);
  if (edge) {
    add("python", true, "Python + edge-tts", `edge-tts ${edge} (${runner.mode})`);
  } else if (!sysPy) {
    add("python", false, "Python 3.9+", "nao encontrado", "system", "node <FV> install-system python");
  } else {
    add("python", false, "Python + edge-tts", `Python ${sysPy.version} ok, edge-tts ainda nao instalado`);
  }
  if (hasModules && !quick) {
    const t = chromiumLaunchTest(ctx);
    if (t.ok) add("chromium", true, "Chromium (Playwright)", t.version);
    else if (t.missingLibs && process.platform === "linux") add("chromium", false, "Chromium (Playwright)", "faltam bibliotecas do Linux", "system", "node <FV> install-system chromium-deps");
    else add("chromium", false, "Chromium (Playwright)", t.error || "nao instalado");
    const rb = remotionBrowser(ctx);
    add("remotion-browser", rb.ok, "Navegador do Remotion", rb.detail);
  } else if (!hasModules) {
    add("chromium", false, "Chromium (Playwright)", "depois das dependencias npm");
  }
  const subs = subskillsInstalled(ctx.skillDir ?? HERE);
  add("subskills", subs.remotion && subs.remocn, "Sub-skills Remotion/remocn", `${subs.remotion ? "remotion ok" : "remotion faltando"}, ${subs.remocn ? "remocn ok" : "remocn faltando"}`, subs.remotion && subs.remocn ? "ok" : "optional", "node <FV> setup (instala junto) ou npx skills add remotion-dev/skills / Remocn/remocn");
  if (!quick) {
    const cur = currentVoice();
    const vInstalled = exists(voicePython());
    const label = cur.kind === "clone" ? `clonada "${cur.id}"` : cur.id.replace(/^pt-BR-/, "").replace(/(Multilingual)?Neural$/, "");
    add(
      "voice",
      cur.kind !== "clone" || vInstalled,
      "Voz da narracao",
      `${label}${cur.kind === "clone" && !vInstalled ? " (motor de clonagem nao instalado neste computador)" : ""}  ->  trocar: voice`,
      cur.kind !== "clone" || vInstalled ? "ok" : "optional",
      "node <FV> voice   (escolher outra voz ou reinstalar a clonagem)",
    );
  }
  const gi = path.join(ctx.projectRoot, ".gitignore");
  if (exists(gi)) {
    const lines = fs.readFileSync(gi, "utf8").split(/\r?\n/);
    const okGi = GITIGNORE_LINES.every((l) => lines.includes(l));
    add("gitignore", okGi, ".gitignore do projeto", okGi ? "ok" : "faltam as linhas do estudio", okGi ? "ok" : "setup");
  }
  const smokeOk = !!state.smokePassedAt;
  add("smoke", smokeOk, "Teste de fumaca", smokeOk ? `passou em ${state.smokePassedAt}` : "ainda nao rodou neste projeto", smokeOk ? "ok" : "optional", "node .feature-video-studio/scripts/fv.mjs run smoke");
  return checks;
}

function summarize(checks) {
  if (checks.some((c) => !c.ok && c.level === "system")) return "NEEDS_SYSTEM";
  if (checks.some((c) => !c.ok && c.level === "setup")) return "NEEDS_SETUP";
  return "READY";
}

function fvRef(ctx) {
  return path.relative(process.cwd(), path.join(ctx.skillDir ?? path.resolve(HERE, ".."), "scripts", "fv.mjs")) || "fv.mjs";
}

function printDoctor(ctx, checks, status) {
  const fv = fvRef(ctx);
  out("");
  out("/feature-video :: diagnostico");
  out(`  projeto : ${ctx.projectRoot}`);
  out(`  estudio : ${ctx.studioDir}`);
  out("");
  for (const c of checks) {
    const tag = c.ok ? "ok" : c.level === "optional" ? "--" : "!!";
    out(`  [${tag}] ${c.label.padEnd(28)} ${c.detail}`);
    if (!c.ok && c.fix) out(`        -> ${c.fix.replace("<FV>", fv)}`);
  }
  out("");
  const sys = checks.filter((c) => !c.ok && c.level === "system").map((c) => c.key);
  const next =
    status === "READY"
      ? checks.find((c) => c.key === "smoke" && !c.ok)
        ? "node .feature-video-studio/scripts/fv.mjs run smoke   (recomendado na 1a vez)"
        : "tudo pronto: siga o protocolo da skill"
      : status === "NEEDS_SYSTEM"
        ? `pedir permissao ao usuario e rodar: node ${fv} install-system ${sys.includes("python") ? "python" : "chromium-deps"}`
        : `node ${fv} setup`;
  out(`STATUS: ${status}`);
  out(`NEXT: ${next}`);
}

function doctor(ctx, opts) {
  const checks = collectChecks(ctx);
  const status = summarize(checks);
  if (opts.json) out(JSON.stringify({ status, projectRoot: ctx.projectRoot, studioDir: ctx.studioDir, checks }, null, 2));
  else printDoctor(ctx, checks, status);
  return status === "READY" ? 0 : status === "NEEDS_SETUP" ? 2 : 3;
}

/* ------------------------------------------------------------------ */
/* setup                                                               */
/* ------------------------------------------------------------------ */

function listTemplateFiles(dir, base = dir) {
  const files = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_COPY.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...listTemplateFiles(full, base));
    else if (e.isFile()) files.push(path.relative(base, full));
  }
  return files;
}

/** Copia/atualiza o template sem destruir personalizacoes: arquivo editado pelo usuario ganha um <arquivo>.fv-new. */
function syncTemplate(ctx) {
  const state = loadState(ctx);
  const prev = state.files ?? {};
  const next = {};
  const conflicts = [];
  let written = 0;
  const entries = listTemplateFiles(ctx.templateDir).map((rel) => ({
    src: path.join(ctx.templateDir, rel),
    rel: rel === "gitignore.template" ? ".gitignore" : rel,
  }));
  entries.push({ src: path.join(ctx.skillDir, "scripts", "fv.mjs"), rel: path.join("scripts", "fv.mjs") });
  entries.push({ src: path.join(ctx.skillDir, "scripts", "demo_project.mjs"), rel: path.join("scripts", "demo_project.mjs") });
  for (const { src, rel } of entries) {
    if (!exists(src)) continue;
    const key = rel.split(path.sep).join("/");
    const content = fs.readFileSync(src);
    const hash = sha(content);
    const dest = path.join(ctx.studioDir, rel);
    next[key] = hash;
    if (exists(dest)) {
      const current = sha(fs.readFileSync(dest));
      if (current === hash) continue;
      if (key === "src/manifest.json") {
        next[key] = prev[key] ?? hash; // gerado pelo sync: nunca sobrescrever
        continue;
      }
      if (prev[key] && current !== prev[key] && !MANAGED_FILE.test(key)) {
        fs.writeFileSync(`${dest}.fv-new`, content); // usuario editou: preserva e entrega a versao nova ao lado
        conflicts.push(key);
        next[key] = prev[key];
        continue;
      }
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
    written++;
  }
  for (const d of ["public/assets/clips", "public/assets/audio", "tmp/raw", "tmp/clips", "tmp/audio", "out"]) {
    fs.mkdirSync(path.join(ctx.studioDir, d), { recursive: true });
  }
  return { files: next, written, conflicts };
}

function ensureGitignore(ctx) {
  const gi = path.join(ctx.projectRoot, ".gitignore");
  if (!exists(gi)) return false;
  const current = fs.readFileSync(gi, "utf8");
  const missing = GITIGNORE_LINES.filter((l) => !current.split(/\r?\n/).includes(l));
  if (!missing.length) return false;
  fs.appendFileSync(gi, `${current.endsWith("\n") || current === "" ? "" : "\n"}\n# /feature-video\n${missing.join("\n")}\n`);
  return true;
}

function npmInstall(ctx, state) {
  const lock = path.join(ctx.studioDir, "package-lock.json");
  const lockHash = exists(lock) ? sha(fs.readFileSync(lock)) : null;
  const hasModules = exists(path.join(ctx.studioDir, "node_modules", "remotion", "package.json"));
  if (hasModules && state.lockHash && state.lockHash === lockHash) {
    out("   dependencias npm ja instaladas");
    return { ok: true, lockHash };
  }
  const args = [lockHash ? "ci" : "install", "--no-audit", "--no-fund", "--loglevel=error"];
  const code = live("npm", args, { cwd: ctx.studioDir, shell: true });
  return { ok: code === 0, lockHash };
}

function ensureEdgeTts(ctx) {
  const studio = ctx.studioDir;
  const sys = findSystemPython();
  if (!sys) return { ok: false, system: "python", detail: "Python 3.9+ nao encontrado" };
  const vpy = venvPython(studio);
  const venvDir = path.join(studio, ".venv");
  if (!exists(vpy)) {
    if (exists(venvDir)) fs.rmSync(venvDir, { recursive: true, force: true }); // venv quebrado de tentativa anterior
    out(`   criando .venv com Python ${sys.version}`);
    const r = sh(sys.cmd, [...sys.args, "-m", "venv", venvDir]);
    if (r.status !== 0) {
      out(`   ! venv indisponivel (${firstLine(r.stderr || r.stdout)}); tentando alternativa`);
      if (exists(venvDir)) fs.rmSync(venvDir, { recursive: true, force: true });
    }
  }
  if (exists(vpy)) {
    const code = live(vpy, ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", "--upgrade", "pip", "edge-tts"]);
    if (code === 0 && edgeTtsVersion({ cmd: vpy, args: [], env: {} })) return { ok: true, mode: "venv" };
  }
  // Alternativa 1: pip do sistema instalando numa pasta local (sem venv)
  const pydeps = path.join(studio, ".pydeps");
  const pipCode = live(sys.cmd, [...sys.args, "-m", "pip", "install", "--disable-pip-version-check", "--quiet", "--upgrade", "--target", pydeps, "edge-tts"]);
  if (pipCode === 0 && edgeTtsVersion({ cmd: sys.cmd, args: sys.args, env: { PYTHONPATH: withPyPath(pydeps) } })) return { ok: true, mode: "pydeps" };
  // Alternativa 2: uv (se existir)
  if (sh("uv", ["--version"]).status === 0) {
    live("uv", ["venv", venvDir, "--python", sys.executable], { cwd: studio });
    live("uv", ["pip", "install", "--python", vpy, "edge-tts"], { cwd: studio });
    if (edgeTtsVersion({ cmd: vpy, args: [], env: {} })) return { ok: true, mode: "venv (uv)" };
  }
  return {
    ok: false,
    system: "python",
    detail: process.platform === "linux" ? "faltam python3-venv/python3-pip no sistema" : "nao foi possivel criar o ambiente Python",
  };
}

function ensureChromium(ctx) {
  if (process.env.FV_CHROMIUM_EXECUTABLE || process.env.FV_SKIP_BROWSER_DOWNLOAD === "1") {
    out("   usando navegador definido por variavel de ambiente (download pulado)");
  } else {
    const cli = path.join(ctx.studioDir, "node_modules", "playwright", "cli.js");
    const code = live(process.execPath, [cli, "install", "--only-shell", "chromium", "ffmpeg"], { cwd: ctx.studioDir });
    if (code !== 0) out("   ! download do Chromium falhou (veja a mensagem acima)");
  }
  const t = chromiumLaunchTest(ctx);
  if (t.ok) return { ok: true, detail: t.version };
  if (t.missingLibs && process.platform === "linux") return { ok: false, system: "chromium-deps", detail: t.error };
  return { ok: false, detail: t.error };
}

function ensureRemotionBrowser(ctx) {
  if (process.env.REMOTION_BROWSER_EXECUTABLE) return { ok: true, path: null };
  const cli = path.join(ctx.studioDir, "node_modules", "@remotion", "cli", "remotion-cli.js");
  const code = live(process.execPath, [cli, "browser", "ensure"], { cwd: ctx.studioDir });
  if (code === 0 && remotionBrowser(ctx).ok) return { ok: true, path: null };
  const fallback = playwrightHeadlessShell();
  if (fallback) {
    out(`   download do Remotion indisponivel: usando o Chrome Headless Shell do Playwright (${fallback})`);
    return { ok: true, path: fallback };
  }
  return { ok: false, path: null };
}

function installSubskills(ctx) {
  const subs = subskillsInstalled(ctx.skillDir);
  if (subs.remotion && subs.remocn) {
    out("   sub-skills ja instaladas");
    return true;
  }
  const info = skillsDirAgent(ctx.skillDir);
  if (!info) {
    out("   (pulado: nao reconheci a pasta de skills do agente; instale com npx skills add remotion-dev/skills e Remocn/remocn)");
    return false;
  }
  const [maj, min] = process.versions.node.split(".").map(Number);
  if (maj < 22 || (maj === 22 && min < 20)) {
    out("   (pulado: o instalador de skills exige Node 22.20+)");
    return false;
  }
  const global = !path.resolve(info.dir).startsWith(path.resolve(ctx.projectRoot));
  let ok = true;
  for (const [repo, have] of [["remotion-dev/skills", subs.remotion], ["Remocn/remocn", subs.remocn]]) {
    if (have) continue;
    const args = ["--yes", "skills", "add", repo, "--skill", "*", "-a", info.agent, "-y", "--copy"];
    if (global) args.push("-g");
    const code = live("npx", args, { cwd: ctx.projectRoot, shell: true });
    if (code !== 0) {
      ok = false;
      out(`   ! nao consegui instalar ${repo} (opcional; siga sem ele)`);
    }
  }
  return ok;
}

function setup(ctx, opts) {
  if (!ctx.templateDir || !exists(ctx.templateDir)) {
    out("Template do estudio nao encontrado: rode o setup pelo fv.mjs da skill (pasta da skill/scripts/fv.mjs).");
    return 1;
  }
  if (nodeMajor() < MIN_NODE) {
    out(`Node.js ${process.version} e antigo demais: instale o Node 20+ (https://nodejs.org) e rode de novo.`);
    return 3;
  }
  const firstRun = !exists(path.join(ctx.studioDir, "package.json"));
  out(firstRun ? "\n/feature-video :: PRIMEIRA EXECUCAO neste projeto - preparando tudo (alguns minutos na 1a vez)" : "\n/feature-video :: verificando e atualizando o estudio");
  out(`  projeto: ${ctx.projectRoot}`);
  const steps = [];
  const step = (n, title) => out(`\n[${n}/7] ${title}`);

  step(1, "Estudio .feature-video-studio/");
  fs.mkdirSync(ctx.studioDir, { recursive: true });
  const synced = syncTemplate(ctx);
  saveState(ctx, { skillDir: ctx.skillDir, files: synced.files });
  out(`   ${synced.written} arquivo(s) copiado(s)/atualizado(s)`);
  if (synced.conflicts.length) out(`   ! arquivos que voce personalizou foram mantidos; versao nova ao lado (.fv-new): ${synced.conflicts.join(", ")}`);
  if (!exists(path.join(ctx.studioDir, "src", "manifest.json"))) writeJson(path.join(ctx.studioDir, "src", "manifest.json"), EMPTY_MANIFEST);
  if (ensureGitignore(ctx)) out("   .gitignore do projeto atualizado");

  step(2, "Dependencias npm (Remotion, Playwright, TypeScript)");
  const npmRes = npmInstall(ctx, loadState(ctx));
  steps.push(["npm", npmRes.ok]);
  if (!npmRes.ok) {
    out("\n!! npm falhou. Verifique a internet/proxy do npm e rode o setup de novo.");
    return 1;
  }
  saveState(ctx, { lockHash: npmRes.lockHash });

  step(3, "FFmpeg/FFprobe");
  const media = resolveMedia(ctx.studioDir);
  out(media ? `   ${media.source}` : "   ! nao encontrado");
  steps.push(["ffmpeg", !!media]);

  step(4, "Python + edge-tts (voz gratuita)");
  const py = ensureEdgeTts(ctx);
  out(py.ok ? `   edge-tts pronto (${py.mode})` : `   !! ${py.detail}`);
  steps.push(["python", py.ok, py.system]);

  step(5, "Chromium do Playwright (gravacao)");
  const chromium = ensureChromium(ctx);
  out(chromium.ok ? `   ok (${chromium.detail})` : `   !! ${chromium.detail}`);
  steps.push(["chromium", chromium.ok, chromium.system]);

  step(6, "Navegador do Remotion (render)");
  const rb = ensureRemotionBrowser(ctx);
  if (rb.path) saveState(ctx, { remotionBrowser: rb.path });
  out(rb.ok ? "   ok" : "   !! nao foi possivel obter um navegador para o render");
  steps.push(["remotion", rb.ok]);

  step(7, "Sub-skills remotion-dev/skills e Remocn/remocn");
  if (opts.noSubskills) out("   (pulado: --no-subskills)");
  else installSubskills(ctx);

  const tVer = templateVersion(ctx);
  saveState(ctx, {
    studioVersion: tVer,
    setupCompletedAt: new Date().toISOString(),
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
  });
  const checks = collectChecks(ctx);
  const status = summarize(checks);
  printDoctor(ctx, checks, status);
  return status === "READY" ? 0 : status === "NEEDS_SETUP" ? 2 : 3;
}

/* ------------------------------------------------------------------ */
/* install-system                                                      */
/* ------------------------------------------------------------------ */

function linuxPkgManager() {
  for (const pm of ["apt-get", "dnf", "yum", "pacman", "zypper", "apk"]) if (sh("sh", ["-c", `command -v ${pm}`]).status === 0) return pm;
  return null;
}

function installSystem(ctx, what) {
  let cmd = null;
  if (what === "python") {
    if (IS_WIN) cmd = "winget install -e --id Python.Python.3.12 --scope user --silent --accept-package-agreements --accept-source-agreements";
    else if (process.platform === "darwin") cmd = "brew install python@3.12";
    else {
      const pm = linuxPkgManager();
      cmd =
        pm === "apt-get"
          ? "sudo apt-get update && sudo apt-get install -y python3 python3-venv python3-pip"
          : pm === "dnf" || pm === "yum"
            ? `sudo ${pm} install -y python3 python3-pip`
            : pm === "pacman"
              ? "sudo pacman -S --noconfirm python python-pip"
              : pm === "zypper"
                ? "sudo zypper install -y python3 python3-pip"
                : pm === "apk"
                  ? "sudo apk add python3 py3-pip"
                  : null;
    }
  } else if (what === "chromium-deps") {
    if (process.platform !== "linux") {
      out("chromium-deps so e necessario no Linux.");
      return 0;
    }
    const cli = path.join(ctx.studioDir, "node_modules", "playwright", "cli.js");
    cmd = `${quote(process.execPath)} ${quote(cli)} install-deps chromium`;
  } else {
    out("Uso: node fv.mjs install-system <python|chromium-deps>");
    return 1;
  }
  if (!cmd) {
    out("Nao reconheci o gerenciador de pacotes. Instale o Python 3.9+ (com venv e pip) manualmente.");
    return 1;
  }
  out(`Executando: ${cmd}`);
  if (!IS_WIN && /\bsudo\b/.test(cmd) && process.getuid?.() !== 0 && !process.stdin.isTTY) {
    out("(este comando usa sudo e pode pedir senha: se o agente nao tiver terminal interativo, peca ao usuario para roda-lo)");
  }
  const code = live(cmd, [], { shell: true, cwd: ctx.projectRoot });
  out(code === 0 ? "\nInstalado. Agora rode o setup de novo." : `\nO comando terminou com codigo ${code}.`);
  return code;
}

/* ------------------------------------------------------------------ */
/* run                                                                 */
/* ------------------------------------------------------------------ */

function mediaEnv(ctx) {
  const media = resolveMedia(ctx.studioDir);
  return media ? { FV_FFMPEG: media.ffmpeg, FV_FFPROBE: media.ffprobe } : {};
}

function runTts(ctx, extra) {
  const runner = pythonRunner(ctx.studioDir);
  if (!runner || !edgeTtsVersion(runner)) {
    out("[tts] edge-tts nao esta pronto neste projeto. Rode o setup (node <skill>/scripts/fv.mjs setup).");
    return 2;
  }
  const code = live(runner.cmd, [...runner.args, path.join(ctx.studioDir, "scripts", "generate_tts.py"), ...extra], {
    cwd: ctx.studioDir,
    env: {
      ...process.env,
      ...runner.env,
      ...mediaEnv(ctx),
      FV_HOME,
      ...(exists(voicePython()) ? { FV_VOICE_PYTHON: voicePython() } : {}),
      ...(voiceQuick().natural ? { FV_VOICE_NATURAL: "1" } : {}),
      PYTHONIOENCODING: "utf-8",
      PYTHONUTF8: "1",
    },
  });
  if (code === 0) {
    const audioDir = path.join(ctx.studioDir, "tmp", "audio");
    const results = exists(audioDir) ? fs.readdirSync(audioDir).filter((n) => n.endsWith(".json")).map((n) => readJson(path.join(audioDir, n))) : [];
    if (results.length && results.every((r) => r?.wordsSource === "edge-tts")) saveState(ctx, { edgeTtsVerifiedAt: new Date().toISOString() });
  }
  return code;
}

function clean(ctx, all) {
  const studio = ctx.studioDir;
  for (const d of ["tmp/raw", "tmp/audio", "tmp/clips", "out", "out/prints", "public/assets/clips", "public/assets/audio"]) {
    const dir = path.join(studio, d);
    if (exists(dir)) for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  }
  if (all && exists(path.join(studio, "tmp"))) {
    for (const n of fs.readdirSync(path.join(studio, "tmp"))) {
      if (!["raw", "audio", "clips"].includes(n)) fs.rmSync(path.join(studio, "tmp", n), { recursive: true, force: true });
    }
  }
  writeJson(path.join(studio, "src", "manifest.json"), EMPTY_MANIFEST);
  out(`[clean] midias geradas removidas${all ? " (inclusive storyboard e script de gravacao)" : ""}; manifesto zerado.`);
  return 0;
}

const RUN_STEPS = ["tts", "record", "prints", "sync", "typecheck", "render", "studio", "smoke", "clean", "all", "video"];
const PIPELINE = [
  ["tts", "Narracao (voz)"],
  ["record", "Gravacao dos criterios no app real"],
  ["prints", "Prints de cada criterio de aceite"],
  ["sync", "Sincronizacao audio x video"],
  ["typecheck", "Conferencia do codigo do video"],
  ["render", "Render do MP4"],
];

function fmtSec(sec) {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

async function httpOk(url) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 3000);
    const r = await fetch(url, { signal: ctl.signal, redirect: "manual" });
    clearTimeout(t);
    return r.status < 500;
  } catch {
    return false;
  }
}

/** Se o app local nao responde, sobe o script dev/start do projeto e espera a porta (ate 90s). */
async function ensureAppRunning(ctx) {
  const sb = readJson(path.join(ctx.studioDir, "tmp", "storyboard.json")) ?? {};
  const url = sb.appUrl;
  if (!url || (await httpOk(url))) return { ok: true };
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return { ok: true };
  }
  if (!["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].includes(host)) return { ok: true }; // app remoto: o record avisa
  const pkg = readJson(path.join(ctx.projectRoot, "package.json"));
  const script = ["dev", "start", "serve"].find((n) => pkg?.scripts?.[n]);
  if (!script) return { ok: true };
  out(`   o app nao responde em ${url}: subindo "npm run ${script}" em segundo plano...`);
  const child = spawn(`npm run ${script}`, { cwd: ctx.projectRoot, shell: true, stdio: "ignore", detached: !IS_WIN, windowsHide: true });
  child.unref();
  const stop = () => {
    try {
      if (IS_WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
      else process.kill(-child.pid, "SIGTERM");
    } catch {
      /* ja terminou */
    }
  };
  for (let i = 0; i < 90; i++) {
    if (await httpOk(url)) {
      out(`   app no ar em ${url}`);
      return { ok: true, stop };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  stop();
  return { ok: false, detail: `o app nao respondeu em ${url} depois de "npm run ${script}". Suba o app e rode de novo.` };
}

/** Um comando, video inteiro: tts -> record -> sync -> typecheck -> render, com resumo final amigavel. */
async function runAll(ctx, extra, opts) {
  const t0 = Date.now();
  const sb = path.join(ctx.studioDir, "tmp", "storyboard.json");
  if (!exists(sb)) {
    out("Falta o roteiro .feature-video-studio/tmp/storyboard.json (o agente escreve conforme o SKILL.md).");
    return 1;
  }
  // Quem ja usa a propria voz e ainda nao tem a voz natural instalada: instala uma vez (fica muito mais humana).
  const vq = voiceQuick();
  const sbJson = readJson(sb) ?? {};
  const usesClone = sbJson.voiceClone !== undefined ? !!sbJson.voiceClone && !/^(off|none|nenhuma|false|0|edge|edge-tts)$/i.test(String(sbJson.voiceClone)) : currentVoice().kind === "clone";
  if (usesClone && vq.deps && !vq.natural && !/^(rapida|rapido|fast|openvoice)$/i.test(process.env.FV_VOICE_ENGINE || fvConfig().voiceEngine || "")) {
    out("\n━━ Instalando a voz natural (uma vez por computador; deixa a sua voz clonada com o seu ritmo e entonacao) ━━");
    voiceSetup(ctx);
  }
  let app = { ok: true };
  try {
    for (const [i, [step, title]] of PIPELINE.entries()) {
      out(`\n━━ ${i + 1}/${PIPELINE.length} ${title} ━━`);
      if (step === "record") {
        app = await ensureAppRunning(ctx);
        if (!app.ok) {
          out(`✗ ${app.detail}`);
          return 1;
        }
      }
      const code = await run(ctx, step, step === "sync" ? extra : [], opts);
      if (step === "record") app.stop?.();
    if (code !== 0) {
      out(`\n✗ Parou na etapa "${step}". Corrija o que a mensagem acima indica e rode de novo: node ${path.relative(ctx.projectRoot, path.join(ctx.studioDir, "scripts", "fv.mjs"))} run all`);
      out("  (as etapas anteriores ficam em cache: so o que mudou e refeito)");
      return code;
    }
    }
  } finally {
    app.stop?.();
  }
  const manifest = readJson(path.join(ctx.studioDir, "src", "manifest.json")) ?? {};
  const mp4 = path.join(ctx.studioDir, "out", "feature-demo.mp4");
  const frames = (manifest.scenes ?? []).reduce((a, s) => a + s.durationInFrames, 0) - Math.max(0, (manifest.scenes?.length ?? 1) - 1) * (manifest.transitionFrames ?? 12);
  out("\n────────────────────────────────────────────────────────────");
  out("  ✅ VIDEO PRONTO");
  out("────────────────────────────────────────────────────────────");
  out(`  MP4       : ${mp4}`);
  out(`  Legendas  : ${path.join(ctx.studioDir, "out", "feature-demo.srt")}`);
  out(`  Prints    : ${path.join(ctx.studioDir, "out", "prints")}  (abra index.html; prints.md para colar no PR)`);
  out(`  Duracao   : ${fmtSec(frames / 30)}  |  ${(manifest.acceptanceCriteria ?? []).length} criterio(s) comprovado(s)`);
  out(`  Voz       : ${manifest.voiceClone ? `clonada "${manifest.voiceClone}"` : manifest.voice ?? "edge-tts"}`);
  out(`  Tempo     : ${fmtSec((Date.now() - t0) / 1000)}`);
  return 0;
}

function run(ctx, stepName, extra, opts) {
  if (!RUN_STEPS.includes(stepName)) {
    out(`Etapa desconhecida "${stepName}". Use: ${RUN_STEPS.join(" | ")}`);
    return 1;
  }
  if (!exists(path.join(ctx.studioDir, "node_modules", "remotion"))) {
    out("O estudio ainda nao foi preparado neste projeto. Rode: node <pasta-da-skill>/scripts/fv.mjs setup");
    return 2;
  }
  if (stepName === "all" || stepName === "video") return runAll(ctx, extra, opts);
  if (stepName === "tts") return runTts(ctx, extra);
  if (stepName === "clean") return clean(ctx, opts.all || extra.includes("--all"));
  if (stepName === "record" && !exists(path.join(ctx.studioDir, "tmp", "record_feature.ts"))) {
    out("Falta tmp/record_feature.ts (escreva o roteiro de gravacao conforme o SKILL.md).");
    return 1;
  }
  const env = { ...process.env, ...mediaEnv(ctx) };
  const code = live("npm", ["run", stepName, ...(extra.length ? ["--", ...extra] : [])], { cwd: ctx.studioDir, shell: true, env });
  if (stepName === "smoke" && code === 0 && !extra.includes("--reuse-audio")) {
    const now = new Date().toISOString();
    saveState(ctx, { smokePassedAt: now, edgeTtsVerifiedAt: now });
  }
  if (stepName === "render" && code === 0) {
    const mp4 = path.join(ctx.studioDir, "out", "feature-demo.mp4");
    if (exists(mp4)) out(`\n[render] Video pronto: ${mp4} (${(fs.statSync(mp4).size / 1024 / 1024).toFixed(1)} MB)`);
  }
  return code;
}

/* ------------------------------------------------------------------ */
/* voz clonada (OpenVoice V2, local e gratuito)                        */
/* ------------------------------------------------------------------ */

const FV_HOME = process.env.FV_HOME || path.join(os.homedir(), ".feature-video");
const VOICE_VENV = path.join(FV_HOME, "voice-venv");
const voicePython = () => (IS_WIN ? path.join(VOICE_VENV, "Scripts", "python.exe") : path.join(VOICE_VENV, "bin", "python"));
const fvConfigPath = () => path.join(FV_HOME, "config.json");
const fvConfig = () => readJson(fvConfigPath()) ?? {};
function setFvConfig(patch) {
  fs.mkdirSync(FV_HOME, { recursive: true });
  writeJson(fvConfigPath(), { ...fvConfig(), ...patch });
}

/** Pasta com voice_clone.py + openvoice/ (copia do estudio ou template da skill). */
function voiceScriptsDir(ctx) {
  // A pasta da skill vem primeiro (sempre a versao mais nova); a copia do estudio e o plano B.
  for (const d of [ctx.templateDir && path.join(ctx.templateDir, "scripts"), path.join(ctx.studioDir, "scripts")]) {
    if (d && exists(path.join(d, "voice_clone.py")) && exists(path.join(d, "openvoice", "models.py")) && exists(path.join(d, "voice_studio.html"))) return d;
  }
  return null;
}

const READY_MARK = () => path.join(FV_HOME, "voice-ready.json");

/** Checagem instantanea (sem subir o Python): vozes pelo disco + marca gravada pelo voice setup. */
function voiceQuick() {
  const voices = [];
  const dir = path.join(FV_HOME, "voices");
  if (exists(dir)) {
    for (const n of fs.readdirSync(dir).sort()) {
      const prof = readJson(path.join(dir, n, "profile.json"));
      if (prof && exists(path.join(dir, n, "se.pt"))) voices.push(prof);
    }
  }
  const mark = readJson(READY_MARK());
  const modelDir = process.env.FV_OPENVOICE_DIR || path.join(FV_HOME, "models", "openvoice-v2");
  const ready = !!mark && exists(voicePython()) && exists(path.join(modelDir, "checkpoint.pth"));
  const qwenDir = process.env.FV_QWEN_DIR || path.join(FV_HOME, "models", "Qwen3-TTS-12Hz-0.6B-Base");
  const natural = ready && !!mark?.natural && exists(path.join(qwenDir, "config.json"));
  return { deps: ready, model: ready, torch: mark?.torch, natural, voices };
}

function voiceCheck(ctx) {
  const dir = voiceScriptsDir(ctx);
  if (!dir || !exists(voicePython())) return { installed: false, deps: false, model: false, voices: [] };
  const r = sh(voicePython(), [path.join(dir, "voice_clone.py"), "check"], { env: { ...process.env, FV_HOME, PYTHONIOENCODING: "utf-8" }, timeout: 120_000 });
  try {
    const info = JSON.parse(firstLine(r.stdout));
    return { installed: true, ...info };
  } catch {
    return { installed: true, deps: false, model: false, voices: [], depsError: firstLine(r.stderr) };
  }
}

function voicePy(ctx, args, opts = {}) {
  const dir = voiceScriptsDir(ctx);
  return live(voicePython(), [path.join(dir, "voice_clone.py"), ...args], { env: { ...process.env, FV_HOME, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }, ...opts });
}

function voiceSetup(ctx) {
  out("\n/feature-video :: preparando a clonagem de voz (uma vez por computador, serve para todos os projetos)");
  out(`  pasta: ${FV_HOME}`);
  if (!voiceScriptsDir(ctx)) {
    out("!! arquivos da clonagem nao encontrados na skill. Atualize a skill (npx skills add morettto/feature-video).");
    return 1;
  }
  const sys = findSystemPython();
  if (!sys) {
    out(`!! Python 3.9+ nao encontrado. Peca permissao ao usuario e rode: node ${fvRef(ctx)} install-system python`);
    return 3;
  }
  out("\n[1/4] Ambiente Python de voz");
  if (!exists(voicePython())) {
    fs.mkdirSync(FV_HOME, { recursive: true });
    if (exists(VOICE_VENV)) fs.rmSync(VOICE_VENV, { recursive: true, force: true });
    const r = sh(sys.cmd, [...sys.args, "-m", "venv", VOICE_VENV]);
    if (r.status !== 0 || !exists(voicePython())) {
      out(`!! nao consegui criar o ambiente (${firstLine(r.stderr || r.stdout)}).${process.platform === "linux" ? " Falta o python3-venv: rode install-system python." : ""}`);
      return 3;
    }
  }
  const pip = (args) => live(voicePython(), ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", ...args]);
  pip(["--upgrade", "pip"]);
  out("\n[2/4] PyTorch (CPU) + librosa (download grande so na 1a vez, ~200 MB a 1 GB)");
  const hasTorch = sh(voicePython(), ["-c", "import torch"]).status === 0;
  if (!hasTorch) {
    // Linux: a roda CPU e bem menor que a padrao (que traz CUDA). Windows/macOS: o PyPI ja e CPU.
    let code = 1;
    if (process.platform === "linux") code = pip(["torch", "--index-url", "https://download.pytorch.org/whl/cpu"]);
    if (code !== 0) code = pip(["torch"]);
    if (code !== 0) {
      out("!! falhou ao instalar o PyTorch. Verifique a internet e rode `voice setup` de novo.");
      return 1;
    }
  }
  if (pip(["numpy", "librosa", "soundfile"]) !== 0) {
    out("!! falhou ao instalar librosa/soundfile. Rode `voice setup` de novo.");
    return 1;
  }
  out("\n[3/4] Modelo do conversor de timbre (OpenVoice V2, MIT, ~130 MB)");
  const code = voicePy(ctx, ["fetch-model"]);
  if (code !== 0) return code;
  const info = voiceCheck(ctx);
  if (!info.deps || !info.model) {
    out(`!! a clonagem ainda nao esta pronta: ${info.depsError ?? "modelo ausente"}`);
    return 1;
  }
  out("\n[4/4] Voz natural (Qwen3-TTS, Apache-2.0: fala o texto com o seu ritmo e entonacao; ~2 GB, so na 1a vez)");
  let natural = false;
  const tv = sh(voicePython(), ["-c", "import torch; print(torch.__version__.split('+')[0])"]);
  const torchVer = tv.status === 0 ? String(tv.stdout).trim() : "";
  const ta = process.platform === "darwin" ? [] : ["--index-url", "https://download.pytorch.org/whl/cpu"]; // tem a versao casada com o torch
  let okDeps = sh(voicePython(), ["-c", "import qwen_tts, torchaudio"]).status === 0;
  if (!okDeps) {
    if (pip([torchVer ? `torchaudio==${torchVer}` : "torchaudio", ...ta]) !== 0) pip(["torchaudio"]);
    okDeps = pip(["qwen-tts"]) === 0 && sh(voicePython(), ["-c", "import qwen_tts, torchaudio"]).status === 0;
  }
  if (okDeps && voicePy(ctx, ["fetch-natural"]) === 0) natural = true;
  if (!natural) out("   !! voz natural indisponivel agora; a skill usa a troca de timbre (mais robotica). Rode `voice setup` de novo depois.");
  writeJson(READY_MARK(), { torch: info.torch, natural, at: new Date().toISOString() });
  out(`\nOK - clonagem de voz pronta (torch ${info.torch}${natural ? ", voz natural ativa" : ""}).`);
  out(info.voices.length ? `Vozes: ${info.voices.map((v) => v.name).join(", ")}` : `Proximo passo: node ${fvRef(ctx)} voice   (grava pelo navegador)`);
  return 0;
}

function needVoiceReady(ctx) {
  const info = voiceQuick();
  if (info.deps && info.model) return true;
  out(`A clonagem de voz ainda nao foi preparada neste computador. Rode uma vez: node ${fvRef(ctx)} voice setup`);
  return false;
}

const CONSENT_TEXT = "a voz e minha ou tenho autorizacao da pessoa para clona-la e usa-la nos videos";

function voiceCreate(ctx, name, files, consentGiven, source) {
  if (!consentGiven) {
    out("Clonar voz exige consentimento. Confirme com o usuario que " + CONSENT_TEXT + " e rode de novo com --consent.");
    return 5;
  }
  const code = voicePy(ctx, ["create", "--name", name, ...files.flatMap((f) => ["--audio", f]), "--consent", CONSENT_TEXT, "--source", source]);
  if (code === 0) {
    setFvConfig({ voiceClone: name });
    out(`\nPronto: os proximos videos ja saem com a voz "${name}". Ouca uma amostra: voice test | trocar: voice`);
  }
  return code;
}

function slugName(s) {
  return String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function openBrowser(url) {
  const [cmd, args] = IS_WIN ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    const r = spawnSync(cmd, args, { stdio: "ignore", windowsHide: true, timeout: 5000 });
    return r.status === 0;
  } catch {
    return false;
  }
}

/** Vozes garantidas (sempre oferecidas). As demais pt-BR entram se o edge-tts confirmar que existem. */
const BUILTIN_VOICES = [
  { id: "pt-BR-AntonioNeural", label: "Antonio", desc: "Masculina · clara e firme (padrão)", gender: "m" },
  { id: "pt-BR-FranciscaNeural", label: "Francisca", desc: "Feminina · calorosa e acolhedora", gender: "f" },
];

/** Lista real das vozes pt-BR do edge-tts (cache de 24 h em FV_HOME). Sem rede: so as garantidas. */
function edgeVoices(ctx, { offline = false } = {}) {
  const cache = path.join(FV_HOME, "edge-voices.json");
  let list = readJson(cache);
  const fresh = list && exists(cache) && Date.now() - fs.statSync(cache).mtimeMs < 24 * 3600_000;
  if (!fresh && !offline) {
    const runner = pythonRunner(ctx.studioDir);
    if (runner) {
      const code =
        "import asyncio,json,edge_tts\n" +
        "v=asyncio.run(edge_tts.list_voices())\n" +
        "print(json.dumps([{'id':x['ShortName'],'gender':x.get('Gender','')} for x in v if x['ShortName'].startswith('pt-BR-')]))";
      const r = sh(runner.cmd, [...runner.args, "-c", code], { env: { ...process.env, ...runner.env }, timeout: 20_000 });
      try {
        const parsed = JSON.parse(firstLine(r.stdout));
        if (Array.isArray(parsed) && parsed.length) {
          list = parsed;
          fs.mkdirSync(FV_HOME, { recursive: true });
          writeJson(cache, list);
        }
      } catch {
        /* sem rede: usa o cache antigo ou so as garantidas */
      }
    }
  }
  const all = [...BUILTIN_VOICES];
  for (const v of Array.isArray(list) ? list : []) {
    if (all.some((x) => x.id === v.id)) continue;
    const name = v.id.replace(/^pt-BR-/, "").replace(/(Multilingual)?Neural$/, "");
    const female = /female/i.test(v.gender);
    all.push({ id: v.id, label: name, desc: `${female ? "Feminina" : "Masculina"}${/Multilingual/.test(v.id) ? " · multilíngue" : ""}`, gender: female ? "f" : "m" });
  }
  return all;
}

/** Mesma lista, sem bloquear: usada pelo seletor no navegador. */
async function edgeVoicesAsync(ctx) {
  const cache = path.join(FV_HOME, "edge-voices.json");
  const fresh = exists(cache) && Date.now() - fs.statSync(cache).mtimeMs < 24 * 3600_000;
  if (!fresh) {
    const runner = pythonRunner(ctx.studioDir);
    if (runner) {
      const code =
        "import asyncio,json,edge_tts\n" +
        "v=asyncio.run(edge_tts.list_voices())\n" +
        "print(json.dumps([{'id':x['ShortName'],'gender':x.get('Gender','')} for x in v if x['ShortName'].startswith('pt-BR-')]))";
      const r = await shAsync(runner.cmd, [...runner.args, "-c", code], { env: { ...process.env, ...runner.env }, timeout: 20_000 });
      try {
        const parsed = JSON.parse(firstLine(r.stdout));
        if (Array.isArray(parsed) && parsed.length) {
          fs.mkdirSync(FV_HOME, { recursive: true });
          writeJson(cache, parsed);
        }
      } catch {
        /* sem rede: so as garantidas */
      }
    }
  }
  return edgeVoices(ctx, { offline: true });
}
const PREVIEW_TEXT = "Olá! Esta é a voz que vai narrar os seus vídeos de demonstração, critério por critério.";

function currentVoice() {
  const cfg = fvConfig();
  if (cfg.voiceClone) return { kind: "clone", id: cfg.voiceClone };
  return { kind: "builtin", id: typeof cfg.voice === "string" && /^pt-BR-[A-Za-z]+Neural$/.test(cfg.voice) ? cfg.voice : BUILTIN_VOICES[0].id };
}

/** Gera (com cache) um MP3 curto da voz pronta ou clonada. Assincrono e com limite de tempo. */
const previewJobs = new Map();
function makePreview(ctx, kind, id) {
  const key = `${kind}:${id}`;
  if (!previewJobs.has(key)) previewJobs.set(key, buildPreview(ctx, kind, id).finally(() => previewJobs.delete(key)));
  return previewJobs.get(key);
}

async function buildPreview(ctx, kind, id) {
  const runner = pythonRunner(ctx.studioDir);
  const media = resolveMedia(ctx.studioDir);
  if (!runner || !media) return { error: `rode antes: node ${fvRef(ctx)} setup` };
  const pyEnv = { ...process.env, ...runner.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" };
  // Mesma biblioteca que o `run tts` usa (testada no teste de fumaca), sem depender do CLI do edge-tts.
  const edgeCode = "import asyncio,sys,edge_tts\nasyncio.run(edge_tts.Communicate(sys.argv[3], sys.argv[1]).save(sys.argv[2]))";
  const edge = (voice, file) => shAsync(runner.cmd, [...runner.args, "-c", edgeCode, voice, file, PREVIEW_TEXT], { env: pyEnv, timeout: 60_000 });
  const ffmpeg = (args) => shAsync(media.ffmpeg, ["-nostdin", "-v", "error", "-y", ...args], { timeout: 60_000 });
  if (kind === "builtin") {
    if (!/^pt-BR-[A-Za-z]+Neural$/.test(id)) return { error: "voz desconhecida" };
    const file = path.join(FV_HOME, "previews", `${id}.mp3`);
    if (exists(file)) return { file };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const r = await edge(id, file);
    return r.status === 0 && exists(file) ? { file } : { error: firstLine(r.stderr) || "o edge-tts falhou" };
  }
  const dir = path.join(FV_HOME, "voices", id);
  const prof = readJson(path.join(dir, "profile.json"));
  if (!prof) return { error: "voz nao encontrada" };
  const natural = voiceQuick().natural;
  const file = path.join(dir, natural ? "preview-natural.mp3" : "preview.mp3");
  if (exists(file)) return { file };
  if (!voiceScriptsDir(ctx) || !exists(voicePython())) return { error: "motor de voz nao instalado" };
  const tmp = path.join(FV_HOME, `tmp-preview-${id}`);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    if (natural) {
      const jobs = path.join(tmp, "jobs.json");
      writeJson(jobs, [{ id: "preview", text: PREVIEW_TEXT, expectSec: Math.round(PREVIEW_TEXT.split(/\s+/).length * 0.4), dst: path.join(tmp, "clone.wav") }]);
      const n = await shAsync(voicePython(), [path.join(voiceScriptsDir(ctx), "voice_clone.py"), "speak", "--name", id, "--jobs", jobs], {
        env: { ...process.env, FV_HOME, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
        timeout: 900_000,
      });
      if (n.status === 0 && exists(path.join(tmp, "clone.wav"))) {
        const c = await ffmpeg(["-i", path.join(tmp, "clone.wav"), "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", file]);
        if (c.status === 0) return { file };
      }
    }
    let r = await edge(prof.baseVoice || BUILTIN_VOICES[0].id, path.join(tmp, "edge.mp3"));
    if (r.status !== 0) return { error: `o edge-tts falhou: ${firstLine(r.stderr)}` };
    r = await ffmpeg(["-i", path.join(tmp, "edge.mp3"), "-ac", "1", "-ar", "22050", path.join(tmp, "edge.wav")]);
    if (r.status !== 0) return { error: "ffmpeg falhou" };
    r = await shAsync(voicePython(), [path.join(voiceScriptsDir(ctx), "voice_clone.py"), "convert", "--name", id, "--src", path.join(tmp, "edge.wav"), "--dst", path.join(tmp, "clone.wav")], {
      env: { ...process.env, FV_HOME, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
      timeout: 300_000,
    });
    if (r.status !== 0) return { error: `a conversao falhou: ${firstLine(r.stderr)}` };
    r = await ffmpeg(["-i", path.join(tmp, "clone.wav"), "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", file]);
    return r.status === 0 ? { file } : { error: "ffmpeg falhou" };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Pagina unica no navegador: ouvir e escolher vozes prontas, as clonadas, ou gravar a propria voz. */
async function voiceStudio(ctx, opts = {}) {
  const http = await import("node:http");
  const dir = voiceScriptsDir(ctx);
  if (!dir || !exists(path.join(dir, "voice_studio.html"))) {
    out("Arquivos do seletor de voz nao encontrados: atualize a skill (npx skills add morettto/feature-video).");
    return 1;
  }
  const page = fs.readFileSync(path.join(dir, "voice_studio.html"));
  let voicesCache = null;
  // Lista real das vozes em segundo plano (sem travar a pagina); ate chegar, mostra as garantidas.
  edgeVoicesAsync(ctx).then((v) => (voicesCache = v)).catch(() => {});
  const setupLog = path.join(FV_HOME, "voice-setup.log");
  const setup = { running: false, error: false };
  const startSetup = () => {
    if (setup.running) return;
    fs.mkdirSync(FV_HOME, { recursive: true });
    fs.writeFileSync(setupLog, "");
    setup.running = true;
    setup.error = false;
    out("\n[voz] preparando o motor de voz em segundo plano (so na 1a vez)...");
    const fd = fs.openSync(setupLog, "a");
    const child = spawn(process.execPath, [path.join(HERE, "fv.mjs"), "voice", "setup", "--project", ctx.projectRoot], { stdio: ["ignore", fd, fd], windowsHide: true });
    child.on("exit", (code) => {
      setup.running = false;
      setup.error = code !== 0;
      out(code === 0 ? "[voz] motor de voz pronto" : `[voz] a preparacao falhou (veja ${setupLog})`);
    });
  };
  const tail = () => {
    try {
      return fs.readFileSync(setupLog, "utf8").split(/\r?\n/).filter(Boolean).slice(-6).join("\n");
    } catch {
      return "";
    }
  };
  const readBody = (req) =>
    new Promise((resolve) => {
      const parts = [];
      req.on("data", (c) => parts.push(c));
      req.on("end", () => resolve(Buffer.concat(parts)));
    });

  return await new Promise((resolve) => {
    let idle = null;
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const json = (status, data) => {
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(data));
      };
      try {
        if (req.method === "GET" && url.pathname === "/") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          return res.end(page);
        }
        if (req.method === "GET" && url.pathname === "/state") {
          const info = voiceQuick();
          const clones = (info.voices ?? []).map((v) => ({
            id: v.name,
            label: v.name,
            desc: `Voz clonada · ${v.speechSeconds}s de fala · qualidade ${v.quality}`,
          }));
          return json(200, {
            current: currentVoice(),
            builtins: voicesCache ?? BUILTIN_VOICES,
            clones,
            cloneReady: !!(info.deps && info.model),
            setup: { running: setup.running, error: setup.error, tail: setup.running || setup.error ? tail() : "" },
            suggestName: opts.name ?? "",
          });
        }
        if (req.method === "GET" && url.pathname === "/preview") {
          const p = await makePreview(ctx, url.searchParams.get("kind") === "clone" ? "clone" : "builtin", url.searchParams.get("id") ?? "");
          if (!p.file) return json(500, { ok: false, error: p.error });
          res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "no-store" });
          return res.end(fs.readFileSync(p.file));
        }
        if (req.method === "POST" && url.pathname === "/use") {
          const { kind, id } = JSON.parse(String(await readBody(req)) || "{}");
          if (kind === "builtin" && (voicesCache ?? BUILTIN_VOICES).some((v) => v.id === id)) setFvConfig({ voice: id, voiceClone: null });
          else if (kind === "clone" && exists(path.join(FV_HOME, "voices", slugName(id), "profile.json"))) setFvConfig({ voiceClone: slugName(id) });
          else return json(400, { ok: false, error: "voz invalida" });
          out(`[voz] voz dos videos: ${kind === "clone" ? `clonada "${id}"` : id}`);
          return json(200, { ok: true });
        }
        if (req.method === "POST" && url.pathname === "/prepare") {
          startSetup();
          return json(200, { ok: true });
        }
        if (req.method === "POST" && url.pathname === "/remove") {
          const { id } = JSON.parse(String(await readBody(req)) || "{}");
          const v = slugName(id);
          if (!v || !exists(path.join(FV_HOME, "voices", v))) return json(400, { ok: false, error: "voz invalida" });
          fs.rmSync(path.join(FV_HOME, "voices", v), { recursive: true, force: true });
          if (fvConfig().voiceClone === v) setFvConfig({ voiceClone: null });
          out(`[voz] voz "${v}" removida`);
          return json(200, { ok: true });
        }
        if (req.method === "POST" && url.pathname === "/upload") {
          const voice = slugName(url.searchParams.get("name"));
          if (!voice) return json(400, { ok: false, error: "nome invalido" });
          if (url.searchParams.get("consent") !== "1") return json(400, { ok: false, error: "falta a autorizacao" });
          const info = voiceQuick();
          if (!info.deps || !info.model) return json(409, { ok: false, error: "o motor de voz ainda esta sendo preparado" });
          const body = await readBody(req);
          const recDir = path.join(FV_HOME, "recordings");
          fs.mkdirSync(recDir, { recursive: true });
          const file = path.join(recDir, `${voice}-${Date.now()}.wav`);
          fs.writeFileSync(file, body);
          out(`\n[voz] gravacao recebida (${(body.length / 1024 / 1024).toFixed(1)} MB). Clonando...`);
          const r = await shAsync(
            voicePython(),
            [path.join(voiceScriptsDir(ctx), "voice_clone.py"), "create", "--name", voice, "--audio", file, "--consent", CONSENT_TEXT, "--source", "gravacao no navegador"],
            { env: { ...process.env, FV_HOME, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }, timeout: 600_000 },
          );
          for (const line of `${r.stdout}${r.stderr}`.split(/\r?\n/)) if (line.startsWith("[voz]")) out(line);
          const code = r.status;
          if (code === 0) {
            setFvConfig({ voiceClone: voice });
            out(`[voz] pronto: os proximos videos ja saem com a voz "${voice}".`);
          }
          if (code !== 0) return json(500, { ok: false, error: "a clonagem falhou; veja o terminal" });
          return json(200, { ok: true, name: voice });
        }
        if (req.method === "POST" && url.pathname === "/done") {
          json(200, { ok: true });
          return setTimeout(() => server.close(() => resolve(0)), 300);
        }
        res.writeHead(404);
        res.end();
      } catch (err) {
        json(500, { ok: false, error: String(err?.message ?? err) });
      } finally {
        clearTimeout(idle);
        idle = setTimeout(() => server.close(() => resolve(0)), 30 * 60_000); // fecha sozinho apos 30 min parado
      }
    });
    server.listen(Number(opts.port ?? 0), "127.0.0.1", () => {
      const url = `http://localhost:${server.address().port}/${opts.record ? "#gravar" : ""}`;
      out("\n/feature-video :: voz dos videos");
      out(`  Abra no navegador: ${url}`);
      out("  Ouça e escolha uma voz pronta, ou grave a sua. Clique em \"Concluir\" para fechar (este comando termina junto).");
      if (!opts.noOpen) openBrowser(url);
    });
  });
}

function voiceStatus(ctx) {
  const info = voiceQuick();
  const cur = currentVoice();
  const builtin = edgeVoices(ctx, { offline: true }).find((v) => v.id === cur.id);
  out("\n/feature-video :: voz");
  out(`  voz dos videos     : ${cur.kind === "clone" ? `clonada "${cur.id}"` : `${builtin?.label ?? cur.id} (${cur.id})`}`);
  out(`  vozes prontas      : ${edgeVoices(ctx, { offline: true }).map((v) => v.label.toLowerCase()).join(", ")}`);
  out(`  vozes clonadas     : ${info.voices?.length ? info.voices.map((v) => v.name).join(", ") : "nenhuma"}`);
  out(`  motor de clonagem  : ${info.deps && info.model ? `pronto (torch ${info.torch})` : "nao instalado (instala sozinho ao gravar a 1a voz)"}`);
  out(`\n  Escolher ou gravar: node ${fvRef(ctx)} voice   (abre no navegador)`);
  return 0;
}

async function voiceCommand(ctx, rest, opts) {
  const [sub, ...args] = rest;
  const flag = (n) => opts.passthrough.includes(n);
  switch (sub) {
    case undefined:
    case "choose":
    case "escolher":
    case "ui":
      return voiceStudio(ctx, { noOpen: flag("--no-open"), port: opts.port });
    case "record":
    case "gravar":
      return voiceStudio(ctx, { record: true, name: slugName(opts.name ?? args[0]), noOpen: flag("--no-open"), port: opts.port });
    case "status":
    case "list":
      return voiceStatus(ctx);
    case "setup":
    case "install":
      return voiceSetup(ctx);
    case "clone": {
      if (!needVoiceReady(ctx)) return 2;
      const files = args.map((f) => path.resolve(f));
      const missing = files.filter((f) => !exists(f));
      if (!files.length || missing.length) {
        out(missing.length ? `Arquivo nao encontrado: ${missing.join(", ")}` : "Uso: voice clone <audio.(wav|mp3|m4a|ogg)> --name <nome> --consent");
        return 1;
      }
      const name = slugName(opts.name ?? path.basename(files[0], path.extname(files[0])));
      const media = resolveMedia(ctx.studioDir);
      const wavs = files.map((f, i) => {
        if (/\.(wav|flac)$/i.test(f) || !media) return f;
        const w = path.join(FV_HOME, "recordings", `${name}-${Date.now()}-${i}.wav`);
        fs.mkdirSync(path.dirname(w), { recursive: true });
        return sh(media.ffmpeg, ["-v", "error", "-y", "-i", f, "-ac", "1", "-ar", "22050", w]).status === 0 ? w : f;
      });
      return voiceCreate(ctx, name, wavs, flag("--consent"), `arquivo ${path.basename(files[0])}`);
    }
    case "use":
    case "usar": {
      const want = String(args[0] ?? "").toLowerCase();
      // Lista local primeiro (instantaneo); so consulta a internet se o nome nao for conhecido.
      const builtin =
        edgeVoices(ctx, { offline: true }).find((v) => v.id.toLowerCase() === want || v.label.toLowerCase() === want) ??
        (exists(path.join(FV_HOME, "voices", slugName(want), "profile.json"))
          ? undefined
          : edgeVoices(ctx).find((v) => v.id.toLowerCase() === want || v.label.toLowerCase() === want));
      if (!want || ["off", "none", "edge", "padrao"].includes(want)) {
        setFvConfig({ voiceClone: null, voice: null });
        out("Voz dos videos: Antonio (padrao).");
        return 0;
      }
      if (builtin) {
        setFvConfig({ voice: builtin.id, voiceClone: null });
        out(`Voz dos videos: ${builtin.label} (${builtin.id}).`);
        return 0;
      }
      const v = slugName(want);
      if (!exists(path.join(FV_HOME, "voices", v, "profile.json"))) {
        const info = voiceQuick();
        out(`A voz "${want}" nao existe. Prontas: ${edgeVoices(ctx).map((x) => x.label.toLowerCase()).join(", ")}. Clonadas: ${(info.voices ?? []).map((x) => x.name).join(", ") || "nenhuma"}.`);
        return 1;
      }
      setFvConfig({ voiceClone: v });
      out(`Voz dos videos: clonada "${v}".`);
      return 0;
    }
    case "test":
    case "preview": {
      const named = args[0] ? edgeVoices(ctx, { offline: true }).find((v) => v.label.toLowerCase() === args[0].toLowerCase()) : null;
      const cur = named ? { kind: "builtin", id: named.id } : args[0] ? { kind: "clone", id: slugName(args[0]) } : currentVoice();
      const p = await makePreview(ctx, cur.kind, cur.id);
      if (!p.file) {
        out(`!! nao consegui gerar a amostra: ${p.error}`);
        return 1;
      }
      const dest = path.join(ctx.studioDir, "out", `voz-${cur.kind === "clone" ? cur.id : cur.id.replace(/^pt-BR-/, "").replace(/(Multilingual)?Neural$/, "").toLowerCase()}.mp3`);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(p.file, dest);
      out(`Ouca a amostra: ${dest}`);
      return 0;
    }
    case "remove":
    case "delete": {
      const v = slugName(args[0]);
      if (!v || !exists(path.join(FV_HOME, "voices", v))) {
        out(`A voz "${args[0] ?? ""}" nao existe.`);
        return 1;
      }
      fs.rmSync(path.join(FV_HOME, "voices", v), { recursive: true, force: true });
      if (fvConfig().voiceClone === v) setFvConfig({ voiceClone: null });
      out(`Voz "${v}" removida.`);
      return 0;
    }
    default:
      out("Uso: voice            abre o seletor no navegador (ouvir, escolher, gravar a sua voz)");
      out("     voice use <antonio|francisca|thalita|nome-clonado|off>");
      out("     voice status | test [voz] | clone <audio> --name <nome> --consent | remove <nome> | setup");
      return 1;
  }
}

/* ------------------------------------------------------------------ */
/* main                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const [cmd, ...rest] = opts._;
  const ctx = detectContext(opts);
  switch (cmd) {
    case "doctor":
    case "check":
      return doctor(ctx, opts);
    case "setup":
    case "install":
    case "update":
      return setup(ctx, opts);
    case "install-system":
      return installSystem(ctx, rest[0]);
    case "run":
      return run(ctx, rest[0], [...rest.slice(1), ...opts.passthrough], opts);
    case "demo": {
      const demo = path.join(HERE, "demo_project.mjs");
      if (!exists(demo)) {
        out("demo_project.mjs nao encontrado.");
        return 1;
      }
      const mod = await import(pathToFileURL(demo).href);
      return mod.createDemoProject(rest[0] ?? "feature-video-demo", path.dirname(HERE));
    }
    case "go": {
      // Faz o que faltar, na ordem: setup -> smoke (1a vez) -> video completo.
      let status = summarize(collectChecks(ctx, { quick: true }));
      if (status !== "READY") {
        const code = setup(ctx, opts);
        if (code === 3) return code; // falta algo do sistema: o doctor ja disse o que pedir ao usuario
        status = summarize(collectChecks(ctx));
        if (status !== "READY") return code || 2;
      }
      const fvs = path.join(ctx.studioDir, "scripts", "fv.mjs");
      if (!loadState(ctx).smokePassedAt) {
        out("\n━━ Teste de fumaca (so na 1a vez) ━━");
        const code = run(ctx, "smoke", [], opts);
        if (code !== 0) return code;
      }
      const hasStory = exists(path.join(ctx.studioDir, "tmp", "storyboard.json"));
      const hasRec = exists(path.join(ctx.studioDir, "tmp", "record_feature.ts"));
      if (!hasStory || !hasRec) {
        out("\nESTUDIO PRONTO. Falta so o roteiro deste video:");
        if (!hasStory) out("  - .feature-video-studio/tmp/storyboard.json   (cenas + narracao, ver references/storyboard-schema.md)");
        if (!hasRec) out("  - .feature-video-studio/tmp/record_feature.ts (uma recordScene por criterio, ver SKILL.md)");
        out(`Depois: node ${path.relative(ctx.projectRoot, fvs) || fvs} run all`);
        return 0;
      }
      return await run(ctx, "all", opts.passthrough, opts);
    }
    case "voice":
    case "voz":
      return voiceCommand(ctx, rest, opts);
    case "info": {
      const state = loadState(ctx);
      out(JSON.stringify({ ...ctx, templateVersion: templateVersion(ctx), studioVersion: studioVersion(ctx), state: { ...state, files: undefined } }, null, 2));
      return 0;
    }
    default:
      out("/feature-video - video narrado que comprova os criterios de aceite\n");
      out("  go                 faz tudo: prepara o ambiente e gera o video");
      out("  doctor             diagnostico e proximo passo");
      out("  setup              instala/atualiza o estudio do projeto");
      out("  run all            gera o video (tts, gravacao, sync, render)");
      out("  run <etapa>        tts | record | prints | sync | typecheck | render | studio | smoke | clean");
      out("  voice              voz clonada: setup | record | clone <audio> | use <nome|off> | test | remove");
      out("  demo <pasta>       cria um projeto de exemplo para experimentar");
      out("\nOpcoes: --project <pasta>");
      return cmd ? 1 : 0;
  }
}

main().then(
  (code) => process.exit(code ?? 0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
