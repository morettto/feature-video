/**
 * demo_project.mjs - cria um projeto de exemplo para experimentar o /feature-video.
 * Uso: node fv.mjs demo <pasta>
 *
 * Gera uma loja "Loja Exemplo" (servidor Node sem dependencias) com historico git:
 *   main                          -> pagina de newsletter simples
 *   feature/newsletter-validacao  -> validacao de e-mail, campo condicional e envio com loader
 * e um FEATURE.md com os criterios de aceite.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SERVER = `import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const port = Number(process.env.PORT || 4173);
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" };

http
  .createServer((req, res) => {
    const url = decodeURIComponent((req.url || "/").split("?")[0]);
    const file = path.join(root, url === "/" ? "index.html" : url);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      return res.end("404");
    }
    res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  })
  .on("error", (err) => {
    console.error(err.code === "EADDRINUSE" ? \`Porta \${port} ocupada: rode com PORT=4174 npm run dev\` : err);
    process.exit(1);
  })
  .listen(port, "127.0.0.1", () => console.log(\`Loja Exemplo rodando em http://localhost:\${port}\`));
`;

const CSS = `:root { font-family: Inter, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; }
* { box-sizing: border-box; }
body { margin: 0; background: #f1f5f9; }
header { background: #fff; border-bottom: 1px solid #e2e8f0; padding: 16px 40px; display: flex; align-items: center; gap: 12px; font-weight: 800; font-size: 18px; }
.logo { width: 30px; height: 30px; border-radius: 9px; background: linear-gradient(135deg, #f97316, #db2777); }
main { max-width: 980px; margin: 36px auto; padding: 0 24px; display: grid; grid-template-columns: 1.1fr 1fr; gap: 28px; align-items: start; }
.hero h1 { font-size: 34px; line-height: 1.15; margin: 8px 0 12px; }
.hero p { color: #475569; font-size: 17px; line-height: 1.55; }
.card { background: #fff; border-radius: 16px; box-shadow: 0 12px 30px rgba(15, 23, 42, 0.08); padding: 26px 28px; }
.card h2 { margin: 0 0 4px; font-size: 20px; }
.card .sub { margin: 0 0 18px; color: #64748b; font-size: 14px; }
label { display: block; font-size: 14px; font-weight: 600; margin: 14px 0 6px; }
input[type="text"], input[type="email"] { width: 100%; padding: 12px 14px; border: 1.5px solid #cbd5e1; border-radius: 10px; font: inherit; font-size: 15px; }
input.invalid { border-color: #ef4444; background: #fef2f2; }
.error { display: none; color: #b91c1c; font-size: 13px; font-weight: 600; margin-top: 6px; }
.error.show { display: block; }
.check { display: inline-flex; align-items: center; gap: 9px; margin-top: 16px; font-size: 14px; font-weight: 500; cursor: pointer; }
.check input { width: 17px; height: 17px; margin: 0; }
#company-field { display: none; }
#company-field.show { display: block; }
button { margin-top: 22px; width: 100%; padding: 13px; border: 0; border-radius: 10px; background: #ea580c; color: #fff; font: inherit; font-size: 16px; font-weight: 700; cursor: pointer; display: flex; gap: 10px; align-items: center; justify-content: center; }
button[disabled] { opacity: 0.85; cursor: progress; }
.spinner { width: 17px; height: 17px; border: 3px solid rgba(255, 255, 255, 0.45); border-top-color: #fff; border-radius: 50%; animation: spin 0.8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.success { display: none; margin-top: 18px; padding: 14px 16px; border-radius: 12px; background: #ecfdf5; color: #065f46; font-weight: 700; border: 1px solid #a7f3d0; }
.success.show { display: block; }
`;

const HTML_BASE = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>Loja Exemplo - Newsletter</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header><div class="logo"></div> Loja Exemplo</header>
  <main>
    <section class="hero">
      <h1>Ofertas que valem a pena, direto no seu e-mail</h1>
      <p>Assine a newsletter e receba cupons exclusivos toda semana.</p>
    </section>
    <section class="card">
      <h2>Assine a newsletter</h2>
      <p class="sub">Leva menos de um minuto.</p>
      <form id="newsletter">
        <label for="name">Nome</label>
        <input id="name" type="text" placeholder="Seu nome">
        <label for="email">E-mail</label>
        <input id="email" type="text" placeholder="voce@exemplo.com">
        <button id="submit" type="submit">Quero receber</button>
        <div id="success" class="success" role="status"></div>
      </form>
    </section>
  </main>
  <script src="/app.js"></script>
</body>
</html>
`;

const JS_BASE = `const form = document.getElementById("newsletter");
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const success = document.getElementById("success");
  success.textContent = "Obrigado!";
  success.classList.add("show");
});
`;

const HTML_FEATURE = HTML_BASE.replace(
  `        <input id="email" type="text" placeholder="voce@exemplo.com">
        <button id="submit" type="submit">Quero receber</button>`,
  `        <input id="email" type="text" placeholder="voce@exemplo.com" autocomplete="off">
        <div id="email-error" class="error" role="alert">Informe um e-mail válido.</div>
        <label class="check"><input id="is-company" type="checkbox"> Sou empresa</label>
        <div id="company-field">
          <label for="company">Nome da empresa</label>
          <input id="company" type="text" placeholder="Razão social ou nome fantasia">
        </div>
        <button id="submit" type="submit">Quero receber</button>`,
);

const JS_FEATURE = `const form = document.getElementById("newsletter");
const email = document.getElementById("email");
const emailError = document.getElementById("email-error");
const isCompany = document.getElementById("is-company");
const companyField = document.getElementById("company-field");
const submit = document.getElementById("submit");
const success = document.getElementById("success");

// CA-02: campo condicional
isCompany.addEventListener("change", () => companyField.classList.toggle("show", isCompany.checked));

form.addEventListener("submit", (event) => {
  event.preventDefault();
  success.classList.remove("show");
  // CA-01: validacao de e-mail
  const valid = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(email.value.trim());
  emailError.classList.toggle("show", !valid);
  email.classList.toggle("invalid", !valid);
  if (!valid) return;
  // CA-03: envio assincrono com carregamento e confirmacao
  submit.disabled = true;
  submit.innerHTML = '<span class="spinner" aria-hidden="true"></span> Enviando...';
  setTimeout(() => {
    submit.disabled = false;
    submit.textContent = "Quero receber";
    success.textContent = "Inscrição confirmada! Enviamos um e-mail para " + email.value.trim() + ".";
    success.classList.add("show");
  }, 1300);
});
`;

const FEATURE_MD = `# Feature: validação da newsletter

Branch: \`feature/newsletter-validacao\`

## Critérios de aceite

- **CA-01:** ao enviar com um e-mail inválido, aparece a mensagem "Informe um e-mail válido." e nada é enviado.
- **CA-02:** marcar "Sou empresa" exibe o campo "Nome da empresa"; desmarcar oculta o campo.
- **CA-03:** com dados válidos, o botão mostra "Enviando..." e em seguida aparece a confirmação da inscrição.

## Como rodar

\`\`\`bash
npm run dev   # http://localhost:4173
\`\`\`

## Pedido para o agente

/feature-video crie o vídeo da feature de newsletter mostrando todos os critérios de aceite do FEATURE.md (app em http://localhost:4173, iniciado com npm run dev)
`;

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function git(root, args) {
  return spawnSync("git", ["-c", "user.name=Feature Video Demo", "-c", "user.email=demo@example.com", "-c", "init.defaultBranch=main", ...args], {
    cwd: root,
    encoding: "utf8",
  });
}

// Copia a skill para dentro do projeto de exemplo, no mesmo caminho relativo em que ela foi
// instalada no projeto atual (.claude/skills/..., .agents/skills/...). Assim o agente aberto na
// pasta do exemplo encontra /feature-video. Instalacao global (~/.claude/skills) nao precisa de copia.
function copySkillInto(root, skillDir) {
  if (!skillDir) return null;
  const rel = path.relative(process.cwd(), skillDir);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  const dest = path.join(root, rel);
  fs.cpSync(skillDir, dest, { recursive: true, filter: (src) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(src) });
  return rel.split(path.sep)[0];
}

export function createDemoProject(destArg, skillDir) {
  const root = path.resolve(destArg);
  if (fs.existsSync(root) && fs.readdirSync(root).length > 0) {
    console.log(`A pasta ${root} ja existe e nao esta vazia. Escolha outra pasta.`);
    return 1;
  }
  fs.mkdirSync(root, { recursive: true });
  const pkg = { name: "loja-exemplo", version: "1.0.0", private: true, type: "module", scripts: { dev: "node server.mjs" } };
  write(root, "package.json", `${JSON.stringify(pkg, null, 2)}\n`);
  write(root, "server.mjs", SERVER);
  const skillRoot = copySkillInto(root, skillDir);
  write(root, ".gitignore", `node_modules/\n${skillRoot ? `${skillRoot}/\n` : ""}`);
  write(root, "public/styles.css", CSS);
  write(root, "public/index.html", HTML_BASE);
  write(root, "public/app.js", JS_BASE);

  const hasGit = spawnSync("git", ["--version"], { encoding: "utf8" }).status === 0;
  if (hasGit) {
    git(root, ["init", "-q"]);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "Loja Exemplo: pagina de newsletter"]);
    git(root, ["checkout", "-q", "-b", "feature/newsletter-validacao"]);
  }
  write(root, "public/index.html", HTML_FEATURE);
  write(root, "public/app.js", JS_FEATURE);
  write(root, "FEATURE.md", FEATURE_MD);
  if (hasGit) {
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "Newsletter: valida e-mail, campo de empresa e envio com carregamento"]);
  }

  console.log(`\nProjeto de exemplo criado em ${root}${hasGit ? " (branch feature/newsletter-validacao, base main)" : " (git nao encontrado: sem historico)"}`);
  if (skillRoot) console.log(`Skill copiada para ${path.join(root, path.relative(process.cwd(), skillDir))}`);
  console.log("\nPara experimentar:");
  console.log(`  cd "${root}"`);
  console.log("  npm run dev            (deixe rodando: http://localhost:4173)");
  console.log("  No agente:  /feature-video crie o video da feature de newsletter mostrando todos os criterios de aceite do FEATURE.md");
  return 0;
}
