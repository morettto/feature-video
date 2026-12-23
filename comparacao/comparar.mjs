/** comparar.mjs <pasta da 4.0.0>: a 4.0.0 e a 5.0.0 geram do zero o vídeo do mesmo app, neste computador, uma de cada vez. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
const old = path.resolve(process.argv[2]);
const LEVE = { FV_HOME: path.join(os.homedir(), "fv-leve"), FV_VOICE_ENGINE: "pocket", FV_VOICE_DEVICE: "cpu" };
const V = {
  "4.0.0": { fv: path.join(old, "proj", ".feature-video-studio", "scripts", "fv.mjs"), proj: path.join(old, "proj") },
  "5.0.0": { fv: path.join(root, "skills/feature-video/scripts/fv.mjs"), proj: path.join(root, "testes/app-clinica") },
};
const run = (args, cwd, env, show) =>
  new Promise((done) => {
    let text = "";
    const p = spawn(process.execPath, args, { cwd, env: { ...process.env, FV_REPAIRED: "1", FV_STEP_LIMIT_MIN: "60", FV_TIMEOUT_MS: "10000", PYTHONUTF8: "1", ...env }, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { text += d; if (show) process.stdout.write(d); });
    p.on("close", (code) => done({ code, text }));
  });

const app = spawn(process.execPath, [path.join(root, "testes/app-clinica/server.mjs")], { stdio: "ignore" });
const rows = [];
async function measure(version, voice, env) {
  const { fv, proj } = V[version];
  await fetch("http://localhost:4410/api/reset");
  await run([fv, "run", "clean", "--project", proj], proj, env);
  if (version === "5.0.0") fs.copyFileSync(path.join(proj, "roteiro.ts"), path.join(proj, ".feature-video-studio/tmp/roteiro.ts"));
  const t = Date.now();
  const { code, text } = await run([fv, "run", "all", "--project", proj], proj, env, true);
  const seconds = Math.round((Date.now() - t) / 1000);
  const frames = /(\d+) quadros conferidos/.exec(text), clock = /(\d+):(\d\d) de vídeo/.exec(text);
  const video = frames ? Math.round(frames[1] / 30) : clock ? clock[1] * 60 + +clock[2] : 0;
  rows.push({ sistema: `${os.platform()}-${os.arch()}`, threads: os.cpus().length, ramGb: Math.round(os.totalmem() / 2 ** 30), version, voice, code, seconds, video });
  console.log("MEDIDA " + JSON.stringify(rows.at(-1)));
}
try {
  await new Promise((r) => setTimeout(r, 1500));
  for (const v of ["4.0.0", "5.0.0", "5.0.0", "4.0.0"]) await measure(v, "pronta", {});
  for (const v of process.env.SEM_LEVE ? [] : ["4.0.0", "5.0.0"]) await measure(v, "clonada leve", LEVE);
} finally {
  app.kill();
}
const table = ["| Sistema | Voz | Versão | Tempo (s) | Vídeo (s) | Saída |", "|---|---|---|---|---|---|", ...rows.map((r) => `| ${r.sistema}, ${r.threads} threads, ${r.ramGb} GB | ${r.voice} | ${r.version} | ${r.seconds} | ${r.video} | ${r.code} |`)].join("\n");
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, table + "\n");
process.exit(rows.some((r) => r.code) ? 1 : 0);
