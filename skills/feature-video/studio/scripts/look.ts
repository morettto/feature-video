/**
 * look.ts - anda pelo app como a pessoa do vídeo vai andar e mostra o que existe em cada tela. Serve para escrever o
 * roteiro com os nomes, valores e quantidades verdadeiros, em vez de adivinhar pelo código.
 *
 * Uso: fv.mjs run look [endereço] ["nome do que clicar" | "Campo=valor" | "Campo=env:VARIAVEL" | "tecla:Enter" | "espera:texto"] ...
 */
import path from "node:path";
import type { Page } from "playwright";
import type { Video } from "../src/types";
import { exposed } from "./dom";
import { emptyDir, sleep } from "./media";
import { openContext, signIn } from "./record";
import { keyIn } from "./screen";
import { loadVideo, TMP } from "./video";

const ROLES = ["link", "button", "menuitem", "tab", "option", "radio", "checkbox", "switch", "treeitem", "combobox"] as const;

const MAX_LINES = 220;
let before = new Set<string>();
/** Nada digitado como senha ou vindo de variável de ambiente aparece na saída. */
const secrets = new Set<string>();

/** Papel, nome e texto de tudo que está na página (árvore de acessibilidade), sem repetir o que já estava na tela anterior. */
async function inventory(page: Page): Promise<string> {
  for (const v of await page.locator("input[type=password]").evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value))) if (v) secrets.add(v);
  const tree = [...secrets].reduce((text, s) => text.replaceAll(s, "***"), await page.ariaSnapshot({ mode: "ai" }));
  // item de menu recolhido está na página, mas só dá para clicar depois de abrir o grupo
  const marked = await Promise.all(tree.split("\n").map(async (l) => {
    const ref = /^\s*- (?:link|button|menuitem|tab|treeitem)\b.*\[ref=(\w+)\]/.exec(l)?.[1];
    const usable = !ref || (await page.locator(`aria-ref=${ref}`).evaluate(exposed, undefined, { timeout: 1000 }).catch(() => true));
    return usable ? l : l.replace(/ \[ref=/, " (recolhido: abra o grupo antes) [ref=");
  }));
  const lines = marked
    .join("\n")
    .replace(/ \[(ref|cursor)=[^\]]*\]/g, "")
    .split("\n")
    .filter((l) => !/^\s*- (generic|img|separator|rowgroup)( \[active\])?:?$|^\s*- \/url:/.test(l))
    .map((l, i, all) => (l.endsWith(":") && l.search(/\S/) >= (all[i + 1] ?? "").search(/\S/) ? l.slice(0, -1) : l));
  const out: string[] = [];
  let same = 0;
  for (const l of [...lines, ""]) {
    if (l && before.has(l)) {
      same++;
      continue;
    }
    if (same) out.push(`  (${same} linha${same > 1 ? "s" : ""} igua${same > 1 ? "is" : "l"} à tela anterior)`);
    same = 0;
    if (l) out.push(l);
  }
  before = new Set(lines);
  return out.slice(0, MAX_LINES).join("\n") + (out.length > MAX_LINES ? `\n... mais ${out.length - MAX_LINES} linhas (veja o print)` : "");
}

async function act(page: Page, what: string): Promise<void> {
  const field = /^([^=]+)=(.*)$/.exec(what);
  if (what.startsWith("tecla:")) return page.keyboard.press(what.slice(6));
  if (what.startsWith("espera:")) return page.getByText(what.slice(7)).filter({ visible: true }).first().waitFor({ timeout: 60_000 });
  if (field) {
    const [, name, raw] = field;
    const value = raw.startsWith("env:") ? process.env[raw.slice(4)] : raw;
    if (!value) throw new Error(`a variável de ambiente ${raw.slice(4)} está vazia`);
    if (raw.startsWith("env:")) secrets.add(value);
    const el = page.getByLabel(name).or(page.getByPlaceholder(name)).filter({ visible: true }).first();
    if (await el.evaluate((e) => e.tagName === "SELECT", null, { timeout: 5000 })) return void (await el.selectOption({ label: value }));
    const box = (await el.elementHandle())!;
    await box.click({ timeout: 5000 });
    return keyIn(page, box, value, () => sleep(350)); // como t.type: o que não entra aqui também não entraria na gravação
  }
  const by = (name: string | RegExp, exact = false) => ROLES.map((r) => page.getByRole(r, { name, exact })).reduce((a, b) => a.or(b)).filter({ visible: true });
  const word = new RegExp(`(?<![\\p{L}\\p{N}])${what.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu"); // "Ações" acha "Ações ▾" antes de "Configurações"
  for (const target of [by(what, true), by(word), by(what), page.getByText(what).filter({ visible: true })]) {
    await target.first().waitFor({ timeout: 2500 }).catch(() => undefined);
    const n = await target.count();
    if (!n) continue;
    const usable = await Promise.all(Array.from({ length: n }, (_, i) => target.nth(i).evaluate(exposed).catch(() => false)));
    const first = usable.indexOf(true);
    if (first < 0) throw new Error("está recolhido no menu; clique antes no grupo dele");
    if (n > 1) console.log(`  (há ${n} elementos com esse nome; cliquei no primeiro. No roteiro o seletor precisa casar com um só)`);
    return target.nth(first).click({ timeout: 5000 });
  }
  throw new Error("não achei isso na tela");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const v = (await loadVideo().catch(() => null)) as Video | null;
  const app = /^https?:/.test(args[0] ?? "") ? args.shift()! : v?.app;
  if (!app) throw new Error("diga o endereço do app: fv.mjs run look http://localhost:3000");
  const video = { ...(v ?? {}), app } as Video;
  const context = await openContext(video, await signIn(video, v?.login));
  const dir = path.join(TMP, "olhar");
  emptyDir(dir);
  try {
    let page = await context.newPage();
    context.on("page", (p) => (page = p));
    context.on("dialog", (d) => {
      console.log(`  janela do navegador (${d.type()}): "${d.message()}". No roteiro: t.accept() ou t.dismiss(). Aqui foi cancelada.`);
      void d.dismiss();
    });
    context.on("page", (p) => p.on("close", () => (page = context.pages().at(-1) ?? page)));
    const show = async (n: number, title: string) => {
      await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => undefined);
      await sleep(400);
      const shot = path.join(dir, `${n}.png`);
      await page.screenshot({ path: shot });
      console.log(`\n=== ${title}\n    ${page.url()}  print: tmp/olhar/${n}.png\n${await inventory(page)}`);
    };
    await page.goto(app, { waitUntil: "domcontentloaded" });
    await show(0, "página inicial");
    for (const [i, what] of args.entries()) {
      await act(page, what).catch((e: Error) => {
        throw new Error(`"${what}": ${e.message.split("\n")[0]}. Os nomes que dá para usar estão na lista acima`);
      });
      await show(i + 1, `depois de "${what.replace(/=env:.*/, "=***")}"`);
    }
  } finally {
    await context.browser()!.close();
  }
}

main().catch((e) => {
  console.error(`\n[olhar] ERRO: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
