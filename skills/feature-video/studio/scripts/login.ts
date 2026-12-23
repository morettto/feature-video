/**
 * login.ts - abre um navegador visível para a PESSOA entrar no sistema (SSO, segundo fator, certificado). A sessão fica
 * em tmp/sessao.json, fora do git, e as gravações entram com ela. Nenhuma senha passa pelo agente nem pelo roteiro.
 *
 * Uso: fv.mjs run login [endereço]   (sem endereço: o `app` do roteiro)
 */
import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright";
import { launch } from "./browser";
import { sleep } from "./media";
import { loadVideo, TMP } from "./video";

export const SESSION = path.join(TMP, "sessao.json");

/** O Edge do computador primeiro: nele o SSO da empresa costuma entrar sozinho. */
async function openWindow(): Promise<Browser> {
  const errors: string[] = [];
  for (const channel of [process.env.FV_BROWSER_CHANNEL || "msedge", "chrome", "chromium"]) {
    const browser = await launch({ headless: false, channel, args: ["--start-maximized"] }).catch((e: Error) => void errors.push(e.message.split("\n")[0]));
    if (browser) return browser;
  }
  throw new Error(`nenhum navegador abriu com janela neste computador: ${errors[0]}`);
}

async function main(): Promise<void> {
  const v = await loadVideo().catch(() => null);
  const app = process.argv[2] || v?.app;
  if (!app) throw new Error("diga o endereço: fv.mjs run login https://endereco-do-sistema");
  const { origin } = new URL(app);
  const browser = await openWindow();
  const context = await browser.newContext({ locale: "pt-BR", ...v?.context, viewport: null });
  const page = await context.newPage();
  await page.goto(app, { waitUntil: "commit" });
  console.log(`[login] janela aberta em ${app}. Entre no sistema e, com a página inicial na tela, feche a janela.`);

  let last = "";
  while (browser.isConnected() && context.pages().length) {
    // guarda a cada segundo: depois que a janela fecha não dá mais para ler
    const here = context.pages().find((p) => p.url().startsWith(origin));
    const session = await here?.evaluate(() => JSON.stringify({ ...sessionStorage })).catch(() => undefined);
    const state = await context.storageState({ indexedDB: true }).catch(() => null);
    if (state && here) last = JSON.stringify({ origin, state, session: session ?? "{}" });
    await sleep(1000);
  }
  await browser.close().catch(() => undefined);
  if (!last) throw new Error(`a janela foi fechada fora de ${origin}: entre no sistema e só feche na página inicial dele`);
  fs.writeFileSync(SESSION, last, { mode: 0o600 });
  console.log("[login] sessão guardada em tmp/sessao.json. As próximas gravações entram com ela.");
}

if (require.main === module)
  main().catch((e) => {
    console.error(`[login] ERRO: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
