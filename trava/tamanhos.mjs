// Todo quadro gravado tem de ter o mesmo tamanho.
import fs from "node:fs"; import path from "node:path";
const tam = (b) => { let i = 2; while (i < b.length) { const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc2) return `${b.readUInt16BE(i + 7)}x${b.readUInt16BE(i + 5)}`; i += 2 + b.readUInt16BE(i + 2); } return "?"; };
for (const app of ["app-clinica", "app-casos"]) { const raiz = `testes/${app}/.feature-video-studio/tmp/raw`; const conta = {}; for (const d of fs.readdirSync(raiz)) if (fs.statSync(path.join(raiz, d)).isDirectory()) for (const f of fs.readdirSync(path.join(raiz, d))) { const t = tam(fs.readFileSync(path.join(raiz, d, f))); (conta[t] ??= []).push(`${d}/${f}`); } console.log("TAMANHOS", app, Object.entries(conta).map(([t, l]) => `${t}: ${l.length} (${l[0]})`).join(" | ")); }
