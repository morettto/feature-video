/**
 * record.ts - grava cada critério do roteiro no app real e confere se cada frase bate com a tela.
 *
 * Critérios independentes gravam em paralelo, cada um no seu navegador. O que não mudou (passos do critério e
 * código do app) é reaproveitado. Os problemas saem todos juntos no fim, com o passo e o que havia na tela.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { BrowserContext, BrowserContextOptions } from "playwright";
import { SCALE, VIEWPORT, type Action, type Criterion, type Login, type RecordedStep, type Recording, type Step, type Video } from "../src/types";
import { launch } from "./browser";
import { tryCards } from "./canvas";
import { Cast } from "./cast";
import { INIT_SCRIPT } from "./dom";
import { plain, sameWord, unseen } from "./facts";
import { guard, scope } from "./guard";
import { limiter, sleep, workersFor } from "./media";
import { Screen } from "./screen";
import { SESSION } from "./login";
import { loadVideo, RAW, SCRIPT, TMP } from "./video";

const clean = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\u001b\[\d+m/g, "").replace(/\nCall log:[\s\S]*/, "").trim();
const place = (c: Criterion, k: number) => `${c.id}, passo ${k + 1} ("${c.steps[k].say.slice(0, 70)}")`;

/* ------------------------------------------------------------------ */
/* Frase x tela                                                        */
/* ------------------------------------------------------------------ */

/** A frase diz o nome do que é clicado? Basta uma palavra dele: "abro a tabela 215" para "Editar tabela 215". */
export function names(say: string, a: Pick<Action, "label" | "text">): boolean {
  const said = plain(say).split(/[^\p{L}\p{N}]+/u);
  const words = plain(`${a.label} ${a.text ?? ""}`).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3 || /\d/.test(w));
  const wanted = words.length ? words : plain(a.label).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return !wanted.length || wanted.some((w) => said.some((s) => sameWord(s, w)));
}

/** O que a frase do último passo diz e a tela não mostrou. O aviso de download fica no vídeo até a ação seguinte. */
function lacking(s: Step, steps: RecordedStep[]): string[] {
  const now = steps.at(-1)!;
  const before = steps.slice(0, -1).findLast((r) => r.actions.length)?.actions.at(-1);
  const files = [before, ...now.actions].map((a) => (a?.popup?.kind === "download" ? a.popup.file : ""));
  return unseen(s, { ...now, seen: [now.seen, ...files].join("\n") }, s.offscreen);
}

export function review(c: Criterion, rec: Recording): string[] {
  const out: string[] = [];
  c.steps.forEach((s, k) => {
    const r = rec.steps[k];
    const lost = lacking(s, rec.steps.slice(0, k + 1));
    if (lost.length) out.push(`${place(c, k)}: a frase diz ${lost.join(", ")}, e isso não está escrito na tela nesse momento. Vá até a tela que mostra, ou mude a frase`);
    if (r.actions.some((a) => a.kind === "visit") && !/\b(endereco|link)\b/.test(plain(s.say))) out.push(`${place(c, k)}: t.visit abre um endereço direto, e quem assiste não vê como chegar ali. Chegue pelo menu (t.click) ou, se essa tela só abre por link, diga "link" ou "endereço" na frase`);
    const acts = r.actions.filter((a) => a.kind === "click" || a.kind === "type");
    for (const a of acts) if (!names(s.say, a)) out.push(`${place(c, k)}: a frase não diz o nome do que é usado na tela: "${a.label}"`);
    const n = acts.length - acts.filter((a) => a.popup?.kind === "list").length; // escolher numa lista é uma ação só
    if (n > 3) out.push(`${place(c, k)}: ${n} ações numa frase só; divida em mais passos`);
  });
  return out;
}

/* ------------------------------------------------------------------ */
/* O que mudou                                                         */
/* ------------------------------------------------------------------ */

/** Tira do código o que está dentro de `video( ... )`. Parêntese solto num texto: devolve tudo, e aí tudo regrava. */
function outsideVideo(source: string): string {
  const at = source.search(/\bvideo\s*\(\s*\{/);
  if (at < 0) return source;
  let to = source.indexOf("(", at);
  let depth = 0;
  do depth += source[to] === "(" ? 1 : source[to] === ")" ? -1 : 0;
  while (++to < source.length && depth > 0);
  return depth ? source : source.slice(0, at) + source.slice(to);
}

const code = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "function" || x instanceof RegExp ? String(x) : x));

/** Assinatura de cada critério do grupo. As frases ficam de fora: mudar um texto não regrava a tela. */
function keysOf(group: Criterion[], v: Video): string[] {
  const read = (f: string) => fs.readFileSync(f, "utf8");
  const extra = fs.readdirSync(TMP).filter((n) => /\.(ts|js|mjs)$/.test(n) && n !== path.basename(SCRIPT)).sort().map((n) => read(path.join(TMP, n)));
  const engine = ["record", "screen", "cast", "dom", "browser"].map((n) => read(path.join(__dirname, `${n}.ts`)));
  let key = code([outsideVideo(read(SCRIPT)), extra, engine, v.app, v.login, v.context, process.env.FV_APP_STATE]);
  return group.map((c) => {
    const steps = c.steps.map((s) => [s.do, s.show, s.has, s.count, s.gone, s.brief]);
    return (key = crypto.createHash("sha256").update(key + code([c.continues, c.login, c.prepare, c.cleanup, steps])).digest("hex"));
  });
}

/** Critérios que precisam rodar um depois do outro ficam no mesmo grupo. */
export function groupsOf(v: Video): Criterion[][] {
  if (v.sharedData) return [v.criteria];
  const groups: Criterion[][] = [];
  for (const c of v.criteria) {
    if (c.continues && groups.length) groups.at(-1)!.push(c);
    else groups.push([c]);
  }
  return groups;
}

/* ------------------------------------------------------------------ */
/* Gravação                                                            */
/* ------------------------------------------------------------------ */

type Session = { state: BrowserContextOptions["storageState"]; session: string };

export async function openContext(v: Video, s: Session | null): Promise<BrowserContext> {
  // sem a escala forçada o Chromium novo captura 1280x720 e o texto sai borrado; LCD deixa franja colorida no vídeo
  const browser = await launch({ args: [`--force-device-scale-factor=${SCALE}`, "--disable-lcd-text"] });
  const context = await browser.newContext({
    locale: "pt-BR", bypassCSP: true, ...v.context, storageState: s?.state ?? v.context?.storageState,
    viewport: { ...VIEWPORT }, deviceScaleFactor: SCALE,
  });
  await context.addInitScript({ content: INIT_SCRIPT });
  // o storageState não leva o sessionStorage, onde muito sistema guarda o token
  if (s && s.session !== "{}") await context.addInitScript({ content: `if (location.origin === ${JSON.stringify(new URL(v.app).origin)} && !sessionStorage.length) for (const [k, x] of Object.entries(${s.session})) sessionStorage.setItem(k, x);` });
  return context;
}

/** Sessão que a pessoa abriu à mão (fv.mjs run login), se for deste app. */
function savedSession(app: string): Session | null {
  const saved = fs.existsSync(SESSION) ? (JSON.parse(fs.readFileSync(SESSION, "utf8")) as Session & { origin: string }) : null;
  return saved?.origin === new URL(app).origin ? saved : null;
}

const sessions = new Map<Login, Promise<Session>>();
export function signIn(v: Video, login: Login | undefined): Promise<Session | null> {
  if (!login) return Promise.resolve(savedSession(v.app));
  const known = sessions.get(login);
  if (known) return known;
  const entering = (async () => {
    const context = await openContext(v, null);
    try {
      const page = await context.newPage();
      await login(page).catch((e) => {
        throw new Error(`login: ${clean(e)}`);
      });
      await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
      return { state: await context.storageState({ indexedDB: true }), session: await page.evaluate(() => JSON.stringify({ ...sessionStorage })) };
    } finally {
      await context.browser()!.close();
    }
  })();
  sessions.set(login, entering);
  return entering;
}

/** Quem mexeu nos dados do servidor, e quando: explica por que um critério falhou enquanto outro gravava. */
const writes: { id: string; at: number; what: string }[] = [];
/** O que cada critério já mandou ao servidor nas gerações anteriores. */
const WROTE = path.join(TMP, "escritas.json");
let wrote: Record<string, string> = {};

function interference(c: Criterion, since: number): string {
  const { id } = c;
  const others = new Map(writes.filter((w) => w.id !== id && w.at >= since).map((w) => [w.id, w.what]));
  const again = wrote[id] && !c.prepare && !c.cleanup ? `\n      ${id} já rodou antes e mandou dados ao servidor (${wrote[id]}). Se isso só funciona uma vez, desfaça em prepare ou cleanup` : "";
  return again + [...others].slice(0, 2).map(([other, what]) => `\n      enquanto ${id} gravava, ${other} mandou dados ao servidor (${what}). Se isso muda o que ${id} mostra, marque alone: true em ${other}`).join("");
}

/** Um passo normal leva segundos. Passou disto (fora o que o roteiro mandou esperar com t.wait), travou. */
const STEP_LIMIT_MS = 120_000;

/** O que a frase diz pode chegar depois, sem pedido ao servidor: arquivo gerado no navegador, número que sobe aos poucos. */
const LATE_MS = 3000;

async function recordStep(screen: Screen, step: Step, before: RecordedStep[], cast: Cast): Promise<RecordedStep> {
  const from = before.at(-1)?.to ?? cast.now();
  const work = async () => {
    await screen.begin(step);
    if (step.do) await scope.run("passo", () => step.do!(screen));
    for (const limit = Date.now() + LATE_MS; ; await sleep(100)) {
      const proof = step.show || step.gone ? await screen.prove(step) : await screen.look();
      await screen.filmed();
      const done = { from, to: cast.now(), ...proof, ...screen.end() };
      if (Date.now() > limit || !lacking(step, [...before, done]).length) return done;
    }
  };
  const started = Date.now();
  let over = false;
  const watch = async (): Promise<never> => {
    while (!over && Date.now() - started < STEP_LIMIT_MS + screen.patience) await sleep(300);
    throw new Error(`o passo não terminou em ${Math.round((Date.now() - started) / 1000)}s: a tela travou`);
  };
  const stuck = watch();
  stuck.catch(() => undefined);
  try {
    return await Promise.race([work(), stuck]);
  } finally {
    over = true;
    await Promise.race([screen.rest(), sleep(2000)]);
  }
}

/** Grava um grupo na mesma sessão. Devolve os problemas. */
async function recordGroup(v: Video, group: Criterion[], keys: string[]): Promise<string[]> {
  const problems: string[] = [];
  const context = await openContext(v, await signIn(v, group[0].login ?? v.login));
  let id = group[0].id;
  context.on("request", (r) => {
    const url = new URL(r.url());
    if (/^(GET|HEAD|OPTIONS)$/.test(r.method()) || url.hostname !== new URL(v.app).hostname) return;
    if (/graphql/i.test(url.pathname) && !/\bmutation\b/.test(r.postData() ?? "")) return; // toda consulta GraphQL é POST
    writes.push({ id, at: Date.now(), what: `${r.method()} ${url.pathname}` });
  });
  try {
    const off = async (fn: Criterion["prepare"], what: string) => {
      if (!fn) return;
      writes.push({ id, at: Date.now(), what });
      const page = await context.newPage();
      await fn(page).catch((e) => {
        throw new Error(`${what}: ${clean(e)}`);
      });
      await page.close();
    };
    let screen: Screen | null = null;
    for (const [i, c] of group.entries()) {
      const started = Date.now();
      id = c.id;
      let cast: Cast | null = null;
      let k = -1;
      try {
        await off(c.prepare, "prepare");
        if (!screen || !c.continues) {
          await screen?.page.close();
          const page = await context.newPage();
          guard(page);
          screen = new Screen();
          await screen.follow(page);
        }
        cast = new Cast(path.join(RAW, c.id));
        await screen.film(cast);
        if (!c.continues) await screen.home(v.app);
        await screen.filmed();
        const steps: Recording["steps"] = [];
        for (k = 0; k < c.steps.length; k++) steps.push(await recordStep(screen, c.steps[k], steps, cast));
        await cast.stop();
        const rec: Recording = { id: c.id, key: keys[i], recordedAt: new Date().toISOString(), frames: cast.frames, urls: cast.urls, steps };
        fs.writeFileSync(path.join(RAW, `${c.id}.json`), JSON.stringify(rec));
        problems.push(...review(c, rec));
        console.log(`[tela] ${c.id}: ${c.steps.length} passos, ${rec.frames.length} quadros (${((Date.now() - started) / 1000).toFixed(1)}s)`);
        k = -1;
        await off(c.cleanup, "cleanup");
      } catch (e) {
        const shot = path.join(RAW, `${c.id}.erro.png`);
        await screen?.page.screenshot({ path: shot, timeout: 5000 }).catch(() => undefined);
        await cast?.stop();
        const locked = await screen?.page.locator("input[type=password]").filter({ visible: true }).count().catch(() => 0);
        const hint = locked ? `\n      a tela é a de login: ${v.login || c.login ? "confira a função login do roteiro" : "o app pede senha; escreva `login` no roteiro ou rode fv.mjs run login"}` : "";
        problems.push(`${k >= 0 && k < c.steps.length ? place(c, k) : c.id}: ${clean(e)}${hint}${interference(c, started)}\n      tela na hora da falha: tmp/raw/${c.id}.erro.png`);
        if (i + 1 < group.length) problems.push(`${group.slice(i + 1).map((x) => x.id).join(", ")}: não gravado, depende de ${c.id}`);
        if (k >= 0) await off(c.cleanup, "cleanup").catch((x: Error) => void problems.push(`${c.id}: ${x.message}`)); // o app volta ao que era
        break;
      }
    }
  } finally {
    await context.browser()!.close();
  }
  return problems;
}

/** App remoto ou sem git: não dá para saber se mudou, então a gravação só vale por um tempo curto. */
const FRESH_MS = 30 * 60_000;

const saved = (id: string): Recording | null => {
  try {
    const rec = JSON.parse(fs.readFileSync(path.join(RAW, `${id}.json`), "utf8")) as Recording;
    return fs.existsSync(path.join(RAW, id, `${rec.frames.length - 1}.jpg`)) ? rec : null;
  } catch {
    return null;
  }
};

export async function record(v: Video): Promise<string[]> {
  fs.mkdirSync(RAW, { recursive: true });
  if (fs.existsSync(WROTE)) wrote = JSON.parse(fs.readFileSync(WROTE, "utf8"));
  const problems: string[] = [];
  const todo: [Criterion[], string[]][] = [];
  const ids = v.criteria.map((c) => c.id);
  for (const n of fs.readdirSync(RAW)) if (!ids.includes(n.replace(/\.(json|erro\.png)$/, ""))) fs.rmSync(path.join(RAW, n), { recursive: true, force: true }); // de outro roteiro
  for (const group of groupsOf(v)) {
    const keys = keysOf(group, v);
    const old = group.map((c) => saved(c.id));
    const valid = (r: Recording | null, i: number) => r?.key === keys[i] && (!!process.env.FV_APP_STATE || Date.now() - Date.parse(r.recordedAt) < FRESH_MS);
    if (process.env.FV_REUSE && old.every(valid)) {
      console.log(`[tela] ${group.map((c) => c.id).join(", ")}: sem mudança, gravação reaproveitada`);
      group.forEach((c, i) => problems.push(...review(c, old[i]!)));
      continue;
    }
    for (const c of group) for (const f of [`${c.id}.json`, `${c.id}.erro.png`]) fs.rmSync(path.join(RAW, f), { force: true });
    todo.push([group, keys]);
  }
  todo.sort((a, b) => b[0].flatMap((c) => c.steps).length - a[0].flatMap((c) => c.steps).length); // o mais longo primeiro
  const take = async ([group, keys]: [Criterion[], string[]]) => void problems.push(...(await recordGroup(v, group, keys).catch((e) => [`${group[0].id}: ${clean(e)}`])));
  const last = todo.filter(([group]) => group.some((c) => c.alone));
  const together = todo.filter((t) => !last.includes(t));
  const slot = limiter(workersFor("navegador", together.length + 1));
  await Promise.all([...together.map((t) => slot(() => take(t))), slot(async () => void problems.push(...(await tryCards(v))))]);
  for (const t of last) await take(t);
  for (const w of writes) if (w.what.includes(" ")) wrote[w.id] = w.what; // só os pedidos: prepare e cleanup desfazem
  fs.writeFileSync(WROTE, JSON.stringify(wrote));
  return problems;
}

if (require.main === module) {
  loadVideo()
    .then(record)
    .then((problems) => {
      if (!problems.length) return;
      console.error(`\n[tela] ${problems.length} problema(s) para corrigir no roteiro (o resto já está gravado):\n${problems.map((p) => `  - ${p}`).join("\n")}`);
      process.exit(1);
    })
    .catch((e) => {
      console.error(`[tela] ERRO: ${clean(e)}`);
      process.exit(1);
    });
}
