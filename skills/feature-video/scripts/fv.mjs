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
 *   node fv.mjs run all                  video inteiro: narracao + gravacao em paralelo, depois prints + (sync -> render)
 *   node fv.mjs run <tts|record|prints|sync|render|typecheck|test|smoke|clean> [-- args]
 *   node fv.mjs voice [setup|record|clone|use|status|test|remove]
 *                                        voz dos videos; a do usuario e clonada 100% local (OmniVoice, conferida)
 *   node fv.mjs demo <pasta>             cria um projeto de exemplo (git + feature) para testar a skill
 *   node fv.mjs info                     caminhos e estado (JSON)
 *
 * Opcoes: --project <pasta> (padrao: raiz git do diretorio atual), --json
 *
 * Variaveis uteis: FV_CHROMIUM_EXECUTABLE, FV_BROWSER_CHANNEL, FV_FFMPEG, FV_SKIP_BROWSER_DOWNLOAD=1,
 * PLAYWRIGHT_BROWSERS_PATH.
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
const PYFIX_SRC = "import platform as _p\ndef _no_wmi(*_a):  # /feature-video: WMI lenta travava import torch por ~80s\n    raise OSError('WMI desligada')\n_p._wmi_query = _no_wmi\n";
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
const SKIP_COPY = new Set(["node_modules", ".venv", ".pydeps", "tmp", "out", "__pycache__"]);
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
  const { timeout = 120_000, input, ...rest } = opts;
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let done = false;
    const child = spawn(cmd, args, { windowsHide: true, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"], ...rest });
    if (input) child.stdin.end(input);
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

/** Igual a live(), sem bloquear: permite narrar e gravar ao mesmo tempo. */
function liveAsync(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const useShell = opts.shell ?? false;
    const child = useShell
      ? spawn([cmd, ...args.map(quote)].join(" "), { stdio: "inherit", windowsHide: true, ...opts, shell: true })
      : spawn(cmd, args, { stdio: "inherit", windowsHide: true, ...opts });
    const timer =
      opts.limitMin &&
      setTimeout(() => {
        out(`\n[erro] passou de ${opts.limitMin} min e foi interrompido: isso nao e normal, algo travou. Leia a ultima mensagem acima e corrija a causa; nao troque de ferramenta. (FV_STEP_LIMIT_MIN muda o limite)`);
        if (IS_WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
        else child.kill("SIGTERM"); // o tsx repassa ao processo da etapa
      }, opts.limitMin * 60_000);
    child.on("error", (e) => {
      clearTimeout(timer);
      out(`   ! falhou ao iniciar ${cmd}: ${e.message}`);
      resolve(1);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });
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

/** Pastas de pacotes do Python do estudio (.venv ou .pydeps). */
function sitePackages(studioDir) {
  const lib = path.join(studioDir, ".venv", "lib");
  const posix = !IS_WIN && exists(lib) ? fs.readdirSync(lib).map((n) => path.join(lib, n, "site-packages")) : [];
  return [path.join(studioDir, ".venv", "Lib", "site-packages"), ...posix, path.join(studioDir, ".pydeps")];
}

/** Faz uma montagem minima com os mesmos filtros e codec do render: existir nao basta, ha FFmpeg sem x264. */
const mediaTested = new Set(); // so os aprovados: o setup pode consertar o que falhou
function mediaWorks(ffmpeg) {
  if (mediaTested.has(ffmpeg)) return true;
  const graph = "[0:v]format=yuv420p,loop=-1:1:0,settb=1/30,setpts=N,crop=32:32:0:0,split[a][b];[a]fps=30,tpad=stop=-1:stop_mode=clone[c];[c][b]xstack=inputs=2:layout=0_0|32_0[d];[1:v]format=yuva420p[e];[d][e]overlay=0:0,drawbox=w=2:h=2:t=fill[v]";
  const args = ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=s=64x64:r=30:d=0.1", "-f", "lavfi", "-i", "color=s=16x16:r=30:d=0.1", "-filter_complex", graph, "-map", "[v]", "-frames:v", "3", "-c:v", "libx264", "-bsf:v", "setts=duration=1/(30*TB)", "-f", "null", "-"];
  if (sh(ffmpeg, args, { timeout: 30_000 }).status !== 0) return false;
  mediaTested.add(ffmpeg);
  return true;
}

/**
 * O FFmpeg do video: FV_FFMPEG, o completo que o setup instala no estudio (imageio-ffmpeg) ou o do sistema, o
 * primeiro que de fato monta um video. Sem nenhum, nada roda: nao existe motor alternativo (era o que levava horas).
 */
function resolveMedia(studioDir) {
  const found = process.env.FV_FFMPEG ? [{ ffmpeg: process.env.FV_FFMPEG, source: "FV_FFMPEG" }] : [];
  for (const site of sitePackages(studioDir)) {
    const dir = path.join(site, "imageio_ffmpeg", "binaries");
    const name = exists(dir) && fs.readdirSync(dir).find((n) => n.startsWith("ffmpeg-"));
    if (name) found.push({ ffmpeg: path.join(dir, name), source: "do estudio" });
  }
  found.push({ ffmpeg: "ffmpeg", source: "do sistema" });
  return found.find((m) => mediaWorks(m.ffmpeg)) ?? null;
}

function chromiumLaunchTest(ctx) {
  const script =
    "const { chromium } = require('playwright');" +
    "chromium.launch({ headless: true, executablePath: process.env.FV_CHROMIUM_EXECUTABLE || undefined, channel: process.env.FV_BROWSER_CHANNEL || undefined })" +
    ".then(async (b) => { const v = b.version(); try { const c = await b.newContext(); await (await c.newPage()).close(); await c.close(); } finally { await b.close(); } console.log(v); })" +
    ".catch((e) => { console.error(String(e && e.message || e)); process.exit(1); });";
  const r = sh(process.execPath, ["-e", script], { cwd: ctx.studioDir, timeout: 90_000 });
  const err = `${r.stderr ?? ""}`;
  const missingLibs = /missing (dependencies|libraries)|shared libraries|install-deps|Host system is missing/i.test(err);
  const error = firstLine(err);
  return { ok: r.status === 0, version: firstLine(r.stdout), error, missingLibs };
}

/* ------------------------------------------------------------------ */
/* doctor                                                              */
/* ------------------------------------------------------------------ */

const hasNodeModules = (ctx) => ["tsx", "playwright"].every((n) => exists(path.join(ctx.studioDir, "node_modules", n, "package.json")));

function collectChecks(ctx, { quick = false } = {}) {
  const checks = [];
  const add = (key, ok, label, detail, level = ok ? "ok" : "setup", fix = "") => checks.push({ key, ok, label, detail, level, fix });
  const tVer = templateVersion(ctx);
  const sVer = studioVersion(ctx);
  const nm = nodeMajor();

  add("node", nm >= MIN_NODE, "Node.js", process.version, nm >= MIN_NODE ? "ok" : "system", "instale o Node.js 20+ (https://nodejs.org)");
  if (!exists(ctx.studioDir) || !sVer) {
    add("studio", false, "Estudio do projeto", `primeira execucao: ${ctx.studioDir} ainda nao existe`);
  } else if (tVer && sVer !== tVer) {
    add("studio", false, "Estudio do projeto", `v${sVer} instalada, skill traz v${tVer} (atualizar)`);
  } else if (changedScripts(ctx).length) {
    add("studio", false, "Estudio do projeto", `scripts diferentes dos da skill: ${changedScripts(ctx).join(", ")} (restaurar)`);
  } else {
    add("studio", true, "Estudio do projeto", `v${sVer}`);
  }
  const hasModules = hasNodeModules(ctx);
  add("npm", hasModules, "Dependencias npm", hasModules ? "instaladas" : "faltando");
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
  const media = resolveMedia(ctx.studioDir);
  // com o Python pronto e sem FFmpeg, este sistema nao tem o binario pronto do pacote: so instalando no sistema
  add("ffmpeg", !!media, "FFmpeg", media ? `${media.source}, montagem testada` : "faltando ou incompleto (sem x264 ou filtros)", media ? "ok" : edge && loadState(ctx).ffmpegTried ? "system" : "setup", "instale o FFmpeg do sistema (ex.: apk add ffmpeg, pkg install ffmpeg)");
  if (hasModules && !quick) {
    const t = chromiumLaunchTest(ctx);
    if (t.ok) add("chromium", true, "Chromium (Playwright)", t.version);
    else if (t.missingLibs && process.platform === "linux") add("chromium", false, "Chromium (Playwright)", "faltam bibliotecas do Linux", "system", "node <FV> install-system chromium-deps");
    else add("chromium", false, "Chromium (Playwright)", t.error || "nao instalado");
  } else if (!hasModules) {
    add("chromium", false, "Chromium (Playwright)", "depois das dependencias npm");
  }
  const vq = voiceQuick();
  const cur = currentVoice();
  add(
    "voice",
    voiceChosen() && (cur.kind !== "clone" || vq.ready),
    "Voz da narracao",
    !voiceChosen() ? "ainda nao escolhida (pergunte ao usuario)" : cur.kind === "clone" && !vq.ready ? `${voiceLabel(cur)} (motor da voz nao pronto)` : voiceLabel(cur),
    "optional",
    "node <FV> voice   (escolher, gravar a propria voz ou terminar a preparacao)",
  );
  const gi = path.join(ctx.projectRoot, ".gitignore");
  if (exists(gi)) {
    const lines = fs.readFileSync(gi, "utf8").split(/\r?\n/);
    const okGi = GITIGNORE_LINES.every((l) => lines.includes(l));
    add("gitignore", okGi, ".gitignore do projeto", okGi ? "ok" : "faltam as linhas do estudio", okGi ? "ok" : "setup");
  }
  return checks;
}

function summarize(checks) {
  if (checks.some((c) => !c.ok && c.level === "system")) return "NEEDS_SYSTEM";
  if (checks.some((c) => !c.ok && c.level === "setup")) return "NEEDS_SETUP";
  return "READY";
}

function fvRef(ctx) {
  const abs = path.join(ctx.skillDir ?? path.resolve(HERE, ".."), "scripts", "fv.mjs");
  const rel = path.relative(process.cwd(), abs);
  return rel && !rel.startsWith("..") ? rel : quote(abs);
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
      ? checks.find((c) => c.key === "voice" && !c.ok)
        ? "perguntar ao usuario qual voz usar (ver SKILL.md, Passo 1)"
        : "tudo pronto: siga o protocolo da skill"
      : status === "NEEDS_SYSTEM"
        ? sys[0] === "ffmpeg"
          ? "pedir permissao ao usuario e instalar o FFmpeg do sistema"
          : `pedir permissao ao usuario e rodar: node ${fv} install-system ${sys.includes("python") ? "python" : "chromium-deps"}`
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
/** Scripts do estudio diferentes dos da skill (versao antiga ou editados): trocariam o motor do video sem aviso. */
function changedScripts(ctx) {
  if (!ctx.templateDir) return [];
  const files = listTemplateFiles(ctx.templateDir).map((rel) => [rel, path.join(ctx.templateDir, rel)]);
  files.push([path.join("scripts", "fv.mjs"), path.join(ctx.skillDir, "scripts", "fv.mjs")]);
  const same = (a, b) => exists(a) && sha(fs.readFileSync(a)) === sha(fs.readFileSync(b));
  return files.filter(([rel, src]) => MANAGED_FILE.test(rel.split(path.sep).join("/")) && !same(path.join(ctx.studioDir, rel), src)).map(([rel]) => rel);
}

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
  // arquivos de versoes antigas que nao existem mais: some o que a skill escreveu, guarda ao lado o que foi editado
  for (const key of Object.keys(prev).filter((k) => !(k in next))) {
    const dest = path.join(ctx.studioDir, key);
    if (!exists(dest)) continue;
    if (key === "src/manifest.json" || MANAGED_FILE.test(key) || sha(fs.readFileSync(dest)) === prev[key]) fs.rmSync(dest);
    else {
      fs.renameSync(dest, `${dest}.fv-old`);
      conflicts.push(`${key}.fv-old`);
    }
  }
  for (const d of ["public/assets/clips", "public/assets/audio", "tmp/clips"]) fs.rmSync(path.join(ctx.studioDir, d), { recursive: true, force: true });
  for (const d of ["src/components", "public/assets", "public"]) {
    const dir = path.join(ctx.studioDir, d);
    if (exists(dir) && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
  }
  for (const d of ["tmp/raw", "tmp/audio", "out"]) fs.mkdirSync(path.join(ctx.studioDir, d), { recursive: true });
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

async function npmInstall(ctx, state) {
  const lock = path.join(ctx.studioDir, "package-lock.json");
  const lockHash = exists(lock) ? sha(fs.readFileSync(lock)) : null;
  if (hasNodeModules(ctx) && state.lockHash && state.lockHash === lockHash) {
    out("   dependencias npm ja instaladas");
    return { ok: true, lockHash };
  }
  const args = [lockHash ? "ci" : "install", "--no-audit", "--no-fund", "--loglevel=error"];
  const code = await liveAsync("npm", args, { cwd: ctx.studioDir, shell: true });
  return { ok: code === 0, lockHash };
}

const PY_PACKAGES = ["edge-tts", "imageio-ffmpeg"]; // voz gratuita + FFmpeg completo

async function ensurePython(ctx) {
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
    const code = await liveAsync(vpy, ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", "--upgrade", ...PY_PACKAGES]);
    // pacote instalado com o binario estragado (download cortado, antivirus): o pip acha que esta tudo certo
    if (code === 0 && !resolveMedia(studio)) await liveAsync(vpy, ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", "--force-reinstall", "--no-deps", "imageio-ffmpeg"]);
    if (code === 0 && edgeTtsVersion({ cmd: vpy, args: [], env: {} })) return { ok: true, mode: "venv" };
  }
  // Alternativa 1: pip do sistema instalando numa pasta local (sem venv)
  const pydeps = path.join(studio, ".pydeps");
  const pipCode = await liveAsync(sys.cmd, [...sys.args, "-m", "pip", "install", "--disable-pip-version-check", "--quiet", "--upgrade", "--target", pydeps, ...PY_PACKAGES]);
  if (pipCode === 0 && edgeTtsVersion({ cmd: sys.cmd, args: sys.args, env: { PYTHONPATH: withPyPath(pydeps) } })) return { ok: true, mode: "pydeps" };
  // Alternativa 2: uv (se existir)
  if (sh("uv", ["--version"]).status === 0) {
    live("uv", ["venv", venvDir, "--python", sys.executable], { cwd: studio });
    live("uv", ["pip", "install", "--python", vpy, ...PY_PACKAGES], { cwd: studio });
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
    const code = live(process.execPath, [cli, "install", "--only-shell", "chromium"], { cwd: ctx.studioDir });
    if (code !== 0) out("   ! download do Chromium falhou (veja a mensagem acima)");
  }
  const t = chromiumLaunchTest(ctx);
  if (t.ok) return { ok: true, detail: t.version };
  if (t.missingLibs && process.platform === "linux") return { ok: false, system: "chromium-deps", detail: t.error };
  return { ok: false, detail: t.error };
}

async function setup(ctx, opts) {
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
  const step = (n, title) => out(`\n[${n}/3] ${title}`);

  step(1, "Estudio .feature-video-studio/");
  fs.mkdirSync(ctx.studioDir, { recursive: true });
  const synced = syncTemplate(ctx);
  saveState(ctx, { skillDir: ctx.skillDir, files: synced.files });
  out(`   ${synced.written} arquivo(s) copiado(s)/atualizado(s)`);
  if (synced.conflicts.length) out(`   ! arquivos que voce personalizou foram mantidos; versao nova ao lado (.fv-new): ${synced.conflicts.join(", ")}`);
  if (ensureGitignore(ctx)) out("   .gitignore do projeto atualizado");

  step(2, "Dependencias, ao mesmo tempo: npm (Playwright, TypeScript) e Python (edge-tts, FFmpeg)");
  const [npmRes, py] = await Promise.all([npmInstall(ctx, loadState(ctx)), ensurePython(ctx)]);
  out(py.ok ? `   edge-tts pronto (${py.mode})` : `   !! ${py.detail}`);
  const media = resolveMedia(ctx.studioDir);
  out(media ? `   FFmpeg ${media.source}` : "   !! FFmpeg nao encontrado");
  if (!npmRes.ok) {
    out("\n!! npm falhou. Verifique a internet/proxy do npm e rode o setup de novo.");
    return 1;
  }
  saveState(ctx, { lockHash: npmRes.lockHash, ffmpegTried: py.ok });

  step(3, "Chromium do Playwright (gravacao e render)");
  const chromium = ensureChromium(ctx);
  out(chromium.ok ? `   ok (${chromium.detail})` : `   !! ${chromium.detail}`);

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
  return media ? { FV_FFMPEG: media.ffmpeg } : {};
}

const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Confere o storyboard ANTES da narracao/gravacao (falha rapido, sem gastar minutos): campos basicos,
 * abertura com antes e depois, cobertura e apresentacao dos criterios, tamanho das falas e trechos por "|" com pontuacao antes do "|".
 * A sincronia fina (beats, provas, silencio) e conferida no `run sync`.
 */
function storyboardProblems(sb) {
  if (!sb || typeof sb !== "object") return ["storyboard.json invalido ou ausente"];
  const problems = [];
  for (const key of ["featureTitle", "featureSubtitle", "appUrl", "before", "after", "changesSummary", "acceptanceCriteria", "scenes"]) {
    if (sb[key] === undefined) problems.push(`falta o campo "${key}"`);
  }
  if (!Array.isArray(sb.scenes) || !sb.scenes.length) return [...problems, "sem cenas"];
  const criteria = new Set((sb.acceptanceCriteria ?? []).map((c) => c.id));
  const ids = new Set();
  const presented = new Set();
  if (sb.scenes[0]?.type !== "intro") problems.push("a primeira cena precisa ser a abertura (type intro)");
  for (const s of sb.scenes) {
    if (!s || !s.id) { problems.push("cena sem id"); continue; }
    if (ids.has(s.id)) problems.push(`id de cena duplicado: ${s.id}`);
    ids.add(s.id);
    if (!["intro", "demo", "outro"].includes(s.type)) problems.push(`${s.id}: type invalido "${s.type}"`);
    if (s.criterionId && !criteria.has(s.criterionId)) problems.push(`${s.id}: criterionId "${s.criterionId}" nao existe em acceptanceCriteria`);
    if (s.type === "demo" && !s.criterionId) problems.push(`${s.id}: cena demo precisa de criterionId`);
    const count = (t) => String(t ?? "").split(/[\s|]+/).filter(Boolean).length;
    const size = (what, n, min, max, hint) => {
      if (n < min || n > max) problems.push(`${s.id}: ${what} com ${n} palavras (de ${min} a ${max}): ${hint}`);
    };
    if (s.type === "intro") size("abertura", count(s.narration), 25, 90, "resuma como era antes, como ficou e o objetivo da mudanca");
    if (s.type === "demo") size("narracao", count(s.narration), 8, 80, "diga onde clicar, o que digitar e o que acontece; se passar disso, divida em duas cenas");
    if (s.type === "outro") size("encerramento", count(s.narration), 5, 45, "feche em uma ou duas frases");
    if (s.type === "demo" && !presented.has(s.criterionId)) {
      presented.add(s.criterionId);
      size('apresentacao do criterio (campo "opening")', count(s.opening), 12, 50, "explique o que vai ser validado, o que deve (ou nao deve mais) acontecer e por qual regra");
      if (s.opening && !/[.!?…]$/.test(String(s.opening).trim())) problems.push(`${s.id}: "opening" precisa terminar em ponto`);
    } else if (s.opening) problems.push(`${s.id}: "opening" so vale na primeira cena demo de cada criterio`);
    if (s.type === "demo") {
      const phrases = String(s.narration ?? "").split("|").map((x) => x.trim()).filter(Boolean);
      if (phrases.length < 2) problems.push(`${s.id}: narracao sem "|": divida em trechos (cada "|" vira um rec.beat())`);
      phrases.forEach((ph, i) => {
        if (count(ph) > 30) problems.push(`${s.id}: trecho ${i + 1} com ${count(ph)} palavras (maximo 30): divida com "|" + rec.beat()`);
      });
      phrases.slice(0, -1).forEach((ph, i) => {
        if (!/[.,:;!?…]$/.test(ph)) problems.push(`${s.id}: trecho ${i + 1} "...${ph.slice(-30)}" acaba sem pontuacao: ponha o "|" depois de virgula ou ponto`);
      });
    }
  }
  for (const c of sb.acceptanceCriteria ?? []) {
    if (!sb.scenes.some((s) => s.type === "demo" && s.criterionId === c.id)) problems.push(`criterio ${c.id} ("${c.label}") sem cena demo`);
  }
  // intro/outro nas pontas e apenas recomendado (o sync avisa, nao bloqueia: o teste de fumaca usa so intro + demo).
  return problems;
}

/**
 * Narracao. Pode ser iniciada em segundo plano assim que o storyboard existe (`run tts`): ela anda
 * enquanto o agente escreve o script de gravacao. O `run all` espera essa execucao e reaproveita o cache.
 */
async function runTts(ctx, extra) {
  const lock = path.join(ctx.studioDir, "tmp", "tts.lock");
  const other = Number(readJson(lock)?.pid);
  if (other && other !== process.pid && pidAlive(other)) {
    out("[tts] a narracao ja esta sendo gerada em segundo plano: aguardando terminar (sem gerar duas vezes)...");
    while (exists(lock) && pidAlive(other)) await new Promise((r) => setTimeout(r, 2000));
  }
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  writeJson(lock, { pid: process.pid, at: new Date().toISOString() });
  try {
    return await runTtsNow(ctx, extra);
  } finally {
    if (readJson(lock)?.pid === process.pid) fs.rmSync(lock, { force: true });
  }
}

async function runTtsNow(ctx, extra) {
  const sbProblems = storyboardProblems(readJson(path.join(ctx.studioDir, "tmp", "storyboard.json")));
  if (sbProblems.length) {
    out("[tts] ERRO no storyboard (corrija tmp/storyboard.json):");
    for (const p of sbProblems) out(`  - ${p}`);
    return 1;
  }
  const runner = pythonRunner(ctx.studioDir);
  if (!runner || !edgeTtsVersion(runner)) {
    out("[tts] edge-tts nao esta pronto neste projeto. Rode o setup (node <skill>/scripts/fv.mjs setup).");
    return 2;
  }
  const code = await liveAsync(runner.cmd, [...runner.args, path.join(ctx.studioDir, "scripts", "generate_tts.py"), ...extra], {
    cwd: ctx.studioDir,
    env: {
      ...process.env,
      ...runner.env,
      ...mediaEnv(ctx),
      FV_HOME,
      ...(voiceQuick().deps ? { FV_VOICE_PYTHON: voicePython(), FV_VOICE_ENGINE: voiceQuick().engine } : {}),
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
  for (const d of ["tmp/raw", "tmp/audio", "tmp/render", "out"]) {
    const dir = path.join(studio, d);
    if (exists(dir)) for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  }
  if (all && exists(path.join(studio, "tmp"))) {
    for (const n of fs.readdirSync(path.join(studio, "tmp"))) {
      if (!["raw", "audio"].includes(n)) fs.rmSync(path.join(studio, "tmp", n), { recursive: true, force: true });
    }
  }
  fs.rmSync(path.join(studio, "tmp", "manifest.json"), { force: true });
  out(`[clean] midias geradas removidas${all ? " (inclusive storyboard e script de gravacao)" : ""}.`);
  return 0;
}

/** Etapas que sao um script do estudio, rodado direto (o `npm run` so somava tempo de partida). */
const STEP_SCRIPT = {
  record: "tmp/record_feature.ts",
  prints: "scripts/build_prints.ts",
  sync: "scripts/build_manifest.ts",
  render: "scripts/render.ts",
  test: "scripts/test_timeline.ts",
  smoke: "scripts/smoke_test.ts",
};
const RUN_STEPS = ["all", "video", "tts", "clean", "typecheck", ...Object.keys(STEP_SCRIPT)];

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"];

/**
 * Assinatura do codigo do app (commit + mudancas locais): com ela igual, a gravacao de uma cena continua valendo.
 * null (sempre regrava) para app remoto ou projeto sem git, onde nao da para saber se o app mudou.
 */
function appState(ctx) {
  const url = String(readJson(path.join(ctx.studioDir, "tmp", "storyboard.json"))?.appUrl ?? "");
  if (!url.startsWith("file:") && !LOCAL_HOSTS.includes(URL.canParse?.(url) ? new URL(url).hostname : "")) return null;
  const git = (...args) => spawnSync("git", [...args, "--", ":/", `:(top,exclude,glob)**/${STUDIO_DIRNAME}/**`], { cwd: ctx.projectRoot, windowsHide: true, maxBuffer: 1 << 28 });
  const head = sh("git", ["rev-parse", "HEAD"], { cwd: ctx.projectRoot });
  const diff = git("diff", "HEAD", "--binary");
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z");
  if (head.status || diff.status || untracked.status) return null;
  const h = crypto.createHash("sha256").update(`${head.stdout}${url}`).update(diff.stdout);
  for (const rel of String(untracked.stdout).split("\0").filter(Boolean)) {
    const file = path.join(ctx.projectRoot, rel);
    try {
      const st = fs.statSync(file);
      h.update(rel).update(st.size > 5e6 ? `${st.size}:${st.mtimeMs}` : fs.readFileSync(file));
    } catch {
      h.update(rel);
    }
  }
  return h.digest("hex");
}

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
  if (!LOCAL_HOSTS.includes(host)) return { ok: true }; // app remoto: o record avisa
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

/** Sem voz escolhida, ou com a voz clonada sem motor pronto: para ANTES de gastar tempo (a skill pergunta ao usuario). */
function voiceGate(ctx) {
  const fv = fvRef(ctx);
  if (!voiceChosen()) {
    out("\nVOZ AINDA NAO ESCOLHIDA: pergunte ao usuario qual voz usar antes de gerar o video.");
    out(`  Opcoes: a voz dele (gravar agora: node ${fv} voice), uma voz pronta (node ${fv} voice use antonio|francisca)`);
    out("STATUS: NEEDS_VOICE");
    return 4;
  }
  const cur = currentVoice();
  if (cur.kind !== "clone") return 0;
  const info = voiceQuick();
  if (!info.voices.some((v) => v.name === cur.id)) {
    out(`\nA voz clonada "${cur.id}" nao existe neste computador. Rode: node ${fv} voice`);
    out("STATUS: NEEDS_VOICE");
    return 4;
  }
  if (!info.ready || info.engine !== pickVoiceEngine().engine) {
    if (info.ready && exists(VOICE_VENV)) fs.rmSync(VOICE_VENV, { recursive: true, force: true });
    const code = voiceSetup(ctx);
    if (code !== 0) {
      out(`\nA voz clonada ainda nao esta pronta: rode node ${fv} voice setup e veja a mensagem.`);
      out("STATUS: NEEDS_VOICE");
      return 4;
    }
  }
  return 0;
}

/** Um comando, video inteiro: (tts || record) -> (prints || sync -> render), com resumo final amigavel. */
async function runAll(ctx, extra, opts) {
  const t0 = Date.now();
  const sb = path.join(ctx.studioDir, "tmp", "storyboard.json");
  if (!exists(sb)) {
    out("Falta o roteiro .feature-video-studio/tmp/storyboard.json (o agente escreve conforme o SKILL.md).");
    return 1;
  }
  const sbProblems = storyboardProblems(readJson(sb));
  if (sbProblems.length) {
    out("[erro] Corrija .feature-video-studio/tmp/storyboard.json antes de gerar:");
    for (const p of sbProblems) out(`  - ${p}`);
    return 1;
  }
  const gate = voiceGate(ctx);
  if (gate) return gate;
  const fvs = path.relative(ctx.projectRoot, path.join(ctx.studioDir, "scripts", "fv.mjs"));
  const stop = (step, code) => {
    out(`\n✗ Parou na etapa "${step}". Corrija o que a mensagem acima indica e rode de novo: node ${fvs} run all`);
    out("  (as etapas anteriores ficam em cache: so o que mudou e refeito)");
    return code;
  };
  out(`\n━━ 1/2 Narracao (${voiceLabel()}) + gravacao dos criterios no app real, ao mesmo tempo ━━`);
  const app = await ensureAppRunning(ctx);
  if (!app.ok) {
    out(`✗ ${app.detail}`);
    return 1;
  }
  // Tempo de cada etapa: impresso no fim e salvo em out/timings.json (base para medir otimizacoes)
  const timings = {};
  const timed = async (name, fn) => {
    const t = Date.now();
    try {
      return await fn();
    } finally {
      timings[name] = Math.round((Date.now() - t) / 100) / 10;
    }
  };
  let recCode;
  let ttsCode;
  try {
    [ttsCode, recCode] = await Promise.all([timed("voz", () => runTts(ctx, [])), timed("gravacao", () => run(ctx, "record", [], opts, { FV_RECORD_REUSE: "1" }))]);
  } finally {
    app.stop?.();
  }
  if (ttsCode !== 0) return stop("tts", ttsCode);
  if (recCode !== 0) return stop("record", recCode);
  out("\n━━ 2/2 Prints de cada criterio + montagem do MP4 (Full HD) ━━");
  const video = async () => {
    for (const step of ["sync", "render"]) {
      const code = await timed(step, () => run(ctx, step, step === "sync" ? extra : [], opts));
      if (code !== 0) return [step, code];
    }
    return null;
  };
  const [failed, printsCode] = await Promise.all([video(), timed("prints", () => run(ctx, "prints", [], opts))]);
  if (failed) return stop(...failed);
  if (printsCode !== 0) return stop("prints", printsCode);
  timings.total = Math.round((Date.now() - t0) / 100) / 10;
  writeJson(path.join(ctx.studioDir, "out", "timings.json"), { ...timings, at: new Date().toISOString(), engine: voiceQuick().engine, threads: os.cpus().length });
  const manifest = readJson(path.join(ctx.studioDir, "tmp", "manifest.json")) ?? {};
  const mp4 = path.join(ctx.studioDir, "out", "feature-demo.mp4");
  const frames = (manifest.scenes ?? []).reduce((a, s) => a + s.durationInFrames, 0);
  out("\n────────────────────────────────────────────────────────────");
  out("  ✅ VIDEO PRONTO");
  out("────────────────────────────────────────────────────────────");
  out(`  MP4       : ${mp4}`);
  out(`  Legendas  : ${path.join(ctx.studioDir, "out", "feature-demo.srt")}`);
  out(`  Prints    : ${path.join(ctx.studioDir, "out", "prints")}  (abra index.html; prints.md para colar no PR)`);
  out(`  Duracao   : ${fmtSec(frames / 30)}  |  ${(manifest.acceptanceCriteria ?? []).length} criterio(s) comprovado(s)`);
  out(`  Voz       : ${manifest.voiceClone ? `clonada "${manifest.voiceClone}"` : manifest.voice ?? "edge-tts"}`);
  out(`  Tempo     : ${fmtSec((Date.now() - t0) / 1000)}  (${Object.entries(timings).filter(([k]) => k !== "total").map(([k, v]) => `${k} ${fmtSec(v)}`).join(", ")})`);
  return 0;
}

/** Muito acima do normal ate em PC fraco (4 threads: render 1min25 para 4 min de video): passou disso, travou. */
const STEP_LIMIT_MIN = { record: 30, prints: 10, sync: 5, render: 20 };

/** Antes de qualquer etapa: estudio antigo, editado ou sem FFmpeg e consertado sozinho, sem depender do agente. */
async function runRepaired(ctx, args, opts) {
  const broken = !hasNodeModules(ctx) || !resolveMedia(ctx.studioDir) || changedScripts(ctx).length > 0;
  if (!broken || !ctx.templateDir || process.env.FV_REPAIRED) return run(ctx, args[0], args.slice(1), opts);
  out("Estudio desatualizado, alterado ou incompleto: preparando de novo antes de continuar.");
  const code = await setup(ctx, opts);
  if (code !== 0) return code;
  return live(process.execPath, [path.join(ctx.studioDir, "scripts", "fv.mjs"), "run", ...args, ...(opts.all ? ["--all"] : [])], { cwd: ctx.projectRoot, env: { ...process.env, FV_REPAIRED: "1" } });
}

async function run(ctx, stepName, extra, opts, moreEnv = {}) {
  if (!RUN_STEPS.includes(stepName)) {
    out(`Etapa desconhecida "${stepName}". Use: ${RUN_STEPS.join(" | ")}`);
    return 1;
  }
  if (!hasNodeModules(ctx) || !resolveMedia(ctx.studioDir)) {
    out("O estudio nao esta pronto neste projeto (dependencias ou FFmpeg). O video so e montado com FFmpeg; nao use outra ferramenta. Rode: node <pasta-da-skill>/scripts/fv.mjs setup");
    return 2;
  }
  if (stepName === "all" || stepName === "video") return runAll(ctx, extra, opts);
  if (stepName === "tts") return runTts(ctx, extra);
  if (stepName === "clean") return clean(ctx, opts.all || extra.includes("--all"));
  if (stepName === "record" && !exists(path.join(ctx.studioDir, "tmp", "record_feature.ts"))) {
    out("Falta tmp/record_feature.ts (escreva o roteiro de gravacao conforme o SKILL.md).");
    return 1;
  }
  const env = { ...process.env, ...mediaEnv(ctx), ...moreEnv };
  if (stepName === "record") {
    const state = appState(ctx);
    if (state) env.FV_APP_STATE = state;
  }
  const bin = (...p) => path.join(ctx.studioDir, "node_modules", ...p);
  const cmd = stepName === "typecheck" ? [bin("typescript", "bin", "tsc"), "--noEmit"] : [bin("tsx", "dist", "cli.mjs"), STEP_SCRIPT[stepName]];
  const code = await liveAsync(process.execPath, [...cmd, ...extra], { cwd: ctx.studioDir, env, limitMin: STEP_LIMIT_MIN[stepName] && (Number(process.env.FV_STEP_LIMIT_MIN) || STEP_LIMIT_MIN[stepName]) });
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
/* voz clonada (OmniVoice: local, gratuito, sem login, conferida)     */
/* ------------------------------------------------------------------ */

const FV_HOME = process.env.FV_HOME || path.join(os.homedir(), ".feature-video");
const VOICE_VENV = path.join(FV_HOME, "voice-v3");
const voicePython = () => (IS_WIN ? path.join(VOICE_VENV, "Scripts", "python.exe") : path.join(VOICE_VENV, "bin", "python"));
const fvConfigPath = () => path.join(FV_HOME, "config.json");
const fvConfig = () => readJson(fvConfigPath()) ?? {};
function setFvConfig(patch) {
  fs.mkdirSync(FV_HOME, { recursive: true });
  writeJson(fvConfigPath(), { ...fvConfig(), ...patch });
}
/** Grava a escolha do usuario (vale para todos os projetos do computador). */
const chooseVoice = (patch) => setFvConfig({ ...patch, voiceChosenAt: new Date().toISOString() });
/** O usuario ja escolheu a voz alguma vez? (sem isso o video NAO e gerado: a skill pergunta antes) */
const voiceChosen = () => !!(fvConfig().voiceChosenAt || fvConfig().voiceClone);
const voiceEnv = () => ({ ...process.env, FV_HOME, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", ...(readJson(path.join(FV_HOME, "voice-ready.json"))?.engine ? { FV_VOICE_ENGINE: readJson(path.join(FV_HOME, "voice-ready.json")).engine } : {}) });

/** Pasta com voice_clone.py + voice_studio.html (skill primeiro, copia do estudio como plano B). */
function voiceScriptsDir(ctx) {
  for (const d of [ctx.templateDir && path.join(ctx.templateDir, "scripts"), path.join(ctx.studioDir, "scripts")]) {
    if (d && exists(path.join(d, "voice_clone.py")) && exists(path.join(d, "voice_studio.html"))) return d;
  }
  return null;
}

const READY_MARK = () => path.join(FV_HOME, "voice-ready.json");

/** Checagem instantanea (sem subir o Python). */
function voiceQuick() {
  const voices = [];
  const dir = path.join(FV_HOME, "voices");
  if (exists(dir)) {
    for (const n of fs.readdirSync(dir).sort()) {
      const prof = readJson(path.join(dir, n, "profile.json"));
      if (prof && exists(path.join(dir, n, "reference.wav"))) voices.push(prof);
    }
  }
  const mark = readJson(READY_MARK());
  const ready = !!mark && ["omni", "pocket"].includes(mark.engine) && exists(voicePython());
  return { deps: ready, ready, engine: mark?.engine ?? null, gpu: !!mark?.gpu, voices };
}

function voiceScript(ctx) {
  return path.join(voiceScriptsDir(ctx), "voice_clone.py");
}

function voicePy(ctx, args, opts = {}) {
  return live(voicePython(), [voiceScript(ctx), ...args], { env: voiceEnv(), ...opts });
}

/** Restos de motores antigos (OpenVoice, Qwen, Pocket): caches da propria skill, nunca as vozes gravadas. */
function removeOldVoiceEngine() {
  const models = path.join(FV_HOME, "models");
  const old = [
    path.join(FV_HOME, "voice-venv"),
    path.join(FV_HOME, "voice-pocket"),
    path.join(FV_HOME, "voice-onnx"),
    path.join(FV_HOME, "voice-omni"),
    path.join(FV_HOME, "voice-setup.log"),
    path.join(FV_HOME, "voice-pocket-setup.log"),
    path.join(FV_HOME, "voice-onnx-setup.log"),
    ...(exists(models) ? fs.readdirSync(models).filter((n) => /^(openvoice|Qwen3)/i.test(n)).map((n) => path.join(models, n)) : []),
  ];
  const found = old.filter(exists);
  if (!found.length) return;
  for (const p of found) fs.rmSync(p, { recursive: true, force: true });
  out(`   removido o motor de voz antigo (OpenVoice/Qwen): ${found.map((p) => path.basename(p)).join(", ")}`);
}

/** VRAM da placa NVIDIA em MB (0 = sem NVIDIA). */
function nvidiaVramMb() {
  if (process.platform === "darwin") return 0;
  const r = sh("nvidia-smi", ["--query-gpu=memory.total", "--format=csv,noheader,nounits"], { timeout: 10_000 });
  return r.status === 0 ? Math.max(0, ...String(r.stdout).split(/\r?\n/).map(Number).filter((n) => n > 0)) : 0;
}

/**
 * Motor da voz clonada pelo hardware (o usuario nao precisa saber):
 *   omni   (OmniVoice, voz praticamente igual): GPU NVIDIA >= 4 GB, ou CPU >= 16 threads com >= 16 GB de RAM
 *   pocket (Pocket TTS, leve, qualquer notebook): o resto
 * FV_VOICE_ENGINE ou `voice engine <omni|pocket>` forcam.
 */
function pickVoiceEngine() {
  const forced = (process.env.FV_VOICE_ENGINE || fvConfig().voiceEngine || "").toLowerCase();
  const vram = process.env.FV_VOICE_DEVICE === "cpu" ? 0 : nvidiaVramMb();
  const threads = os.cpus().length;
  const ramGb = os.totalmem() / 1024 ** 3;
  const auto = vram >= 4000 || (threads >= 16 && ramGb >= 15.5) ? "omni" : "pocket";
  const engine = ["omni", "pocket"].includes(forced) ? forced : auto;
  return { engine, gpu: engine === "omni" && vram >= 4000, vram, threads, ramGb: Math.round(ramGb), forced: engine === forced };
}

/** Instala o motor de voz do nivel deste computador (uma vez, sem conta nem login). */
function voiceSetup(ctx) {
  out("\n/feature-video :: preparando a voz clonada (uma vez por computador, serve para todos os projetos)");
  if (!voiceScriptsDir(ctx)) {
    out("!! arquivos da voz nao encontrados na skill. Atualize a skill (npx skills add morettto/feature-video).");
    return 1;
  }
  const sys = findSystemPython();
  if (!sys || Number(sys.version.split(".")[1]) < 10) {
    out(`!! a voz precisa do Python 3.10+. Peca permissao ao usuario e rode: node ${fvRef(ctx)} install-system python`);
    return 3;
  }
  const hw = pickVoiceEngine();
  const label = hw.engine === "omni" ? `fiel (OmniVoice, ${hw.gpu ? `GPU NVIDIA ${Math.round(hw.vram / 1024)} GB` : `CPU ${hw.threads} threads`})` : `leve (Pocket TTS, CPU ${hw.threads} threads, ${hw.ramGb} GB)`;
  out(`  hardware: ${hw.threads} threads, ${hw.ramGb} GB de RAM${hw.vram ? `, NVIDIA ${Math.round(hw.vram / 1024)} GB` : ""}  ->  motor ${label}${hw.forced ? " (escolhido)" : ""}`);
  out(`\n[1/2] Ambiente Python da voz`);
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
  const has = (mods) => sh(voicePython(), ["-c", `import ${mods}`], { env: voiceEnv() }).status === 0;
  const fail = () => {
    out("!! falhou ao instalar o motor de voz. Verifique a internet e rode `voice setup` de novo.");
    return 1;
  };
  // Conferencia da fala (Whisper) e audio: os dois motores usam.
  if (!has("faster_whisper, soundfile, scipy, numpy") && pip(["faster-whisper", "soundfile", "scipy", "numpy", "huggingface_hub"]) !== 0) return fail();
  if (hw.engine === "pocket") {
    if (!has("onnxruntime, sentencepiece") && pip(["onnxruntime", "sentencepiece"]) !== 0) return fail();
  } else {
    if (!has("torch, torchaudio")) {
      // GPU: roda CUDA. Sem GPU: roda CPU (no Linux a roda CPU tem ~200 MB; a padrao traz CUDA, ~3 GB).
      const index = hw.gpu ? "https://download.pytorch.org/whl/cu126" : process.platform === "linux" ? "https://download.pytorch.org/whl/cpu" : null;
      let code = pip(["torch", "torchaudio", ...(index ? ["--index-url", index] : [])]);
      if (code !== 0 && index) code = pip(["torch", "torchaudio"]);
      if (code !== 0) return fail();
    }
    if (!has("omnivoice, pydub, transformers")) {
      // sem as dependencias de demo/treino do OmniVoice (gradio, tensorboard...): so o que a voz usa
      if (pip(["transformers>=5.3,<6", "accelerate", "pydub", "audioop-lts; python_version>='3.13'"]) !== 0 || pip(["--no-deps", "omnivoice==0.2.1"]) !== 0) return fail();
    }
    // Whisper na GPU (int8_float16) e ~3x mais rapido; as DLLs CUDA vem destes pacotes. Se falhar, cai para CPU.
    if (hw.gpu && !has("nvidia.cublas, nvidia.cudnn")) {
      pip(["nvidia-cublas-cu12", "nvidia-cudnn-cu12"]);
    }
  }
  out(`\n[2/2] Modelos (${hw.engine === "omni" ? "voz ~3,3 GB" : "voz ~165 MB"} + conferencia da fala ~1,6 GB, so na 1a vez, sem login)`);
  const code = voicePy(ctx, ["fetch"], { env: { ...voiceEnv(), FV_VOICE_ENGINE: hw.engine } });
  if (code !== 0) return code;
  writeJson(READY_MARK(), { engine: hw.engine, gpu: hw.gpu, threads: hw.threads, ramGb: hw.ramGb, at: new Date().toISOString() });
  removeOldVoiceEngine();
  out(`\nOK - voz clonada pronta: motor ${label}.`);
  return 0;
}

const CONSENT_TEXT = "a voz e minha ou tenho autorizacao da pessoa para clona-la e usa-la nos videos";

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
  const [cmd, args] = IS_WIN ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** Vozes garantidas (sempre oferecidas). As demais pt-BR entram se o edge-tts confirmar que existem. */
const BUILTIN_VOICES = [
  { id: "pt-BR-AntonioNeural", label: "Antonio", desc: "Masculina · clara e firme", gender: "m" },
  { id: "pt-BR-FranciscaNeural", label: "Francisca", desc: "Feminina · calorosa e acolhedora", gender: "f" },
];
const VOICES_CACHE = () => path.join(FV_HOME, "edge-voices.json");
const LIST_CODE =
  "import asyncio,json,edge_tts\n" +
  "v=asyncio.run(edge_tts.list_voices())\n" +
  "print(json.dumps([{'id':x['ShortName'],'gender':x.get('Gender','')} for x in v if x['ShortName'].startswith('pt-BR-')]))";

/** Vozes prontas pt-BR (cache local; atualizado em segundo plano pelo seletor). */
function edgeVoices() {
  const list = readJson(VOICES_CACHE());
  const all = [...BUILTIN_VOICES];
  for (const v of Array.isArray(list) ? list : []) {
    if (all.some((x) => x.id === v.id)) continue;
    const name = v.id.replace(/^pt-BR-/, "").replace(/(Multilingual)?Neural$/, "");
    const female = /female/i.test(v.gender);
    all.push({ id: v.id, label: name, desc: `${female ? "Feminina" : "Masculina"}${/Multilingual/.test(v.id) ? " · multilíngue" : ""}`, gender: female ? "f" : "m" });
  }
  return all;
}

async function refreshEdgeVoices(ctx) {
  const cache = VOICES_CACHE();
  if (exists(cache) && Date.now() - fs.statSync(cache).mtimeMs < 7 * 24 * 3600_000) return;
  const runner = pythonRunner(ctx.studioDir);
  if (!runner) return;
  const r = await shAsync(runner.cmd, [...runner.args, "-c", LIST_CODE], { env: { ...process.env, ...runner.env }, timeout: 20_000 });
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

const PREVIEW_TEXT = "Olá! Esta é a voz que vai narrar os seus vídeos de demonstração, critério por critério.";

function currentVoice() {
  const cfg = fvConfig();
  if (cfg.voiceClone) return { kind: "clone", id: cfg.voiceClone };
  return { kind: "builtin", id: typeof cfg.voice === "string" && /^pt-BR-[A-Za-z]+Neural$/.test(cfg.voice) ? cfg.voice : BUILTIN_VOICES[0].id };
}

function voiceLabel(cur = currentVoice()) {
  return cur.kind === "clone" ? `sua voz clonada "${cur.id}"` : cur.id.replace(/^pt-BR-/, "").replace(/(Multilingual)?Neural$/, "");
}

/** Gera (com cache) um MP3 curto da voz pronta ou clonada. Assincrono e com limite de tempo. */
const previewJobs = new Map();
function makePreview(ctx, kind, id) {
  const key = `${kind}:${id}`;
  if (!previewJobs.has(key)) previewJobs.set(key, buildPreview(ctx, kind, id).finally(() => previewJobs.delete(key)));
  return previewJobs.get(key);
}

async function buildPreview(ctx, kind, id) {
  const media = resolveMedia(ctx.studioDir);
  if (!media) return { error: `rode antes: node ${fvRef(ctx)} setup` };
  const ffmpeg = (args) => shAsync(media.ffmpeg, ["-nostdin", "-v", "error", "-y", ...args], { timeout: 60_000 });
  if (kind === "builtin") {
    const runner = pythonRunner(ctx.studioDir);
    if (!runner) return { error: `rode antes: node ${fvRef(ctx)} setup` };
    if (!/^pt-BR-[A-Za-z]+Neural$/.test(id)) return { error: "voz desconhecida" };
    const file = path.join(FV_HOME, "previews", `${id}.mp3`);
    if (exists(file)) return { file };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const code = "import asyncio,sys,edge_tts\nasyncio.run(edge_tts.Communicate(sys.argv[3], sys.argv[1]).save(sys.argv[2]))";
    const r = await shAsync(runner.cmd, [...runner.args, "-c", code, id, file, PREVIEW_TEXT], { env: { ...process.env, ...runner.env, PYTHONIOENCODING: "utf-8" }, timeout: 60_000 });
    return r.status === 0 && exists(file) ? { file } : { error: firstLine(r.stderr) || "o edge-tts falhou" };
  }
  const dir = path.join(FV_HOME, "voices", id);
  if (!readJson(path.join(dir, "profile.json"))) return { error: "voz nao encontrada" };
  const file = path.join(dir, "preview-omni.mp3");
  if (exists(file)) return { file };
  if (!voiceQuick().deps) return { error: "motor de voz nao instalado" };
  const tmp = path.join(FV_HOME, `tmp-preview-${id}`);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const jobs = path.join(tmp, "jobs.json");
    writeJson(jobs, [{ id: "preview", text: PREVIEW_TEXT, expectSec: 0, dst: path.join(tmp, "clone.wav") }]);
    const r = await shAsync(voicePython(), [voiceScript(ctx), "speak", "--name", id, "--jobs", jobs], { env: voiceEnv(), timeout: 1_200_000 });
    if (r.status !== 0 || !exists(path.join(tmp, "clone.wav"))) return { error: firstLine(r.stderr) || "a voz clonada falhou" };
    const c = await ffmpeg(["-i", path.join(tmp, "clone.wav"), "-ar", "48000", "-c:a", "libmp3lame", "-b:a", "192k", file]);
    return c.status === 0 ? { file } : { error: "ffmpeg falhou" };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Pagina unica no navegador: ouvir e escolher vozes prontas, as clonadas, ou gravar a propria voz. */
async function voiceStudio(ctx, opts = {}) {
  const http = await import("node:http");
  const dir = voiceScriptsDir(ctx);
  if (!dir) {
    out("Arquivos do seletor de voz nao encontrados: atualize a skill (npx skills add morettto/feature-video).");
    return 1;
  }
  const page = fs.readFileSync(path.join(dir, "voice_studio.html"));
  refreshEdgeVoices(ctx).catch(() => {});
  const setupLog = path.join(FV_HOME, "voice-omni-setup.log");
  const setup = { running: false, error: false };
  const startSetup = () => {
    if (setup.running) return;
    fs.mkdirSync(FV_HOME, { recursive: true });
    fs.writeFileSync(setupLog, "");
    Object.assign(setup, { running: true, error: false });
    out("[voz] preparando o motor de voz em segundo plano (so na 1a vez)...");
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
          return json(200, {
            current: currentVoice(),
            chosen: voiceChosen(),
            builtins: edgeVoices(),
            clones: info.voices.map((v) => ({ id: v.name, label: v.name, desc: `Sua voz · ${v.speechSeconds}s de fala gravada` })),
            cloneReady: info.ready,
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
          if (kind === "builtin" && edgeVoices().some((v) => v.id === id)) chooseVoice({ voice: id, voiceClone: null });
          else if (kind === "clone" && exists(path.join(FV_HOME, "voices", slugName(id), "profile.json"))) chooseVoice({ voiceClone: slugName(id) });
          else return json(400, { ok: false, error: "voz invalida" });
          out(`[voz] voz dos videos: ${voiceLabel()}`);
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
          if (fvConfig().voiceClone === v) setFvConfig({ voiceClone: null, voiceChosenAt: null });
          out(`[voz] voz "${v}" removida`);
          return json(200, { ok: true });
        }
        if (req.method === "POST" && url.pathname === "/upload") {
          const voice = slugName(url.searchParams.get("name"));
          if (!voice) return json(400, { ok: false, error: "nome invalido" });
          if (url.searchParams.get("consent") !== "1") return json(400, { ok: false, error: "falta a autorizacao" });
          if (!voiceQuick().ready) return json(409, { ok: false, error: "o motor de voz ainda nao esta pronto" });
          const body = await readBody(req);
          const recDir = path.join(FV_HOME, "recordings");
          fs.mkdirSync(recDir, { recursive: true });
          const file = path.join(recDir, `${voice}-${Date.now()}.wav`);
          fs.writeFileSync(file, body);
          out(`[voz] gravacao recebida (${(body.length / 1024 / 1024).toFixed(1)} MB). Clonando...`);
          const r = await shAsync(voicePython(), [voiceScript(ctx), "create", "--name", voice, "--audio", file, "--consent", CONSENT_TEXT, "--source", "gravacao no navegador"], {
            env: voiceEnv(),
            timeout: 1_800_000,
          });
          for (const line of `${r.stdout}${r.stderr}`.split(/\r?\n/)) if (line.startsWith("[voz]")) out(line);
          if (r.status !== 0) return json(500, { ok: false, error: (`${r.stderr}`.match(/ERRO: (.*)/) ?? [])[1] ?? "a clonagem falhou; veja o terminal" });
          chooseVoice({ voiceClone: voice });
          out(`[voz] pronto: os proximos videos saem com a voz "${voice}".`);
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
      out(`VOICE_URL: ${url}`);
      out("  Ouça e escolha uma voz pronta, ou grave a sua. Clique em \"Pronto\" para fechar (este comando termina junto).");
      if (!opts.noOpen) openBrowser(url);
    });
  });
}

function voiceStatus(opts = {}) {
  const info = voiceQuick();
  const cur = currentVoice();
  if (opts.json) {
    out(JSON.stringify({ chosen: voiceChosen(), current: cur, label: voiceLabel(cur), cloneReady: info.ready, clones: info.voices.map((v) => v.name), builtins: edgeVoices().map((v) => ({ id: v.label.toLowerCase(), label: v.label, desc: v.desc })) }));
    return 0;
  }
  out("\n/feature-video :: voz");
  out(`  voz dos videos     : ${voiceChosen() ? voiceLabel(cur) : "AINDA NAO ESCOLHIDA"}`);
  out(`  vozes prontas      : ${edgeVoices().map((v) => v.label.toLowerCase()).join(", ")}`);
  out(`  vozes clonadas     : ${info.voices.length ? info.voices.map((v) => v.name).join(", ") : "nenhuma"}`);
  out(`  motor da voz       : ${info.ready ? `pronto (${info.engine === "omni" ? `fiel, OmniVoice${info.gpu ? " na GPU" : " na CPU"}` : "leve, Pocket TTS"})` : "nao instalado (instala sozinho na 1a vez)"}`);
  const hw = pickVoiceEngine();
  out(`  este computador    : ${hw.threads} threads, ${hw.ramGb} GB${hw.vram ? `, NVIDIA ${Math.round(hw.vram / 1024)} GB` : ""} -> motor ${hw.engine === "omni" ? "fiel (OmniVoice)" : "leve (Pocket TTS)"}`);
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
      return voiceStatus(opts);
    case "setup":
    case "install":
      return voiceSetup(ctx);
    case "engine":
    case "motor": {
      const want = String(args[0] ?? "").toLowerCase();
      if (!["omni", "pocket", "auto"].includes(want)) {
        out("Uso: voice engine <auto|omni|pocket>   (auto escolhe pelo hardware; omni = fiel, pocket = leve)");
        return 1;
      }
      setFvConfig({ voiceEngine: want === "auto" ? null : want });
      const hw = pickVoiceEngine();
      if (voiceQuick().engine === hw.engine) {
        out(`Motor da voz: ${hw.engine}.`);
        return 0;
      }
      if (exists(VOICE_VENV)) fs.rmSync(VOICE_VENV, { recursive: true, force: true }); // dependencias do outro motor
      return voiceSetup(ctx);
    }
    case "clone": {
      if (!voiceQuick().ready) {
        out(`A voz clonada ainda nao esta pronta neste computador. Rode: node ${fvRef(ctx)} voice`);
        return 2;
      }
      if (!flag("--consent")) {
        out(`Clonar voz exige consentimento. Confirme com o usuario que ${CONSENT_TEXT} e rode de novo com --consent.`);
        return 5;
      }
      const files = args.map((f) => path.resolve(f));
      const missing = files.filter((f) => !exists(f));
      if (!files.length || missing.length) {
        out(missing.length ? `Arquivo nao encontrado: ${missing.join(", ")}` : "Uso: voice clone <audio.(wav|mp3|m4a|ogg)> --name <nome> --consent");
        return 1;
      }
      const name = slugName(opts.name ?? path.basename(files[0], path.extname(files[0])));
      const media = resolveMedia(ctx.studioDir);
      const wavs = files.map((f, i) => {
        if (/\.wav$/i.test(f) || !media) return f;
        const w = path.join(FV_HOME, "recordings", `${name}-${Date.now()}-${i}.wav`);
        fs.mkdirSync(path.dirname(w), { recursive: true });
        return sh(media.ffmpeg, ["-nostdin", "-v", "error", "-y", "-i", f, "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", w]).status === 0 ? w : f;
      });
      const code = voicePy(ctx, ["create", "--name", name, ...wavs.flatMap((f) => ["--audio", f]), "--consent", CONSENT_TEXT, "--source", `arquivo ${path.basename(files[0])}`]);
      if (code === 0) {
        chooseVoice({ voiceClone: name });
        out(`\nPronto: os proximos videos saem com a voz "${name}".`);
      }
      return code;
    }
    case "use":
    case "usar": {
      const want = String(args[0] ?? "").toLowerCase();
      if (!want) {
        out("Uso: voice use <antonio|francisca|nome-clonado>");
        return 1;
      }
      const builtin = edgeVoices().find((v) => v.id.toLowerCase() === want || v.label.toLowerCase() === want);
      if (builtin) {
        chooseVoice({ voice: builtin.id, voiceClone: null });
        out(`Voz dos videos: ${builtin.label} (${builtin.id}).`);
        return 0;
      }
      const v = slugName(want);
      if (!exists(path.join(FV_HOME, "voices", v, "profile.json"))) {
        out(`A voz "${want}" nao existe. Prontas: ${edgeVoices().map((x) => x.label.toLowerCase()).join(", ")}. Clonadas: ${voiceQuick().voices.map((x) => x.name).join(", ") || "nenhuma"}.`);
        return 1;
      }
      chooseVoice({ voiceClone: v });
      out(`Voz dos videos: sua voz clonada "${v}".`);
      return 0;
    }
    case "test":
    case "preview": {
      const named = args[0] ? edgeVoices().find((v) => v.label.toLowerCase() === args[0].toLowerCase()) : null;
      const cur = named ? { kind: "builtin", id: named.id } : args[0] ? { kind: "clone", id: slugName(args[0]) } : currentVoice();
      const p = await makePreview(ctx, cur.kind, cur.id);
      if (!p.file) {
        out(`!! nao consegui gerar a amostra: ${p.error}`);
        return 1;
      }
      const dest = path.join(ctx.studioDir, "out", `voz-${cur.kind === "clone" ? cur.id : voiceLabel(cur).toLowerCase()}.mp3`);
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
      if (fvConfig().voiceClone === v) setFvConfig({ voiceClone: null, voiceChosenAt: null });
      out(`Voz "${v}" removida.`);
      return 0;
    }
    default:
      out("Uso: voice            abre o seletor no navegador (ouvir, escolher, gravar a sua voz)");
      out("     voice use <antonio|francisca|nome-clonado>");
      out("     voice status [--json] | test [voz] | clone <audio> --name <nome> --consent | remove <nome> | setup");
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
      return runRepaired(ctx, [rest[0], ...rest.slice(1), ...opts.passthrough], opts);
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
      // Faz o que faltar, na ordem: setup -> voz escolhida -> video completo.
      let status = summarize(collectChecks(ctx, { quick: true }));
      if (status !== "READY") {
        const code = await setup(ctx, opts);
        if (code === 3) return code; // falta algo do sistema: o doctor ja disse o que pedir ao usuario
        status = summarize(collectChecks(ctx));
        if (status !== "READY") return code || 2;
      }
      const fvs = path.join(ctx.studioDir, "scripts", "fv.mjs");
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
      out(JSON.stringify({ ...ctx, templateVersion: templateVersion(ctx), studioVersion: studioVersion(ctx), ffmpeg: resolveMedia(ctx.studioDir)?.ffmpeg ?? null, state: { ...state, files: undefined } }, null, 2));
      return 0;
    }
    default:
      out("/feature-video - video narrado que comprova os criterios de aceite\n");
      out("  go                 faz tudo: prepara o ambiente e gera o video");
      out("  doctor             diagnostico e proximo passo");
      out("  setup              instala/atualiza o estudio do projeto");
      out("  run all            gera o video (narracao + gravacao em paralelo, prints, sync, render)");
      out("  run <etapa>        tts | record | prints | sync | render | typecheck | test | smoke | clean");
      out("  voice              voz dos videos: (abre o estudio) | record | use <nome> | status | clone <audio> | test | remove");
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
