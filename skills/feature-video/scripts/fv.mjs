#!/usr/bin/env node
/**
 * fv.mjs - o comando da skill /feature-video (sem dependências; Node 20+). Windows, Linux e macOS.
 *
 *   node fv.mjs go                 prepara o que faltar e, com o roteiro escrito, gera o vídeo
 *   node fv.mjs run all            o vídeo inteiro: roteiro conferido, voz e gravação juntas, montagem, provas
 *   node fv.mjs run check          só confere o roteiro (segundos)
 *   node fv.mjs run look <endereço> ["o que clicar" ...]    anda pelo app e lista o que existe em cada tela
 *   node fv.mjs run login          abre o navegador para a pessoa entrar no sistema (SSO, segundo fator) e guarda a sessão
 *   node fv.mjs run <tts|record|sync|render|evidence|clean>    uma etapa só (record sempre regrava)
 *   node fv.mjs voice [...]        voz dos vídeos: escolher, gravar a própria, trocar
 *   node fv.mjs doctor | setup | info | install-system <python|chromium-deps> | demo <pasta>
 *
 * Opções: --project <pasta> (padrão: raiz git do diretório atual), --json
 * Variáveis: FV_BROWSER_CHANNEL (msedge ou chrome, em vez do Chromium baixado), FV_CHROMIUM_EXECUTABLE, FV_FFMPEG,
 * FV_WORKERS (processos pesados ao mesmo tempo), FV_STEP_LIMIT_MIN.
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
    /* sem o atalho o Python só fica mais lento nesses PCs */
  }
}
installPyFix();
const withPyPath = (p) => [p, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = ".fv-state.json";
const STUDIO_DIRNAME = ".feature-video-studio";
const MIN_NODE = 20;
const SKIP_COPY = new Set(["node_modules", ".venv", ".pydeps", "tmp", "out", "__pycache__"]);
/* ------------------------------------------------------------------ */
/* utilitários                                                         */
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

function killTree(child) {
  try {
    if (IS_WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true });
    else child.kill("SIGTERM");
  } catch {
    /* já terminou */
  }
}

/** Versão assíncrona com limite de tempo: nunca trava o servidor do seletor de voz. */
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
      killTree(child);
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

/** Executa mostrando a saída ao vivo. Comandos .cmd (npm/npx) exigem shell no Windows. */
function live(cmd, args, opts = {}) {
  const useShell = opts.shell ?? false;
  const r = useShell
    ? spawnSync([cmd, ...args.map(quote)].join(" "), { stdio: "inherit", shell: true, windowsHide: true, ...opts })
    : spawnSync(cmd, args, { stdio: "inherit", windowsHide: true, ...opts });
  if (r.error) out(`   ! falhou ao iniciar ${cmd}: ${r.error.message}`);
  return r.status ?? 1;
}

/** Igual a live(), sem bloquear: permite falar e gravar ao mesmo tempo. `signal` interrompe com os processos filhos. */
function liveAsync(cmd, args, opts = {}) {
  const { limitMin, signal, ...rest } = opts;
  return new Promise((resolve) => {
    const child = rest.shell
      ? spawn([cmd, ...args.map(quote)].join(" "), { stdio: "inherit", windowsHide: true, ...rest })
      : spawn(cmd, args, { stdio: "inherit", windowsHide: true, ...rest });
    signal?.addEventListener("abort", () => killTree(child), { once: true });
    const timer =
      limitMin &&
      setTimeout(() => {
        out(`\n[erro] passou de ${limitMin} min e foi interrompido: isso não é normal, algo travou. Leia a última mensagem acima e corrija a causa; não troque de ferramenta. (FV_STEP_LIMIT_MIN muda o limite)`);
        killTree(child);
      }, limitMin * 60_000);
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
/* contexto: skill x cópia dentro do estúdio                           */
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
/* detecções                                                           */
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
  const listed = [...String(sh("py", ["-0p"]).stdout ?? "").matchAll(/[a-z]:\\.*?python\.exe/gi)].map((m) => [m[0], []]);
  return [...listed, ...found.sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }))];
}

/** Do 3.10 a este, todos os pacotes da voz clonada têm instalação pronta. Um Python recém-lançado leva meses para ter. */
const LAST_PYTHON = 14;

/** Python do sistema (py -3, python3, python, instalações do winget ainda fora do PATH). O 3.9 ou um novo demais, só sem outro. */
function findSystemPython() {
  const candidates = IS_WIN
    ? [["py", ["-3"]], ["python", []], ["python3", []], ...windowsPythonCandidates()]
    : ["python3", "python", ...[14, 13, 12, 11, 10].map((n) => `python3.${n}`)].map((cmd) => [cmd, []]);
  let other = null;
  for (const [cmd, pre] of candidates) {
    const r = sh(cmd, [...pre, "-c", "import sys; print('%d.%d.%d' % sys.version_info[:3]); print(sys.executable)"]);
    const [version, executable] = String(r.stdout ?? "").trim().split(/\r?\n/);
    if (r.status === 0 && /^\d+\.\d+\.\d+$/.test(version ?? "")) {
      const [major, minor] = version.split(".").map(Number);
      const found = { cmd, args: pre, version, minor, executable: executable?.trim() || cmd };
      if (major === 3 && minor >= 10 && minor <= LAST_PYTHON) return found;
      if (major === 3 && minor >= 9) other ??= found;
    }
  }
  return other;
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

/** Pastas de pacotes do Python do estúdio (.venv ou .pydeps). */
function sitePackages(studioDir) {
  const lib = path.join(studioDir, ".venv", "lib");
  const posix = !IS_WIN && exists(lib) ? fs.readdirSync(lib).map((n) => path.join(lib, n, "site-packages")) : [];
  return [path.join(studioDir, ".venv", "Lib", "site-packages"), ...posix, path.join(studioDir, ".pydeps")];
}

/** Faz uma montagem mínima com os mesmos recursos do vídeo: existir não basta, há FFmpeg sem x264 ou antigo demais. */
const mediaTested = new Set(); // só os aprovados: o setup pode consertar o que falhou
function mediaWorks(ffmpeg) {
  if (mediaTested.has(ffmpeg)) return true;
  const graph = path.join(os.tmpdir(), `fv-teste-${process.pid}.txt`);
  fs.writeFileSync(
    graph,
    "[0:v]scale=64:64:in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p,fps=30,tpad=stop=-1:stop_mode=clone[a];" +
      "[1:v]scale=out_color_matrix=bt709:out_range=tv,format=yuva420p,loop=-1:1:0,settb=1/30,setpts=N,crop=16:16:'8*mod(n,2)':0[m];" +
      "[a][m]overlay=enable='between(n,0,1)':x='2*floor(n)':y=0,split=3[b][c][d];[b][c]xstack=inputs=2:layout=0_0|64_0[e];[d]scale=128:32[f];[e][f]vstack[v]",
  );
  const args = ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=s=64x64:r=30:d=0.1", "-f", "lavfi", "-i", "color=s=32x32:r=30:d=0.1", "-f", "lavfi", "-i", "anullsrc=d=0.1", "-/filter_complex", graph, "-map", "[v]", "-map", "2:a", "-frames:v", "3", "-c:v", "libx264", "-bf", "0", "-bsf:v", "setts=duration=1/(30*TB)", "-c:a", "aac", "-f", "null", "-"];
  const ok = sh(ffmpeg, args, { timeout: 30_000 }).status === 0;
  fs.rmSync(graph, { force: true });
  if (ok) mediaTested.add(ffmpeg);
  return ok;
}

/**
 * O FFmpeg do vídeo: FV_FFMPEG, o completo que o setup instala no estúdio (imageio-ffmpeg) ou o do sistema, o
 * primeiro que de fato monta um vídeo. Sem nenhum, nada roda: não existe motor alternativo (era o que levava horas).
 */
function resolveMedia(studioDir) {
  const found = process.env.FV_FFMPEG ? [{ ffmpeg: process.env.FV_FFMPEG, source: "FV_FFMPEG" }] : [];
  for (const site of sitePackages(studioDir)) {
    const dir = path.join(site, "imageio_ffmpeg", "binaries");
    const name = exists(dir) && fs.readdirSync(dir).find((n) => n.startsWith("ffmpeg-"));
    if (name) found.push({ ffmpeg: path.join(dir, name), source: "do estúdio" });
  }
  found.push({ ffmpeg: "ffmpeg", source: "do sistema" });
  return found.find((m) => mediaWorks(m.ffmpeg)) ?? null;
}

/** Navegador que o setup escolheu porque o download do Chromium está bloqueado (rede de empresa). */
const browserEnv = (ctx) => {
  const channel = process.env.FV_BROWSER_CHANNEL || (process.env.FV_CHROMIUM_EXECUTABLE ? "" : loadState(ctx).browserChannel);
  return channel ? { FV_BROWSER_CHANNEL: channel } : {};
};

function chromiumLaunchTest(ctx, env = {}) {
  const script =
    "const { chromium } = require('playwright');" +
    "chromium.launch({ headless: true, executablePath: process.env.FV_CHROMIUM_EXECUTABLE || undefined, channel: process.env.FV_CHROMIUM_EXECUTABLE ? undefined : process.env.FV_BROWSER_CHANNEL || 'chromium' })" +
    ".then(async (b) => { const v = b.version(); try { const c = await b.newContext(); await (await c.newPage()).close(); await c.close(); } finally { await b.close(); } console.log(v); })" +
    ".catch((e) => { console.error(String(e && e.message || e)); process.exit(1); });";
  const r = sh(process.execPath, ["-e", script], { cwd: ctx.studioDir, timeout: 90_000, env: { ...process.env, ...browserEnv(ctx), ...env } });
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
    add("studio", false, "Estúdio do projeto", `primeira execução: ${ctx.studioDir} ainda não existe`);
  } else if (tVer && sVer !== tVer) {
    add("studio", false, "Estúdio do projeto", `v${sVer} instalada, skill traz v${tVer} (atualizar)`);
  } else if (changedFiles(ctx).length) {
    add("studio", false, "Estúdio do projeto", `arquivos diferentes dos da skill: ${changedFiles(ctx).slice(0, 6).join(", ")} (restaurar)`);
  } else {
    add("studio", true, "Estúdio do projeto", `v${sVer}`);
  }
  const hasModules = hasNodeModules(ctx);
  add("npm", hasModules, "Dependências npm", hasModules ? "instaladas" : "faltando");
  const sysPy = findSystemPython();
  const runner = pythonRunner(ctx.studioDir);
  const edge = edgeTtsVersion(runner);
  if (edge) {
    add("python", true, "Python + edge-tts", `edge-tts ${edge} (${runner.mode})`);
  } else if (!sysPy) {
    add("python", false, "Python 3.9+", "não encontrado", "system", "node <FV> install-system python");
  } else {
    add("python", false, "Python + edge-tts", `Python ${sysPy.version} ok, edge-tts ainda não instalado`);
  }
  const media = resolveMedia(ctx.studioDir);
  // com o Python pronto e sem FFmpeg, este sistema não tem o binário pronto do pacote: só instalando no sistema
  add("ffmpeg", !!media, "FFmpeg", media ? `${media.source}, montagem testada` : edge ? "faltando ou incompleto (sem x264 ou filtros)" : "vem junto com o edge-tts, assim que houver Python", media ? "ok" : edge && loadState(ctx).ffmpegTried ? "system" : "setup", edge ? "instale o FFmpeg do sistema (ex.: apk add ffmpeg, pkg install ffmpeg)" : "");
  if (hasModules && !quick) {
    const t = chromiumLaunchTest(ctx);
    if (t.ok) add("chromium", true, "Chromium (Playwright)", t.version);
    else if (t.missingLibs && process.platform === "linux") add("chromium", false, "Chromium (Playwright)", "faltam bibliotecas do Linux", "system", "node <FV> install-system chromium-deps");
    else add("chromium", false, "Chromium (Playwright)", t.error || "não instalado");
  } else if (!hasModules) {
    add("chromium", false, "Chromium (Playwright)", "depois das dependências npm");
  }
  const vq = voiceQuick();
  const cur = currentVoice();
  add(
    "voice",
    voiceChosen() && (cur.kind !== "clone" || vq.ready),
    "Voz da narração",
    !voiceChosen() ? "ainda não escolhida (pergunte ao usuário)" : cur.kind === "clone" && !vq.ready ? `${voiceLabel(cur)} (motor da voz não pronto)` : voiceLabel(cur),
    "optional",
    "node <FV> voice   (escolher, gravar a própria voz ou terminar a preparação)",
  );
  return checks;
}

function summarize(checks) {
  if (checks.some((c) => !c.ok && c.level === "system")) return "NEEDS_SYSTEM";
  if (checks.some((c) => !c.ok && c.level === "setup")) return "NEEDS_SETUP";
  return "READY";
}

/** O fv.mjs como o agente deve chamá-lo: um caminho só em todas as mensagens, com barra normal (vale em qualquer terminal). */
function fvRef(ctx) {
  const abs = path.join(ctx.skillDir ?? path.resolve(HERE, ".."), "scripts", "fv.mjs");
  const rel = path.relative(process.cwd(), abs);
  return quote((rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : abs).replaceAll("\\", "/"));
}

function printDoctor(ctx, checks, status) {
  const fv = fvRef(ctx);
  out("");
  out("/feature-video :: diagnóstico");
  out(`  projeto : ${ctx.projectRoot}`);
  out(`  estúdio : ${ctx.studioDir}`);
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
        ? "perguntar ao usuário qual voz usar (ver SKILL.md, Passo 1)"
        : "tudo pronto: siga o protocolo da skill"
      : status === "NEEDS_SYSTEM"
        ? sys[0] === "ffmpeg"
          ? "pedir permissão ao usuário e instalar o FFmpeg do sistema"
          : `pedir permissão ao usuário e rodar: node ${fv} install-system ${sys.includes("python") ? "python" : "chromium-deps"}`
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

/** Todos os arquivos que a skill põe no estúdio. */
function templateEntries(ctx) {
  const entries = listTemplateFiles(ctx.templateDir).map((rel) => ({ src: path.join(ctx.templateDir, rel), rel: rel === "gitignore.template" ? ".gitignore" : rel }));
  for (const n of ["fv.mjs", "demo_project.mjs"]) entries.push({ src: path.join(ctx.skillDir, "scripts", n), rel: path.join("scripts", n) });
  return entries;
}

/** Arquivos do estúdio diferentes dos da skill (versão antiga ou editados): trocariam o motor do vídeo sem aviso. */
function changedFiles(ctx) {
  if (!ctx.templateDir) return [];
  const same = (a, b) => exists(a) && sha(fs.readFileSync(a)) === sha(fs.readFileSync(b));
  return templateEntries(ctx).filter(({ src, rel }) => !same(path.join(ctx.studioDir, rel), src)).map(({ rel }) => rel);
}

/** Deixa o estúdio igual ao da skill. Arquivo que alguém editou é guardado ao lado, como <arquivo>.fv-old. */
function syncTemplate(ctx) {
  const prev = loadState(ctx).files ?? {};
  const next = {};
  const kept = [];
  let written = 0;
  const edited = (dest, key) => exists(dest) && prev[key] && sha(fs.readFileSync(dest)) !== prev[key];
  for (const { src, rel } of templateEntries(ctx)) {
    const key = rel.split(path.sep).join("/");
    const dest = path.join(ctx.studioDir, rel);
    const content = fs.readFileSync(src);
    next[key] = sha(content);
    if (exists(dest) && sha(fs.readFileSync(dest)) === next[key]) continue;
    if (edited(dest, key)) {
      fs.copyFileSync(dest, `${dest}.fv-old`);
      kept.push(`${key}.fv-old`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
    written++;
  }
  for (const key of Object.keys(prev).filter((k) => !(k in next))) {
    const dest = path.join(ctx.studioDir, key); // arquivo de uma versão antiga que não existe mais
    if (!exists(dest)) continue;
    if (edited(dest, key)) {
      fs.renameSync(dest, `${dest}.fv-old`);
      kept.push(`${key}.fv-old`);
    } else fs.rmSync(dest);
  }
  for (const d of ["tmp", "out"]) fs.mkdirSync(path.join(ctx.studioDir, d), { recursive: true });
  return { files: next, written, kept };
}

async function npmInstall(ctx, state) {
  const lock = path.join(ctx.studioDir, "package-lock.json");
  const lockHash = exists(lock) ? sha(fs.readFileSync(lock)) : null;
  if (hasNodeModules(ctx) && state.lockHash && state.lockHash === lockHash) {
    out("   dependências npm já instaladas");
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
  if (!sys) return { ok: false, system: "python", detail: "Python 3.9+ não encontrado" };
  const vpy = venvPython(studio);
  const venvDir = path.join(studio, ".venv");
  if (!exists(vpy)) {
    if (exists(venvDir)) fs.rmSync(venvDir, { recursive: true, force: true }); // venv quebrado de tentativa anterior
    out(`   criando .venv com Python ${sys.version}`);
    const r = sh(sys.cmd, [...sys.args, "-m", "venv", venvDir]);
    if (r.status !== 0) {
      out(`   ! venv indisponível (${firstLine(r.stderr || r.stdout)}); tentando alternativa`);
      if (exists(venvDir)) fs.rmSync(venvDir, { recursive: true, force: true });
    }
  }
  if (exists(vpy)) {
    const code = await liveAsync(vpy, ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", "--upgrade", ...PY_PACKAGES]);
    // pacote instalado com o binário estragado (download cortado, antivírus): o pip acha que está tudo certo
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
    detail: process.platform === "linux" ? "faltam python3-venv/python3-pip no sistema" : "não foi possível criar o ambiente Python",
  };
}

function ensureChromium(ctx) {
  if (process.env.FV_CHROMIUM_EXECUTABLE || process.env.FV_BROWSER_CHANNEL || process.env.FV_SKIP_BROWSER_DOWNLOAD === "1") {
    out("   usando o navegador definido por variável de ambiente (sem download)");
  } else {
    saveState(ctx, { browserChannel: undefined });
    const cli = path.join(ctx.studioDir, "node_modules", "playwright", "cli.js");
    if (live(process.execPath, [cli, "install", "--no-shell", "chromium"], { cwd: ctx.studioDir }) !== 0) {
      out("   ! o download do Chromium falhou: procurando o Edge ou o Chrome deste computador");
      const channel = ["msedge", "chrome"].find((c) => chromiumLaunchTest(ctx, { FV_BROWSER_CHANNEL: c }).ok);
      if (channel) saveState(ctx, { browserChannel: channel });
    }
  }
  const t = chromiumLaunchTest(ctx);
  if (t.ok) return { ok: true, detail: `${browserEnv(ctx).FV_BROWSER_CHANNEL ?? "Chromium"} ${t.version}` };
  if (t.missingLibs && process.platform === "linux") return { ok: false, system: "chromium-deps", detail: t.error };
  return { ok: false, detail: t.error };
}

async function setup(ctx, opts) {
  if (!ctx.templateDir || !exists(ctx.templateDir)) {
    out("Template do estúdio não encontrado: rode o setup pelo fv.mjs da skill (pasta da skill/scripts/fv.mjs).");
    return 1;
  }
  if (nodeMajor() < MIN_NODE) {
    out(`Node.js ${process.version} e antigo demais: instale o Node 20+ (https://nodejs.org) e rode de novo.`);
    return 3;
  }
  const firstRun = !exists(path.join(ctx.studioDir, "package.json"));
  out(firstRun ? "\n/feature-video :: PRIMEIRA EXECUÇÃO neste projeto - preparando tudo (alguns minutos na 1a vez)" : "\n/feature-video :: verificando e atualizando o estúdio");
  out(`  projeto: ${ctx.projectRoot}`);
  const step = (n, title) => out(`\n[${n}/3] ${title}`);

  step(1, "Estúdio .feature-video-studio/");
  fs.mkdirSync(ctx.studioDir, { recursive: true });
  const synced = syncTemplate(ctx);
  saveState(ctx, { skillDir: ctx.skillDir, files: synced.files });
  out(`   ${synced.written} arquivo(s) copiado(s)/atualizado(s)`);
  if (synced.kept.length) out(`   ! arquivos do estúdio que tinham sido editados voltaram ao da skill; a versão editada ficou em: ${synced.kept.join(", ")}`);

  step(2, "Dependências, ao mesmo tempo: npm (Playwright, TypeScript) e Python (edge-tts, FFmpeg)");
  const [npmRes, py] = await Promise.all([npmInstall(ctx, loadState(ctx)), ensurePython(ctx)]);
  out(py.ok ? `   edge-tts pronto (${py.mode})` : `   !! ${py.detail}`);
  const media = resolveMedia(ctx.studioDir);
  out(media ? `   FFmpeg ${media.source}` : "   !! FFmpeg não encontrado");
  if (!npmRes.ok) {
    out("\n!! npm falhou. Verifique a internet/proxy do npm e rode o setup de novo.");
    return 1;
  }
  saveState(ctx, { lockHash: npmRes.lockHash, ffmpegTried: py.ok });

  step(3, "Chromium do Playwright (gravação e render)");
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
      out("chromium-deps só é necessário no Linux.");
      return 0;
    }
    const cli = path.join(ctx.studioDir, "node_modules", "playwright", "cli.js");
    cmd = `${quote(process.execPath)} ${quote(cli)} install-deps chromium`;
  } else {
    out("Uso: node fv.mjs install-system <python|chromium-deps>");
    return 1;
  }
  if (!cmd) {
    out("Não reconheci o gerenciador de pacotes. Instale o Python 3.9+ (com venv e pip) manualmente.");
    return 1;
  }
  out(`Executando: ${cmd}`);
  if (!IS_WIN && /\bsudo\b/.test(cmd) && process.getuid?.() !== 0 && !process.stdin.isTTY) {
    out("(este comando usa sudo e pode pedir senha: se o agente não tiver terminal interativo, peça ao usuário para rodá-lo)");
  }
  const code = live(cmd, [], { shell: true, cwd: ctx.projectRoot });
  out(code === 0 ? "\nInstalado. Agora rode o setup de novo." : `\nO comando terminou com código ${code}.`);
  return code;
}

/* ------------------------------------------------------------------ */
/* run                                                                 */
/* ------------------------------------------------------------------ */

const scriptPath = (ctx) => path.join(ctx.studioDir, "tmp", "roteiro.ts");
const manifestPath = (ctx) => path.join(ctx.studioDir, "tmp", "manifest.json");
/** Endereço do app, como o roteiro conferido declarou. */
const appUrl = (ctx) => String(readJson(path.join(ctx.studioDir, "tmp", "falas.json"))?.app ?? "");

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

/** Comando da narração: a voz pronta (Edge) ou a clonada, conforme a escolha do usuário. */
function ttsCommand(ctx, ...args) {
  const runner = pythonRunner(ctx.studioDir);
  if (!runner) return null;
  const quick = voiceQuick();
  const env = { ...process.env, ...runner.env, ...mediaEnv(ctx), FV_HOME, ...(quick.ready ? { FV_VOICE_PYTHON: voicePython(), FV_VOICE_ENGINE: quick.engine } : {}), PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" };
  return { cmd: runner.cmd, args: [...runner.args, path.join(ctx.studioDir, "scripts", "generate_tts.py"), ...args], opts: { cwd: ctx.studioDir, env } };
}

async function runTts(ctx, signal) {
  const c = ttsCommand(ctx);
  if (c) return liveAsync(c.cmd, c.args, { ...c.opts, signal });
  out(`[voz] o Python do estúdio não está pronto. Rode: node ${fvRef(ctx)} setup`);
  return 2;
}

/** Pico de memória da voz clonada enquanto fala, em MB: o modelo de voz mais o Whisper que confere. */
const VOICE_MB = { pocket: 2300, omni: 2500 };

/** Memória que a voz vai pedir nesta geração. Voz pronta, ou frases já faladas, não pedem nada. */
function voiceMemory(ctx) {
  const c = currentVoice()?.kind === "clone" && ttsCommand(ctx, "--faltam");
  return c && Number(sh(c.cmd, c.args, c.opts).stdout) ? VOICE_MB[voiceQuick().engine] : 0;
}

/** Memória que dá para usar agora, em MB. */
function freeMb() {
  // no Mac, "livre" não conta o cache, que o sistema devolve na hora: sem isto, só um navegador gravaria por vez
  const stat = process.platform === "darwin" ? String(sh("vm_stat", []).stdout) : "";
  const pages = [...stat.matchAll(/^Pages (?:free|inactive|speculative):\s+(\d+)/gm)].reduce((n, m) => n + Number(m[1]), 0);
  return Number(process.env.FV_FREE_MB) || (pages * Number(/page size of (\d+)/.exec(stat)?.[1] ?? 0) || (process.availableMemory?.() ?? os.freemem())) / 2 ** 20;
}

/** Apaga o que foi gerado. O roteiro e a sessão de login ficam (com --all, some tudo de tmp/). Os vídeos prontos em out/ ficam. */
function clean(ctx, all) {
  const tmp = path.join(ctx.studioDir, "tmp");
  const keep = /\.(ts|js|mjs)$|^sessao\.json$/;
  for (const n of exists(tmp) ? fs.readdirSync(tmp) : []) if (all || !keep.test(n)) fs.rmSync(path.join(tmp, n), { recursive: true, force: true });
  out(`[clean] arquivos temporários apagados${all ? ", inclusive o roteiro" : ""}. Os vídeos prontos continuam em out/.`);
  return 0;
}

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"];
const isLocal = (url) => url.startsWith("file:") || (URL.canParse(url) && (LOCAL_HOSTS.includes(new URL(url).hostname) || new URL(url).hostname.endsWith(".localhost")));

/** O que não é código do app: o estúdio e a própria skill, instalada na pasta de qualquer agente. */
const NOT_APP = [`:(top,exclude,glob)**/${STUDIO_DIRNAME}/**`, ":(top,exclude)*skills/feature-video*", ":(top,exclude)*skills-lock.json", ":(top,exclude).claude", ":(top,exclude).agents"];

/** Projeto sem git (TFVC, SVN, pasta solta): o tamanho e a data dos arquivos dizem se o app mudou. Vazio se forem arquivos demais. */
function filesState(root) {
  const skipDir = /^(\..*|node_modules|bin|obj|target|vendor|packages|venv|__pycache__|logs?)$/i;
  const skipFile = /\.(log|db|sqlite3?|[ml]df|pid|tmp)$|-(wal|shm|journal)$/i; // o app grava neles enquanto roda
  const h = crypto.createHash("sha256");
  const until = Date.now() + 5000;
  for (const dirs = [root]; dirs.length; ) {
    if (Date.now() > until) return "";
    const dir = dirs.pop();
    try {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, e.name);
        if (e.isDirectory() && !skipDir.test(e.name)) dirs.push(file);
        if (!e.isFile() || skipFile.test(e.name)) continue;
        const st = fs.statSync(file);
        h.update(`${file}:${st.size}:${st.mtimeMs}\n`);
      }
    } catch {
      h.update(dir); // sem permissão, ou o arquivo sumiu agora
    }
  }
  return h.digest("hex");
}

/**
 * Código do app que está sendo gravado: `state` (commit + mudanças locais) diz se uma gravação continua valendo, `label`
 * vai escrito no vídeo. Vazio para app remoto: ali não dá para saber que versão está no ar.
 */
function appVersion(ctx) {
  const url = appUrl(ctx);
  if (!isLocal(url)) return null;
  const git = (...args) => spawnSync("git", [...args, "--", ":/", ...NOT_APP], { cwd: ctx.projectRoot, windowsHide: true, maxBuffer: 1 << 28 });
  const head = sh("git", ["rev-parse", "--short", "HEAD"], { cwd: ctx.projectRoot });
  const diff = git("diff", "HEAD", "--binary");
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z");
  if (head.status || diff.status || untracked.status) return { state: filesState(ctx.projectRoot), label: "" };
  const h = crypto.createHash("sha256").update(`${head.stdout}${url}`).update(diff.stdout);
  const news = String(untracked.stdout).split("\0").filter(Boolean);
  for (const rel of news) {
    const file = path.join(ctx.projectRoot, rel);
    try {
      const st = fs.statSync(file);
      h.update(rel).update(st.size > 5e6 ? `${st.size}:${st.mtimeMs}` : fs.readFileSync(file));
    } catch {
      h.update(rel);
    }
  }
  return { state: h.digest("hex"), label: `${head.stdout.trim()}${diff.stdout.length || news.length ? " com mudanças locais" : ""}` };
}

function fmtSec(sec) {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** null = respondeu (mesmo com erro de certificado: o navegador do roteiro pode aceitar). Senão, o motivo. */
async function unreachable(url) {
  if (!/^https?:/.test(url)) return null;
  try {
    await fetch(url, { signal: AbortSignal.timeout(4000), redirect: "manual" });
    return null;
  } catch (e) {
    const code = e?.cause?.code ?? e?.name ?? "";
    return /CERT|SSL|TLS|SIGNED|EPROTO/i.test(code) ? null : code || "sem resposta";
  }
}

/** App local parado: sobe o script dev/start do projeto e espera o endereço responder (até 90 s). */
async function ensureAppRunning(ctx, url = appUrl(ctx)) {
  const why = await unreachable(url);
  if (!why) return {};
  if (!isLocal(url)) {
    out(`   aviso: ${url} não respondeu ao comando (${why}). Se o navegador também não abrir, confira o endereço, a VPN e o proxy.`);
    return {}; // o navegador usa o proxy do sistema, que o Node não enxerga
  }
  const pkg = readJson(path.join(ctx.projectRoot, "package.json"));
  const script = ["dev", "start", "serve"].find((n) => pkg?.scripts?.[n]);
  if (!script) return { error: `o app não está no ar em ${url}. Suba o app e rode de novo.` };
  out(`   o app não responde em ${url}: subindo "npm run ${script}"...`);
  const child = spawn(`npm run ${script}`, { cwd: ctx.projectRoot, shell: true, stdio: "ignore", detached: !IS_WIN, windowsHide: true });
  child.unref();
  const stop = () => {
    if (IS_WIN) return killTree(child);
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* já terminou */
    }
  };
  for (let i = 0; i < 90; i++) {
    if (!(await unreachable(url))) return { stop };
    await new Promise((r) => setTimeout(r, 1000));
  }
  stop();
  return { error: `o app não respondeu em ${url} depois de "npm run ${script}". Suba o app e rode de novo.` };
}

/** Sem voz escolhida, ou com a voz clonada sem motor pronto: para ANTES de gastar tempo (a skill pergunta ao usuário). */
function voiceGate(ctx) {
  const fv = fvRef(ctx);
  if (!voiceChosen()) {
    out("\nVOZ AINDA NÃO ESCOLHIDA: pergunte ao usuário qual voz usar antes de gerar o vídeo.");
    out(`  Opções: a voz dele (gravar agora: node ${fv} voice), uma voz pronta (node ${fv} voice use antonio|francisca)`);
    out("STATUS: NEEDS_VOICE");
    return 4;
  }
  const cur = currentVoice();
  if (cur.kind !== "clone") return 0;
  const info = voiceQuick();
  if (!info.voices.some((v) => v.name === cur.id)) {
    out(`\nA voz clonada "${cur.id}" não existe neste computador. Rode: node ${fv} voice`);
    out("STATUS: NEEDS_VOICE");
    return 4;
  }
  if (!info.ready || info.engine !== pickVoiceEngine().engine) {
    if (info.ready && exists(VOICE_VENV)) fs.rmSync(VOICE_VENV, { recursive: true, force: true });
    const code = voiceSetup(ctx);
    if (code !== 0) {
      out(`\nA voz clonada ainda não está pronta: rode node ${fv} voice setup e veja a mensagem.`);
      out("STATUS: NEEDS_VOICE");
      return 4;
    }
  }
  return 0;
}

/** Código de saída de um erro que o motor não previu (studio/scripts/media.ts). */
const INTERNAL = 70;

/** Um comando, o vídeo inteiro. Cada etapa confere o próprio resultado e para com a lista do que corrigir. */
async function runAll(ctx) {
  const t0 = Date.now();
  const gate = voiceGate(ctx);
  if (gate) return gate;
  const times = {};
  const step = async (name, env, signal) => {
    const t = Date.now();
    let code = await runStep(ctx, name, env, signal);
    if (code === INTERNAL && !signal?.aborted) {
      out(`[${name}] erro interno: tentando mais uma vez`);
      code = await runStep(ctx, name, env, signal);
    }
    times[name] = Math.round((Date.now() - t) / 100) / 10;
    return code;
  };
  const stop = (code) => {
    if (code === INTERNAL) {
      out("\nPAROU por um erro interno da skill, que se repetiu. O roteiro não é a causa: não mude nada nele.");
      out("Mostre as linhas do ERRO INTERNO ao usuário e o endereço para avisar: https://github.com/morettto/feature-video/issues");
      return code;
    }
    out(`\nPAROU: corrija tudo que está listado acima e rode de novo: node ${fvRef(ctx)} run all`);
    out("(só o que mudou é refeito)");
    return code || 1;
  };

  const wrong = await step("check");
  if (wrong) return stop(wrong);
  const app = await ensureAppRunning(ctx);
  if (app.error) {
    out(`\n[tela] ${app.error}`);
    return stop();
  }
  const version = appVersion(ctx);
  const env = { FV_REUSE: "1", FV_APP_STATE: version?.state ?? "", FV_COMMIT: version?.label ?? "" };
  // enquanto a voz clonada fala, a gravação abre menos navegadores; sem memória para as duas, a voz espera a gravação
  const voiceMb = voiceMemory(ctx);
  const free = freeMb();
  const apart = voiceMb > 0 && free < voiceMb + 500;
  if (apart) out(`[voz] pouca memória livre (${Math.round(free)} MB): primeiro a gravação, depois a voz`);
  // gravação com problema interrompe a voz: o roteiro vai mudar, e as frases já faladas ficam guardadas
  const giveUp = new AbortController();
  const speak = () => step("tts", {}, giveUp.signal);
  try {
    const film = step("record", { ...env, FV_FREE_MB: String(apart ? free : free - voiceMb) }).then((code) => {
      if (code) giveUp.abort();
      return code;
    });
    const [voice, screen] = await Promise.all([apart ? film.then((code) => code || speak()) : speak(), film]);
    if (screen || voice) return stop(screen || voice);
  } finally {
    app.stop?.();
  }
  for (const name of ["sync", "render", "evidence"]) {
    const code = await step(name, env);
    if (code) return stop(code);
  }

  const total = (Date.now() - t0) / 1000;
  writeJson(path.join(ctx.studioDir, "tmp", "tempos.json"), { ...times, total });
  const m = readJson(manifestPath(ctx));
  const dir = path.join(ctx.studioDir, m.out);
  const label = { check: "roteiro", tts: "voz", record: "gravação", sync: "encaixe", render: "montagem", evidence: "provas" };
  let at = 0;
  const starts = Object.fromEntries(m.chapters.map((c) => [c.id, [at, (at += c.frames)][0]]));
  out("\nVIDEO PRONTO");
  out(`  vídeo      ${path.join(dir, `${path.basename(dir)}.mp4`)}  (${fmtSec(at / 30)}, ${(fs.statSync(path.join(dir, `${path.basename(dir)}.mp4`)).size / 2 ** 20).toFixed(1).replace(".", ",")} MB)`);
  out(`  legendas   ${path.join(dir, `${path.basename(dir)}.srt`)}`);
  out(`  provas     ${path.join(dir, "prints", "index.html")}  (prints.md cola no PR ou no item de trabalho)`);
  out(`  conferir   ${path.join(dir, "auditoria")}  (um quadro de cada passo: olhe todas as folhas antes de entregar)`);
  m.criteria.forEach((c, i) => out(`  ${fmtSec(starts[c.id] / 30).padStart(6)}     ${i + 1}. ${c.name}`));
  out(`  voz        ${m.voice}`);
  for (const n of m.notes) out(`  atenção    ${n}`);
  if (!version?.state && Date.parse(m.recordedAt) < t0) out(`  atenção    parte das telas foi gravada às ${new Date(m.recordedAt).toLocaleTimeString("pt-BR", { timeStyle: "short" })} e reaproveitada. Se o sistema mudou depois disso, rode "run clean" e gere de novo`);
  out(`  tempo      ${fmtSec(total)}  (${Object.entries(times).map(([k, v]) => `${label[k]} ${String(v).replace(".", ",")}s`).join(", ")})`);
  return 0;
}

/** Etapas que são um script do estúdio. */
const STEP_SCRIPT = { check: "check", login: "login", look: "look", record: "record", sync: "sync", render: "render", evidence: "evidence" };
const RUN_STEPS = ["all", "tts", "clean", ...Object.keys(STEP_SCRIPT)];
/** Muito acima do normal até em computador fraco: passou disso, travou. */
const STEP_LIMIT_MIN = { check: 2, login: 15, look: 5, record: 30, sync: 5, render: 20, evidence: 5 };

async function runStep(ctx, name, moreEnv = {}, signal, args = []) {
  if (name === "tts") return runTts(ctx, signal);
  const env = { ...process.env, ...mediaEnv(ctx), ...browserEnv(ctx), FV_FREE_MB: String(freeMb()), ...moreEnv };
  const bin = (...p) => path.join(ctx.studioDir, "node_modules", ...p);
  const opts = { cwd: ctx.studioDir, env, limitMin: Number(process.env.FV_STEP_LIMIT_MIN) || STEP_LIMIT_MIN[name] };
  const script = liveAsync(process.execPath, [bin("tsx", "dist", "cli.mjs"), `scripts/${STEP_SCRIPT[name]}.ts`, ...args], opts);
  if (name !== "check") return script;
  const types = liveAsync(process.execPath, [bin("typescript", "bin", "tsc"), "--noEmit"], opts);
  return (await script) || (await types);
}

/** Passeio pelo app antes de escrever o roteiro. */
async function look(ctx, args) {
  const url = args.find((a) => /^https?:/.test(a)) || appUrl(ctx);
  const app = url ? await ensureAppRunning(ctx, url) : {};
  if (app.error) {
    out(`[olhar] ${app.error}`);
    return 1;
  }
  try {
    return await runStep(ctx, "look", {}, undefined, args);
  } finally {
    app.stop?.();
  }
}

/** Antes de qualquer etapa: estúdio antigo, editado ou sem FFmpeg é consertado sozinho, sem depender do agente. */
async function runRepaired(ctx, args, opts) {
  if (!RUN_STEPS.includes(args[0])) {
    out(`Etapa desconhecida "${args[0] ?? ""}". Use: ${RUN_STEPS.join(" | ")}`);
    return 1;
  }
  const broken = !hasNodeModules(ctx) || !resolveMedia(ctx.studioDir) || changedFiles(ctx).length > 0;
  if (!broken || !ctx.templateDir || process.env.FV_REPAIRED) return runLocked(ctx, args[0], args.slice(1), opts);
  out("Estúdio desatualizado, alterado ou incompleto: preparando de novo antes de continuar.");
  const code = await setup(ctx, opts);
  if (code !== 0) return code;
  return live(process.execPath, [path.join(ctx.studioDir, "scripts", "fv.mjs"), "run", ...args], { cwd: ctx.projectRoot, env: { ...process.env, FV_REPAIRED: "1" } });
}

/** Uma geração por vez em cada projeto: duas ao mesmo tempo escreveriam nos mesmos arquivos. */
async function runLocked(ctx, name, extra, opts) {
  if (!hasNodeModules(ctx) || !resolveMedia(ctx.studioDir)) {
    out(`O estúdio não está pronto neste projeto (dependências ou FFmpeg). Rode: node ${fvRef(ctx)} setup`);
    return 2;
  }
  if (name === "clean") return clean(ctx, opts.all || extra.includes("--all"));
  if (!["login", "look"].includes(name) && !exists(scriptPath(ctx))) {
    out("Falta o roteiro: .feature-video-studio/tmp/roteiro.ts (formato em references/roteiro.md, na pasta da skill).");
    return 1;
  }
  const lock = path.join(ctx.studioDir, "tmp", "em-andamento.json");
  const other = readJson(lock);
  if (other && other.pid !== process.pid && pidAlive(other.pid) && Date.now() - other.at < 2 * 3600_000) {
    out(`Já há uma geração em andamento neste projeto (processo ${other.pid}, há ${fmtSec((Date.now() - other.at) / 1000)}). Espere ela terminar.`);
    return 5;
  }
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  writeJson(lock, { pid: process.pid, at: Date.now() });
  try {
    // o resto do computador tem preferência: os processos filhos herdam a prioridade baixa
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    /* sem permissão: segue na prioridade normal */
  }
  try {
    return await (name === "all" ? runAll(ctx) : name === "look" ? look(ctx, extra) : runStep(ctx, name, {}, undefined, extra));
  } finally {
    fs.rmSync(lock, { force: true });
  }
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
/** Grava a escolha do usuário (vale para todos os projetos do computador). */
const chooseVoice = (patch) => setFvConfig({ ...patch, voiceChosenAt: new Date().toISOString() });
/** Apaga a voz e as gravações que deram origem a ela. */
function deleteVoice(name) {
  fs.rmSync(path.join(FV_HOME, "voices", name), { recursive: true, force: true });
  const dir = path.join(FV_HOME, "recordings");
  const mine = new RegExp(`^${name}-\\d{13}(-\\d+)?\\.wav$`);
  for (const f of exists(dir) ? fs.readdirSync(dir) : []) if (mine.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  if (fvConfig().voiceClone === name) setFvConfig({ voiceClone: null, voiceChosenAt: null });
}
/** O usuário já escolheu a voz alguma vez? (sem isso o vídeo NÃO é gerado: a skill pergunta antes) */
const voiceChosen = () => !!(fvConfig().voiceChosenAt || fvConfig().voiceClone);
const voiceEnv = () => ({ ...process.env, FV_HOME, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", ...(readJson(path.join(FV_HOME, "voice-ready.json"))?.engine ? { FV_VOICE_ENGINE: readJson(path.join(FV_HOME, "voice-ready.json")).engine } : {}) });

/** Pasta com voice_clone.py + voice_studio.html (skill primeiro, cópia do estúdio como plano B). */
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

/** Restos de motores antigos (OpenVoice, Qwen, Pocket): caches da própria skill, nunca as vozes gravadas. */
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
 * Motor da voz clonada pelo hardware (o usuário não precisa saber):
 *   omni   (OmniVoice, voz praticamente igual): GPU NVIDIA >= 4 GB, ou CPU >= 16 threads com >= 16 GB de RAM
 *   pocket (Pocket TTS, leve, qualquer notebook): o resto
 * FV_VOICE_ENGINE ou `voice engine <omni|pocket>` forçam.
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

/** Instala o motor de voz do nível deste computador (uma vez, sem conta nem login). */
function voiceSetup(ctx) {
  out("\n/feature-video :: preparando a voz clonada (uma vez por computador, serve para todos os projetos)");
  if (!voiceScriptsDir(ctx)) {
    out("!! arquivos da voz não encontrados na skill. Atualize a skill (npx skills add morettto/feature-video).");
    return 1;
  }
  const sys = findSystemPython();
  if (!sys || sys.minor < 10) {
    out(`!! a voz precisa do Python 3.10+. Peça permissão ao usuário e rode: node ${fvRef(ctx)} install-system python`);
    return 3;
  }
  const hw = pickVoiceEngine();
  const label = hw.engine === "omni" ? `fiel (OmniVoice, ${hw.gpu ? `GPU NVIDIA ${Math.round(hw.vram / 1024)} GB` : `CPU ${hw.threads} threads`})` : `leve (Pocket TTS, CPU ${hw.threads} threads, ${hw.ramGb} GB)`;
  out(`  hardware: ${hw.threads} threads, ${hw.ramGb} GB de RAM${hw.vram ? `, NVIDIA ${Math.round(hw.vram / 1024)} GB` : ""}  ->  motor ${label}${hw.forced ? " (escolhido)" : ""}`);
  out(`\n[1/2] Ambiente Python da voz`);
  // ambiente que não roda (o Python dele foi desinstalado) ou feito com um Python novo demais: refaz com o atual
  const made = Number(sh(voicePython(), ["-c", "import sys; print(sys.version_info[1])"]).stdout);
  if (!made || (made > LAST_PYTHON && sys.minor <= LAST_PYTHON)) {
    fs.mkdirSync(FV_HOME, { recursive: true });
    if (exists(VOICE_VENV)) fs.rmSync(VOICE_VENV, { recursive: true, force: true });
    const r = sh(sys.cmd, [...sys.args, "-m", "venv", VOICE_VENV]);
    if (r.status !== 0 || !exists(voicePython())) {
      out(`!! não consegui criar o ambiente (${firstLine(r.stderr || r.stdout)}).${process.platform === "linux" ? " Falta o python3-venv: rode install-system python." : ""}`);
      return 3;
    }
  }
  const pip = (args) => live(voicePython(), ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", ...args]);
  const has = (mods) => sh(voicePython(), ["-c", `import ${mods}`], { env: voiceEnv() }).status === 0;
  const fail = () => {
    if (sys.minor > LAST_PYTHON) {
      const fix = process.platform === "linux" ? `instalar também o Python 3.${LAST_PYTHON}, que fica ao lado do atual` : `rodar: node ${fvRef(ctx)} install-system python`;
      out(`!! o Python ${sys.version} é novo demais para os pacotes da voz. Peça permissão ao usuário para ${fix}. Depois, rode \`voice setup\` de novo.`);
      return 3;
    }
    out("!! falhou ao instalar o motor de voz. Verifique a internet e rode `voice setup` de novo.");
    return 1;
  };
  // Conferência da fala (Whisper) e áudio: os dois motores usam.
  // `--only-binary`: sem pacote pronto para este Python, falha na hora em vez de tentar compilar.
  if (!has("faster_whisper, soundfile, scipy, numpy") && pip(["--only-binary=:all:", "faster-whisper", "soundfile", "scipy", "numpy", "huggingface_hub"]) !== 0) return fail();
  if (hw.engine === "pocket") {
    if (!has("onnxruntime, sentencepiece") && pip(["--only-binary=:all:", "onnxruntime", "sentencepiece"]) !== 0) return fail();
  } else {
    if (!has("torch, torchaudio")) {
      // GPU: roda CUDA. Sem GPU: roda CPU (no Linux a roda CPU tem ~200 MB; a padrão traz CUDA, ~3 GB).
      const index = hw.gpu ? "https://download.pytorch.org/whl/cu126" : process.platform === "linux" ? "https://download.pytorch.org/whl/cpu" : null;
      let code = pip(["torch", "torchaudio", ...(index ? ["--index-url", index] : [])]);
      if (code !== 0 && index) code = pip(["torch", "torchaudio"]);
      if (code !== 0) return fail();
    }
    if (!has("omnivoice, pydub, transformers")) {
      // sem as dependências de demo/treino do OmniVoice (gradio, tensorboard...): só o que a voz usa
      if (pip(["transformers>=5.3,<6", "accelerate", "pydub", "audioop-lts; python_version>='3.13'"]) !== 0 || pip(["--no-deps", "omnivoice==0.2.1"]) !== 0) return fail();
    }
    // Whisper na GPU (int8_float16) é ~3x mais rápido; as DLLs CUDA vêm destes pacotes. Se falhar, cai para CPU.
    if (hw.gpu && !has("nvidia.cublas, nvidia.cudnn")) {
      pip(["nvidia-cublas-cu12", "nvidia-cudnn-cu12"]);
    }
  }
  out(`\n[2/2] Modelos (${hw.engine === "omni" ? "voz ~3,3 GB" : "voz ~165 MB"} + conferência da fala ~1,6 GB, só na 1a vez, sem login)`);
  const code = voicePy(ctx, ["fetch"], { env: { ...voiceEnv(), FV_VOICE_ENGINE: hw.engine } });
  if (code !== 0) return code;
  writeJson(READY_MARK(), { engine: hw.engine, gpu: hw.gpu, threads: hw.threads, ramGb: hw.ramGb, at: new Date().toISOString() });
  removeOldVoiceEngine();
  out(`\nOK - voz clonada pronta: motor ${label}.`);
  return 0;
}

const CONSENT_TEXT = "a voz é minha ou tenho autorização da pessoa para cloná-la e usá-la nos vídeos";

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
  { id: "pt-BR-AntonioNeural", label: "Antonio", desc: "Masculina, clara e firme", gender: "m" },
  { id: "pt-BR-FranciscaNeural", label: "Francisca", desc: "Feminina, calorosa e acolhedora", gender: "f" },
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
    all.push({ id: v.id, label: name, desc: `${female ? "Feminina" : "Masculina"}${/Multilingual/.test(v.id) ? ", multilíngue" : ""}`, gender: female ? "f" : "m" });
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
    /* sem rede: só as garantidas */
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
  if (!readJson(path.join(dir, "profile.json"))) return { error: "voz não encontrada" };
  const file = path.join(dir, "preview-omni.mp3");
  if (exists(file)) return { file };
  if (!voiceQuick().deps) return { error: "motor de voz não instalado" };
  const tmp = path.join(FV_HOME, `tmp-preview-${id}`);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const jobs = path.join(tmp, "jobs.json");
    writeJson(jobs, [{ id: "preview", group: "preview", text: PREVIEW_TEXT, say: PREVIEW_TEXT, dst: path.join(tmp, "clone.wav") }]);
    const r = await shAsync(voicePython(), [voiceScript(ctx), "speak", "--name", id, "--jobs", jobs], { env: voiceEnv(), timeout: 1_200_000 });
    if (r.status !== 0 || !exists(path.join(tmp, "clone.wav"))) return { error: firstLine(r.stderr) || "a voz clonada falhou" };
    const c = await ffmpeg(["-i", path.join(tmp, "clone.wav"), "-ar", "48000", "-c:a", "libmp3lame", "-b:a", "192k", file]);
    return c.status === 0 ? { file } : { error: "ffmpeg falhou" };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Página única no navegador: ouvir e escolher vozes prontas, as clonadas, ou gravar a própria voz. */
async function voiceStudio(ctx, opts = {}) {
  const http = await import("node:http");
  const dir = voiceScriptsDir(ctx);
  if (!dir) {
    out("Arquivos do seletor de voz não encontrados: atualize a skill (npx skills add morettto/feature-video).");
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
    out("[voz] preparando o motor de voz em segundo plano (só na 1a vez)...");
    const fd = fs.openSync(setupLog, "a");
    const child = spawn(process.execPath, [path.join(HERE, "fv.mjs"), "voice", "setup", "--project", ctx.projectRoot], { stdio: ["ignore", fd, fd], windowsHide: true });
    child.on("exit", (code) => {
      setup.running = false;
      setup.error = code !== 0;
      out(code === 0 ? "[voz] motor de voz pronto" : `[voz] a preparação falhou (veja ${setupLog})`);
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
        if (req.method === "GET" && url.pathname === "/fonte.woff2") {
          res.writeHead(200, { "content-type": "font/woff2" });
          return res.end(fs.readFileSync(path.join(dir, "..", "assets", "hanken-grotesk.woff2")));
        }
        if (req.method === "GET" && url.pathname === "/state") {
          const info = voiceQuick();
          return json(200, {
            current: currentVoice(),
            chosen: voiceChosen(),
            builtins: edgeVoices(),
            clones: info.voices.map((v) => ({ id: v.name, label: v.name, desc: `Clonada de ${Math.round(v.speechSeconds)} segundos de fala` })),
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
          else return json(400, { ok: false, error: "voz inválida" });
          out(`[voz] voz dos vídeos: ${voiceLabel()}`);
          return json(200, { ok: true });
        }
        if (req.method === "POST" && url.pathname === "/prepare") {
          startSetup();
          return json(200, { ok: true });
        }
        if (req.method === "POST" && url.pathname === "/remove") {
          const { id } = JSON.parse(String(await readBody(req)) || "{}");
          const v = slugName(id);
          if (!v || !exists(path.join(FV_HOME, "voices", v))) return json(400, { ok: false, error: "voz inválida" });
          deleteVoice(v);
          out(`[voz] voz "${v}" removida, com as gravações dela`);
          return json(200, { ok: true });
        }
        if (req.method === "POST" && url.pathname === "/upload") {
          const voice = slugName(url.searchParams.get("name"));
          if (!voice) return json(400, { ok: false, error: "nome inválido" });
          if (url.searchParams.get("consent") !== "1") return json(400, { ok: false, error: "falta a autorização" });
          if (!voiceQuick().ready) return json(409, { ok: false, error: "o motor de voz ainda não está pronto" });
          const body = await readBody(req);
          const recDir = path.join(FV_HOME, "recordings");
          fs.mkdirSync(recDir, { recursive: true });
          const file = path.join(recDir, `${voice}-${Date.now()}.wav`);
          fs.writeFileSync(file, body);
          out(`[voz] gravação recebida (${(body.length / 1024 / 1024).toFixed(1)} MB). Clonando...`);
          const r = await shAsync(voicePython(), [voiceScript(ctx), "create", "--name", voice, "--audio", file, "--consent", CONSENT_TEXT, "--source", "gravação no navegador"], {
            env: voiceEnv(),
            timeout: 1_800_000,
          });
          for (const line of `${r.stdout}${r.stderr}`.split(/\r?\n/)) if (line.startsWith("[voz]")) out(line);
          if (r.status !== 0) return json(500, { ok: false, error: (`${r.stderr}`.match(/ERRO: (.*)/) ?? [])[1] ?? "a clonagem falhou; veja o terminal" });
          chooseVoice({ voiceClone: voice });
          out(`[voz] pronto: os próximos vídeos saem com a voz "${voice}".`);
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
        idle = setTimeout(() => server.close(() => resolve(0)), 30 * 60_000); // fecha sozinho após 30 min parado
      }
    });
    server.listen(Number(opts.port ?? 0), "127.0.0.1", () => {
      const url = `http://localhost:${server.address().port}/${opts.record ? "#gravar" : ""}`;
      out("\n/feature-video :: voz dos vídeos");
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
  out(`  voz dos vídeos     : ${voiceChosen() ? voiceLabel(cur) : "AINDA NÃO ESCOLHIDA"}`);
  out(`  vozes prontas      : ${edgeVoices().map((v) => v.label.toLowerCase()).join(", ")}`);
  out(`  vozes clonadas     : ${info.voices.length ? info.voices.map((v) => v.name).join(", ") : "nenhuma"}`);
  out(`  motor da voz       : ${info.ready ? `pronto (${info.engine === "omni" ? `fiel, OmniVoice${info.gpu ? " na GPU" : " na CPU"}` : "leve, Pocket TTS"})` : "não instalado (instala sozinho na 1a vez)"}`);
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
      if (exists(VOICE_VENV)) fs.rmSync(VOICE_VENV, { recursive: true, force: true }); // dependências do outro motor
      return voiceSetup(ctx);
    }
    case "clone": {
      if (!voiceQuick().ready) {
        out(`A voz clonada ainda não está pronta neste computador. Rode: node ${fvRef(ctx)} voice`);
        return 2;
      }
      if (!flag("--consent")) {
        out(`Clonar voz exige consentimento. Confirme com o usuário que ${CONSENT_TEXT} e rode de novo com --consent.`);
        return 5;
      }
      const files = args.map((f) => path.resolve(f));
      const missing = files.filter((f) => !exists(f));
      if (!files.length || missing.length) {
        out(missing.length ? `Arquivo não encontrado: ${missing.join(", ")}` : "Uso: voice clone <áudio.(wav|mp3|m4a|ogg)> --name <nome> --consent");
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
        out(`\nPronto: os próximos vídeos saem com a voz "${name}".`);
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
        out(`Voz dos vídeos: ${builtin.label} (${builtin.id}).`);
        return 0;
      }
      const v = slugName(want);
      if (!exists(path.join(FV_HOME, "voices", v, "profile.json"))) {
        out(`A voz "${want}" não existe. Prontas: ${edgeVoices().map((x) => x.label.toLowerCase()).join(", ")}. Clonadas: ${voiceQuick().voices.map((x) => x.name).join(", ") || "nenhuma"}.`);
        return 1;
      }
      chooseVoice({ voiceClone: v });
      out(`Voz dos vídeos: sua voz clonada "${v}".`);
      return 0;
    }
    case "test":
    case "preview": {
      const named = args[0] ? edgeVoices().find((v) => v.label.toLowerCase() === args[0].toLowerCase()) : null;
      const cur = named ? { kind: "builtin", id: named.id } : args[0] ? { kind: "clone", id: slugName(args[0]) } : currentVoice();
      const p = await makePreview(ctx, cur.kind, cur.id);
      if (!p.file) {
        out(`!! não consegui gerar a amostra: ${p.error}`);
        return 1;
      }
      const dest = path.join(ctx.studioDir, "out", `voz-${cur.kind === "clone" ? cur.id : voiceLabel(cur).toLowerCase()}.mp3`);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(p.file, dest);
      out(`Ouça a amostra: ${dest}`);
      return 0;
    }
    case "remove":
    case "delete": {
      const v = slugName(args[0]);
      if (!v || !exists(path.join(FV_HOME, "voices", v))) {
        out(`A voz "${args[0] ?? ""}" não existe.`);
        return 1;
      }
      deleteVoice(v);
      out(`Voz "${v}" removida, com as gravações dela.`);
      return 0;
    }
    default:
      out("Uso: voice            abre o seletor no navegador (ouvir, escolher, gravar a sua voz)");
      out("     voice use <antonio|francisca|nome-clonado>");
      out("     voice status [--json] | test [voz] | clone <áudio> --name <nome> --consent | remove <nome> | setup");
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
        out("demo_project.mjs não encontrado.");
        return 1;
      }
      const mod = await import(pathToFileURL(demo).href);
      return mod.createDemoProject(rest[0] ?? "feature-video-demo", path.dirname(HERE));
    }
    case "go": {
      // Faz o que faltar, na ordem: setup -> voz escolhida -> vídeo completo.
      let status = summarize(collectChecks(ctx, { quick: true }));
      if (status !== "READY") {
        const code = await setup(ctx, opts);
        if (code === 3) return code; // falta algo do sistema: o doctor já disse o que pedir ao usuário
        status = summarize(collectChecks(ctx));
        if (status !== "READY") return code || 2;
      }
      if (!exists(scriptPath(ctx))) {
        out("\nESTUDIO PRONTO. Falta o roteiro deste vídeo: .feature-video-studio/tmp/roteiro.ts (formato em references/roteiro.md, na pasta da skill).");
        if (exists(path.join(ctx.studioDir, "tmp", "storyboard.json"))) out("Há um roteiro da versão 4 em tmp/storyboard.json: aproveite o conteúdo e escreva no formato novo.");
        out(`Depois: node ${fvRef(ctx)} run all`);
        return 0;
      }
      return await runLocked(ctx, "all", [], opts);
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
      out("/feature-video - vídeo narrado que comprova os critérios de aceite\n");
      out("  go                 prepara o ambiente e, com o roteiro escrito, gera o vídeo");
      out("  run all            gera o vídeo (só o que mudou é refeito)");
      out("  run check          confere o roteiro em segundos");
      out("  run look [url] [o que clicar...]   anda pelo app e lista o que há em cada tela, para escrever o roteiro");
      out("  run login [url]    abre o navegador para entrar no sistema (SSO, segundo fator)");
      out("  run <etapa>        tts | record | sync | render | evidence | clean");
      out("  voice              voz dos vídeos: (abre o estúdio) | record | use <nome> | status | clone <áudio> | test | remove");
      out("  doctor | setup     diagnóstico; instala ou atualiza o estúdio do projeto");
      out("  demo <pasta>       cria um projeto de exemplo para experimentar");
      out("\nOpções: --project <pasta>");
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
