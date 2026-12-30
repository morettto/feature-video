/**
 * screen.ts - o `t` dos passos do roteiro. Faz cada ação de verdade no app e anota onde e quando ela aconteceu.
 *
 * O mouse do vídeo é desenhado depois, no tempo da voz: aqui a gravação corre na velocidade do app. O que importa é
 * só passar de uma tela pronta para a outra, e nunca seguir com a tela pela metade.
 */
import type { CDPSession, Dialog, ElementHandle, JSHandle, Locator, Page, Request } from "playwright";
import { buttonBox, dialogPopup, downloadPopup, listPopup, listRowBox } from "../src/popup";
import { VIEWPORT, type Action, type Box, type RecordedStep, type Step, type Text } from "../src/types";
import type { Cast } from "./cast";
import { exposed, freeSpot, inkOf, inspectTarget, pickItem, pointerAt, scrollPlan, scrollStep, typingAt, visibleText, type ScrollPlan, type Target } from "./dom";
import { plain } from "./facts";
import { scope } from "./guard";
import { sleep } from "./media";

/** Quanto esperar por um elemento, uma prova ou o servidor. Processo mais longo: t.wait(alvo, { timeoutMs }). */
const TIMEOUT = Number(process.env.FV_TIMEOUT_MS) || 20_000;
/** Sem mudança na tela por este tempo = tela assentada. */
const QUIET = 220;
/** Atraso de rede nos passos com `brief`, como no DevTools: um "Enviando..." precisa durar o bastante para ser filmado. */
const SLOW_NETWORK_MS = 900;
const DATE_LIKE = /^(date|datetime-local|month|week|time|color|range)$/;

/** Consultas que o app faz sozinho e que ficam abertas (chat, notificação): não são carregamento. Vale para todos os critérios. */
const background = new Set<string>();
const endpoint = (r: Request) => `${r.method()} ${r.url().split("?")[0]}`;

const round = (b: Box): Box => ({ x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, width: Math.round(b.width * 10) / 10, height: Math.round(b.height * 10) / 10 });
/** Nome da tecla como está no teclado: é o que o vídeo mostra e o que a frase diz. */
const MAC = process.platform === "darwin";
const KEYS: Record<string, string> = { Control: "Ctrl", ControlOrMeta: MAC ? "Cmd" : "Ctrl", Meta: MAC ? "Cmd" : "Win", Escape: "Esc", Space: "Espaço", " ": "Espaço", ArrowUp: "Seta para cima", ArrowDown: "Seta para baixo", ArrowLeft: "Seta para a esquerda", ArrowRight: "Seta para a direita" };
export const keyName = (key: string) => KEYS[key] ?? key.split("+").map((k) => KEYS[k] ?? k).join("+");
const list = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const handlesOf = (l: Locator) => l.elementHandles() as Promise<ElementHandle<Element>[]>;
const holds = (text: string, want: Text) => (typeof want === "string" ? plain(text).includes(plain(want)) : want.test(text));

/** Junta caixas e corta no que aparece na tela. */
function union(boxes: Box[]): Box | null {
  const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x)));
  const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)));
  const x1 = Math.min(VIEWPORT.width, Math.max(...boxes.map((b) => b.x + b.width)));
  const y1 = Math.min(VIEWPORT.height, Math.max(...boxes.map((b) => b.y + b.height)));
  return x1 - x0 < 4 || y1 - y0 < 4 ? null : round({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
}

/** Faz `work` nesta página. Se ela fechar no meio não é erro: o app fechou a aba, e o `close` dela volta para a anterior. */
async function whileOpen(page: Page, work: () => Promise<void>): Promise<void> {
  await work().catch(async (e) => {
    if (!page.isClosed() && !(await page.waitForEvent("close", { timeout: 1000 }).catch(() => null))) throw e;
  });
}

/**
 * Digita no campo que acabou de ser clicado. O clique pode ter aberto um calendário que prende o teclado: ele fecha com
 * Esc, como faz quem prefere digitar. Se mesmo assim o texto não entrar é erro, porque a frase contaria o que não houve.
 */
export async function keyIn(page: Page, field: ElementHandle<Element>, text: string, calm: () => Promise<unknown>, film: (write: (snap: () => Promise<unknown>) => Promise<void>) => Promise<void> = (write) => write(async () => undefined)): Promise<void> {
  const { type, popup, locked } = await field.evaluate((e) => ({ type: (e as HTMLInputElement).type ?? "", popup: e.matches("[aria-haspopup],[aria-expanded],[role=combobox]"), locked: !!(e as HTMLInputElement).readOnly }));
  if (DATE_LIKE.test(type)) return field.fill(text);
  if (locked) throw new Error("o campo não aceita digitação. Use t.click nele e, no que abrir (calendário, lista), t.click na opção");
  if (popup) await calm();
  if ((await field.evaluate(typingAt)) === "nenhum") {
    if ((await field.getAttribute("aria-expanded")) === "true") {
      await page.keyboard.press("Escape");
      await calm();
    }
    await field.focus();
  }
  if (await field.inputValue().catch(() => "")) await field.fill("");
  const size = Math.max(1, Math.ceil(text.length / 24)); // texto longo: algumas letras por quadro
  await film(async (snap) => {
    for (let i = 0; i < text.length; i += size) {
      await page.keyboard.type(text.slice(i, i + size));
      await snap();
    }
  });
  const letters = (s: string) => plain(s).replace(/[^\p{L}\p{N}]/gu, "");
  const value = await field.evaluate((e) => (e.isConnected ? ((e as HTMLInputElement).value ?? e.textContent ?? "") : null)).catch(() => null); // null: digitar trocou a tela
  if (value === null || letters(value).includes(letters(text)) || (await field.evaluate(typingAt)) !== "nenhum") return;
  throw new Error("o texto não entrou no campo: o clique levou o teclado para o que ele abriu (calendário, lista). Use t.click no campo e t.click na opção");
}

/** Prova conferida: onde está, onde o mouse aponta para ela e, se for passageira, o ms do quadro em que ela estava lá. */
export type Proof = Pick<RecordedStep, "proof" | "spot" | "brief">;

export class Screen {
  private current!: Page;
  private actions: Action[] = [];
  private seen: string[] = [];
  private pending = new Map<Request, number>();
  private navigation: Promise<void> = Promise.resolve();
  private dialog: { open: Dialog; popup: ReturnType<typeof dialogPopup>; release: () => void } | null = null;
  private onDialog: (() => void) | null = null;
  /** Última ação dos passos anteriores. */
  private earlier: Action | null = null;
  private cast!: Cast;
  private slow: CDPSession | null = null;
  /** Quem procura a prova enquanto as ações do passo correm. */
  private hunt: { on: boolean; done: Promise<void> } | null = null;
  private moment: (Proof & { action: Action; seen: string[] }) | null = null;
  /** A prova apareceu e sumiu: de quando a quando. */
  private glimpse: { from: number; to: number } | null = null;
  private marks = 0;
  /** ms a mais que o roteiro mandou esperar neste passo (t.wait). */
  patience = 0;

  /** A página que está no vídeo. Use só para achar elementos: t.page.getByRole(...). */
  get page(): Page {
    return this.current;
  }

  /* ---------------------------------------------------------------- */
  /* Ações do roteiro                                                  */
  /* ---------------------------------------------------------------- */

  /** Clica. `label`: nome do alvo, só quando ele não tem nome na tela (ícone sem dica). */
  async click(target: Locator, label?: string): Promise<void> {
    await this.act(async () => {
      const a = await this.approach("click", target, label);
      await this.press1(a);
      await this.settle(a);
    });
  }

  /**
   * Abre uma tela pelo menu, do grupo ao item, com os nomes que estão nele: t.menu("Cadastros", "Tabelas"). Grupo que já
   * está aberto não é clicado de novo, porque fecharia.
   */
  async menu(...path: string[]): Promise<void> {
    await this.act(async () => {
      let group: ElementHandle<Element> | null = null;
      let old: ElementHandle<Element>[] = []; // itens com o mesmo nome em outros grupos, à vista antes deste abrir
      for (const [i, name] of path.entries()) {
        const next = path[i + 1];
        let item: ElementHandle<Element> = (await this.menuItem(name, { group, old, timeoutMs: TIMEOUT }))!;
        old = [];
        if (next && !(await this.menuItem(next, { group: item, inside: true }))) {
          old = (await Promise.all([true, false].map((exact) => this.itemsOf(this.current, next, exact)))).flat();
          const a = await this.approach("click", await this.marked(item), name);
          if (await this.menuItem(next, { group: item, old })) {
            a.kind = "hover"; // menu que abre só de passar o mouse: o clique fecharia
            a.down = this.cast.now();
          } else await this.press1(a);
          await this.settle(a);
          if (!(await item.evaluate((e) => e.isConnected).catch(() => false))) {
            old = []; // o clique trocou de página, com o menu já aberto
            item = (await this.menuItem(name, { group, timeoutMs: TIMEOUT }))!;
          }
        } else if (!next) {
          const a = await this.approach("click", await this.marked(item), name);
          await this.press1(a);
          await this.settle(a);
        }
        if (this.dialog) return;
        group = item;
      }
    });
  }

  /** Clica no campo, limpa e digita. Datas no formato do HTML: "2026-05-20". */
  async type(target: Locator, text: string, label?: string): Promise<void> {
    await this.act(async () => {
      const a = await this.approach("type", target, label);
      const field = (await handlesOf(await this.only(target, a.label)))[0]; // com um calendário aberto por cima, o seletor deixa de achar o campo
      if (!(await field.evaluate((e) => (e as HTMLInputElement).type === "password"))) a.text = text; // senha não vai para arquivo nenhum
      await this.press1(a);
      await keyIn(this.current, field, text, () => this.calm(a.down, true), (write) => this.cast.byHand(write)).catch((e: Error) => {
        throw new Error(`"${a.label}": ${e.message}`);
      });
      a.typed = this.cast.now();
      await this.settle(a);
    });
  }

  /** Escolhe uma opção de um <select>. A lista aparece no vídeo e o mouse clica na opção. */
  async select(target: Locator, option: string, label?: string): Promise<void> {
    await this.act(async () => {
      const open = await this.approach("click", target, label);
      const el = await this.only(target, open.label);
      const info = await el.evaluate(inspectTarget);
      if (info.tag !== "select") throw new Error(`"${open.label}" não é um <select>: use t.click para abrir e t.click na opção`);
      const picked = info.options.findIndex((o) => plain(o) === plain(option));
      if (picked < 0) throw new Error(`"${open.label}" não tem a opção "${option}". Opções: ${info.options.slice(0, 12).join(" | ")}`);
      const popup = listPopup(open.box!, info.options, picked);
      const row = listRowBox(popup, popup.picked);
      open.popup = popup;
      open.down = open.end = this.cast.now();
      const pick: Action = { kind: "click", label: option, box: round(row), point: { x: Math.round(row.x + Math.min(row.width * 0.4, 90)), y: Math.round(row.y + row.height / 2) }, pointer: "default", ready: open.end, at: open.end, down: open.end, end: open.end };
      this.actions.push(pick);
      this.seen.push(popup.items.join("\n"));
      await el.selectOption({ label: info.options[picked] });
      await this.settle(pick);
    });
  }

  /** Tecla ou atalho ("Enter", "Escape", "Control+S"). */
  async press(key: string): Promise<void> {
    const label = keyName(key);
    await this.act(async () => {
      await this.arrived();
      const now = this.cast.now();
      const a: Action = { kind: "press", label, box: null, point: null, pointer: "default", ready: now, at: now, down: now, end: now };
      this.actions.push(a);
      this.seen.push(key, label); // o vídeo escreve a tecla
      await this.gesture((page) => page.keyboard.press(key));
      await this.settle(a);
    });
  }

  async hover(target: Locator, label?: string): Promise<void> {
    await this.act(async () => {
      const a = await this.approach("hover", target, label);
      a.down = this.cast.now();
      await this.settle(a);
    });
  }

  /** Rola até o elemento ficar no meio da tela. Os cliques e as provas já rolam sozinhos. */
  async scroll(target: Locator): Promise<void> {
    await this.act(async () => {
      await this.arrived();
      await this.bring(await this.only(target, "alvo da rolagem"));
      await this.look();
    });
  }

  /** Escolhe um arquivo pelo botão ou campo de arquivo. */
  async upload(target: Locator, files: string | string[], label?: string): Promise<void> {
    await this.act(async () => {
      const a = await this.approach("click", target, label);
      const chooser = this.current.waitForEvent("filechooser", { timeout: TIMEOUT });
      await this.press1(a);
      await (await chooser).setFiles(files);
      await this.settle(a);
    });
  }

  /** Espera algo aparecer (processo demorado). O vídeo encurta a espera. */
  async wait(target: Locator, opts: { timeoutMs?: number } = {}): Promise<void> {
    const limit = opts.timeoutMs ?? 120_000;
    this.patience += limit;
    await this.act(async () => {
      await this.only(target, "elemento esperado", limit);
      const last = this.actions.at(-1);
      if (last) await this.settle(last);
    });
  }

  /** Botão OK da janela nativa do navegador (alert, confirm, prompt). `text`: resposta do prompt. */
  async accept(text?: string): Promise<void> {
    await this.answer(true, text);
  }

  /** Botão Cancelar da janela nativa do navegador. */
  async dismiss(): Promise<void> {
    await this.answer(false);
  }

  /** F5: prova que o dado ficou gravado. */
  async reload(): Promise<void> {
    await this.act(async () => {
      const now = this.cast.now();
      const a: Action = { kind: "press", label: "F5", box: null, point: null, pointer: "default", ready: now, at: now, down: now, end: now };
      this.actions.push(a);
      this.seen.push("F5");
      await this.current.reload({ waitUntil: "commit" });
      await this.settle(a);
    });
  }

  /** Endereço digitado: só para telas sem caminho por clique (link de e-mail). A frase precisa dizer "endereço" ou "link". */
  async visit(url: string): Promise<void> {
    await this.act(async () => {
      const now = this.cast.now();
      const a: Action = { kind: "visit", label: new URL(url, this.current.url()).pathname, box: null, point: null, pointer: "default", ready: now, at: now, down: now, end: now };
      this.actions.push(a);
      await this.current.goto(new URL(url, this.current.url()).href, { waitUntil: "commit" });
      await this.settle(a);
    });
  }

  /* ---------------------------------------------------------------- */
  /* Usado pela gravação                                               */
  /* ---------------------------------------------------------------- */

  /** Troca o filme: cada critério tem o seu, a página pode ser a mesma. */
  async film(cast: Cast): Promise<void> {
    this.cast = cast;
    await cast.attach(this.current);
  }

  /** Passa a acompanhar esta página: a primeira, ou uma aba que o app abriu. */
  async follow(page: Page): Promise<void> {
    const previous = this.current as Page | undefined;
    this.current = page;
    page.on("request", (r) => {
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) this.navigates(page);
      if (["document", "script", "stylesheet", "xhr", "fetch"].includes(r.resourceType()) && !background.has(endpoint(r))) this.pending.set(r, this.cast.now());
    });
    const done = (r: Request) => void this.pending.delete(r);
    page.on("requestfinished", done);
    page.on("requestfailed", done);
    page.on("dialog", (d) => {
      if (d.type() === "beforeunload") return void d.accept().catch(() => undefined);
      this.dialog = { open: d, popup: dialogPopup(d.type(), d.message()), release: this.cast.hold() };
      this.onDialog?.();
    });
    page.on("download", (d) => {
      // o aviso é da última ação feita, mesmo que ele chegue depois de o passo dela acabar
      const a = this.lastAction();
      if (a) a.popup = downloadPopup(d.suggestedFilename());
    });
    // Quem ouve "filechooser" impede a janela de arquivos do sistema. Pedido só na hora do clique, em computador lento o
    // clique chegava antes e a janela de verdade abria. Assim vale desde o começo.
    page.on("filechooser", () => undefined);
    page.on("popup", (p) => {
      const enter = async () => {
        await p.waitForLoadState("domcontentloaded").catch(() => undefined);
        await p.setViewportSize({ ...VIEWPORT });
        await this.follow(p);
        await this.cast.attach(p);
        await this.loaded(p);
      };
      this.turn(this.navigation.then(() => whileOpen(p, enter)), this.cast.hold());
    });
    page.on("close", () => {
      if (this.current === page && previous && !previous.isClosed()) {
        this.current = previous;
        const back = async () => {
          // no Linux, fechar a aba deixa a página de trás 2 px mais alta. Pedir o mesmo tamanho não faz nada: muda e volta
          for (const less of [1, 0]) await previous.setViewportSize({ ...VIEWPORT, height: VIEWPORT.height - less });
          await this.cast.attach(previous);
        };
        this.turn(this.navigation.then(() => whileOpen(previous, back)));
      }
    });
  }

  /** Abre a página inicial do app, fora do vídeo. */
  async home(url: string): Promise<void> {
    await this.act(async () => {
      await this.current.goto(url, { waitUntil: "commit" });
      await this.calm(this.cast.now(), false);
    });
  }

  /** A tela de agora já está no filme. Com uma janela do navegador aberta a página está parada: não há o que esperar. */
  async filmed(): Promise<void> {
    if (!this.dialog) await Promise.race([this.cast.tick(), this.dialogOpens()]);
  }

  async begin(step: Step): Promise<void> {
    this.patience = 0;
    this.earlier = this.lastAction();
    this.actions = [];
    this.seen = [];
    this.moment = null;
    this.glimpse = null;
    await this.look();
    if (this.dialog) this.seen.push(this.dialog.popup.message, ...this.dialog.popup.buttons);
    if (step.brief) await this.network(SLOW_NETWORK_MS);
    if (step.show && step.do) {
      const hunt = { on: true, done: Promise.resolve() };
      hunt.done = this.watch(step, () => hunt.on);
      this.hunt = hunt;
    }
  }

  /** Para de procurar a prova e devolve a rede ao normal. */
  async rest(): Promise<void> {
    if (this.hunt) this.hunt.on = false;
    if (!this.dialog) await this.hunt?.done; // com uma janela nativa aberta a página não responde
    this.hunt = null;
    if (this.slow) await this.network(0);
  }

  end(): { actions: Action[]; seen: string } {
    return { actions: this.actions, seen: [...new Set(this.moment?.seen ?? this.seen)].join("\n") };
  }

  /** Confere o que a frase afirma e devolve onde está a prova na tela. */
  async prove(step: Step): Promise<Proof> {
    await this.rest();
    if (step.brief) return this.caught(step);
    return this.act(async () => {
      let proof: Box | undefined;
      if (step.show) {
        const has = list(step.has);
        const target = step.show(this.current);
        const deadline = Date.now() + TIMEOUT;
        for (;;) {
          await this.arrived();
          const seen = target.filter({ visible: true });
          const n = await seen.count();
          const texts = await Promise.all(Array.from({ length: Math.min(n, 60) }, (_, i) => seen.nth(i).evaluate(visibleTextOf).catch(() => "")));
          const all = texts.join("\n");
          const lacks = has.filter((h) => !holds(all, h));
          const right = step.count === undefined ? n === 1 : n === step.count;
          if (right && !lacks.length) break;
          if (Date.now() > deadline) {
            const passed = this.glimpse ? `\n      ela apareceu por ${((this.glimpse.to - this.glimpse.from) / 1000).toFixed(1).replace(".", ",")}s logo depois da ação e sumiu. Se é um estado que passa mesmo (Enviando..., Carregando...), use brief: true neste passo` : "";
            if (!n) throw new Error(`a prova (show) não apareceu na tela: ${target}${passed || (await this.offer())}`);
            if (step.count !== undefined && n !== step.count) throw new Error(`a frase conta ${step.count}, mas a tela tem ${n}: ${target}`);
            if (n > 1 && step.count === undefined) throw new Error(`show casou com ${n} elementos (${await this.namesOf(seen)}): aponte um só (ou use count: ${n}): ${target}`);
            throw new Error(`a prova não contém ${lacks.map((l) => `"${l}"`).join(", ")}. Ela mostra: "${all.replace(/\s+/g, " ").trim().slice(0, 300)}"${passed}`);
          }
          await sleep(80);
        }
        const cause = this.lastAction(); // o resultado que chega neste passo ainda é da ação anterior
        const end = await this.calm(cause?.down ?? this.cast.now(), true);
        if (cause) cause.end = end;
        const seen = target.filter({ visible: true });
        const n = await seen.count();
        await this.bring(seen.nth(n >> 1));
        const inView = async () => (await Promise.all(Array.from({ length: Math.min(n, 60) }, (_, i) => seen.nth(i).evaluate(visibleText, null)))).join("\n");
        let text = await inView();
        const shown = (h: Text) => holds(text, h);
        if (has.some((h) => !shown(h))) {
          await this.current.mouse.move(1, 1); // um menu aberto pelo mouse pode estar por cima
          const last = this.actions.at(-1);
          if (last) last.rest = "default";
          await this.calm(this.cast.now(), true);
          text = await inView();
        }
        for (const h of has) {
          if (shown(h)) continue;
          await this.bring(seen.first().getByText(h).first()); // prova maior que a tela: vai até o texto dela
          text = await inView();
          if (!shown(h)) throw new Error(`"${h}" está na página, mas não dá para ler: outra coisa está por cima, ou a prova é maior que a tela (aponte show para um elemento menor)`);
        }
        proof = (await this.areaOf(await handlesOf(seen))) ?? undefined;
        if (!proof) throw new Error(`a prova ficou fora da tela: ${target}`);
      }
      for (const text of list(step.gone)) {
        const deadline = Date.now() + TIMEOUT;
        for (;;) {
          const page = await this.read(true);
          if (page && !holds(page, text)) break; // página em branco ou no meio de uma troca não prova que o texto sumiu
          if (Date.now() > deadline) throw new Error(page ? `"${text}" ainda está na ${holds(await this.read(), text) ? "tela" : "página, fora da parte que aparece no vídeo"}, e o passo diz que sumiu` : `a página ficou em branco, e isso não prova que "${text}" sumiu`);
          await sleep(80);
        }
      }
      if (this.dialog) return { proof };
      await this.look();
      return { proof, spot: proof && ((await this.current.evaluate(freeSpot, proof).catch(() => null)) ?? undefined) };
    });
  }

  /** A prova passageira, filmada enquanto estava na tela. */
  private caught(step: Step): Proof {
    const target = step.show!(this.current);
    const last = this.actions.findLast((a) => a.kind !== "scroll");
    if (!this.moment) {
      if (this.glimpse) throw new Error(`a prova passou rápido demais para filmar: ${target}. Atrase a resposta do servidor no prepare do critério (guia do roteiro, "Estado que dura pouco")`);
      throw new Error(`a prova passageira (brief) não apareceu depois da ação deste passo: ${target}. O passo precisa ter a ação que provoca esse estado, e só ela no fim`);
    }
    if (this.moment.action !== last) throw new Error(`depois do estado passageiro o passo faz outra ação ("${last?.label}"): leve essa ação para o próximo passo`);
    const { proof, spot, brief } = this.moment;
    return { proof, spot, brief };
  }

  /** Tudo que dá para ler na tela agora, com os iframes. `whole`: na página inteira, também o que está fora da parte visível. */
  async read(whole = false): Promise<string> {
    await this.arrived();
    const parts: string[] = [];
    for (const frame of this.current.frames()) {
      if (frame.url().startsWith("chrome-extension:")) {
        parts.push("PDF"); // o visualizador do navegador: o documento é uma imagem, e o texto dele não está na página
        continue;
      }
      const clip = await this.clipOf(frame);
      if (clip === undefined && !whole) continue;
      parts.push(await frame.locator("html").evaluate(visibleText, whole ? ("página" as const) : (clip ?? null), { timeout: 3000 }).catch(() => ""));
    }
    return parts.join("\n");
  }

  /* ---------------------------------------------------------------- */
  /* Mecânica                                                          */
  /* ---------------------------------------------------------------- */

  private async act<T>(fn: () => Promise<T>): Promise<T> {
    if (this.dialog) throw new Error(`há uma janela do navegador aberta ("${this.dialog.open.message()}"): use t.accept() ou t.dismiss()`);
    return scope.run("t", fn);
  }

  /** Parte visível de um iframe, nas coordenadas dele. null = página principal; undefined = fora da tela. */
  private async clipOf(frame: ReturnType<Page["mainFrame"]>): Promise<Box | null | undefined> {
    if (!frame.parentFrame()) return null;
    const box = await frame.frameElement().then((h) => h.boundingBox()).catch(() => null);
    const v = box && union([box]);
    return box && v ? { x: v.x - box.x, y: v.y - box.y, width: v.width, height: v.height } : undefined;
  }

  /** Área dos elementos na tela, sem o espaço vazio em volta do texto. */
  private async areaOf(els: ElementHandle<Element>[]): Promise<Box | null> {
    const boxes = await Promise.all(els.slice(0, 60).map(async (e) => {
      const [box, ink] = [await e.boundingBox(), await e.evaluate(inkOf)];
      return box && { x: box.x + ink.x, y: box.y + ink.y, width: ink.width, height: ink.height };
    }));
    const found = boxes.filter((b): b is Box => !!b);
    return found.length ? union(found) : null;
  }

  /** A prova está na tela agora? Não espera nem rola. */
  private async spotted(step: Step): Promise<{ text: string; proof: Box } | null> {
    const els = await handlesOf(step.show!(this.current).filter({ visible: true }));
    try {
      if (step.count === undefined ? els.length !== 1 : els.length !== step.count) return null;
      const text = (await Promise.all(els.slice(0, 60).map((e) => e.evaluate(visibleText, null)))).join("\n");
      if (list(step.has).some((h) => !holds(text, h))) return null;
      const proof = await this.areaOf(els);
      return proof && { text, proof };
    } finally {
      for (const e of els) void e.dispose().catch(() => undefined);
    }
  }

  /**
   * Procura a prova enquanto as ações correm. Com `brief`, filma o instante e confere que ela continuava lá depois da
   * foto: o quadro guardado mostra a prova com certeza. Sem `brief`, só anota, para explicar a falha.
   */
  private async watch(step: Step, on: () => boolean): Promise<void> {
    while (on()) {
      const a = this.actions.at(-1);
      const acted = a && a.kind !== "scroll" && (a.kind === "type" ? a.typed : a.down);
      if (acted && !this.dialog && this.moment?.action !== a) {
        const hit = await this.spotted(step).catch(() => null);
        if (hit) {
          const now = this.cast.now();
          this.glimpse = { from: this.glimpse?.from ?? now, to: now };
        }
        if (hit && step.brief) {
          const spot = (await this.current.evaluate(freeSpot, hit.proof).catch(() => null)) ?? undefined;
          const at = await this.cast.snap();
          if (at !== null && (await this.spotted(step).catch(() => null))) this.moment = { proof: hit.proof, spot, brief: at, action: a, seen: [...this.seen, hit.text] };
        }
      }
      await sleep(step.brief ? 6 : 90);
    }
  }

  /** Atraso em cada resposta do servidor, na página do vídeo. */
  private async network(latency: number): Promise<void> {
    this.slow ??= await this.current.context().newCDPSession(this.current).catch(() => null);
    await this.slow?.send("Network.enable").catch(() => undefined);
    await this.slow?.send("Network.emulateNetworkConditions", { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => undefined);
    if (latency) return;
    await this.slow?.detach().catch(() => undefined);
    this.slow = null;
  }

  /** Itens com esse nome que dá para clicar agora. */
  private async itemsOf(root: Page | Locator, name: string, exact: boolean): Promise<ElementHandle<Element>[]> {
    const target = (["link", "button", "menuitem", "tab", "treeitem"] as const).map((r) => root.getByRole(r, { name, exact })).reduce((a, b) => a.or(b)).or(root.getByText(name, { exact: true }));
    const els = await handlesOf(target.filter({ visible: true })).catch(() => []);
    const usable = await Promise.all(els.map((e) => e.evaluate(exposed).catch(() => false)));
    return els.filter((_, i) => usable[i]);
  }

  /** Item de menu com esse nome. Procura primeiro nos menus, e o nome inteiro antes do pedaço. As opções estão em pickItem. */
  private async menuItem(name: string, o: { group: ElementHandle<Element> | null; old?: ElementHandle<Element>[]; inside?: boolean; timeoutMs?: number }): Promise<ElementHandle<Element> | null> {
    const started = Date.now();
    const page = this.current;
    const roots = [page.locator("nav, [role=navigation], [role=menubar], [role=menu], [role=tree]"), page.locator("aside, header"), page];
    for (;;) {
      await this.arrived();
      const waited = Date.now() - started;
      for (const exact of [true, false]) for (const root of roots) {
        const els = await this.itemsOf(root, name, exact);
        if (!els.length) continue;
        // nada novo apareceu em 1,5 s: o item já estava à vista e continua valendo
        const at = await page.evaluate(pickItem, { els, under: o.group, old: waited < 1500 ? (o.old ?? []) : [], inside: !!o.inside }).catch(() => -1);
        if (at >= 0) return els[at];
        if (at === -2 && o.timeoutMs) throw new Error(`há mais de um "${name}" à vista no menu: use t.click com um seletor que case com um só`);
      }
      if (waited >= (o.timeoutMs ?? 0)) break;
      await sleep(80);
    }
    if (o.timeoutMs) throw new Error(`o menu não mostra "${name}"${o.old?.length ? ". Ele estava à vista antes do clique no grupo, que já estava aberto: clique direto nele com t.click" : ""}${await this.offer()}`);
    return null;
  }

  /** Seletor só deste elemento: a posição na lista mudaria se o menu ganhasse um item no meio do caminho. */
  private async marked(el: ElementHandle<Element>): Promise<Locator> {
    const id = String(++this.marks);
    await el.evaluate((e, id) => e.setAttribute("data-fv", id), id);
    return this.current.locator(`[data-fv="${id}"]`);
  }

  private async namesOf(seen: Locator): Promise<string> {
    const names = await Promise.all((await seen.all()).slice(0, 5).map((el) => el.evaluate(inspectTarget).then((i) => `"${i.name.slice(0, 40)}"`, () => "")));
    return [...new Set(names.filter(Boolean))].join(", ");
  }

  /** Anota o que dá para ler na tela agora. */
  async look(): Promise<void> {
    if (!this.dialog) this.seen.push(await this.read()); // com uma janela nativa aberta a página não responde
  }

  private navigates(page: Page): void {
    // o vídeo segura a tela anterior: nunca branco, esqueleto ou letra faltando
    this.turn(Promise.all([this.navigation, this.loaded(page)]), this.cast.hold());
  }

  /** Troca de página em andamento. Um erro aqui aparece no passo que espera por ela (arrived), sem derrubar o processo. */
  private turn(work: Promise<unknown>, release: () => void = () => undefined): void {
    this.navigation = work.then(() => undefined).finally(release);
    this.navigation.catch(() => undefined);
  }

  private async loaded(page: Page): Promise<void> {
    await page.waitForLoadState("load", { timeout: 30_000 }).catch(() => undefined);
    const since = Date.now();
    while (this.busy() && Date.now() - since < 4000) await sleep(40);
    await Promise.race([page.evaluate(() => document.fonts.ready.then(() => true)).catch(() => undefined), sleep(2000)]);
    await sleep(120);
  }

  /** Espera as navegações em andamento, inclusive redirecionamentos em cadeia. */
  private async arrived(): Promise<void> {
    let seen: Promise<void> | null = null;
    while (seen !== this.navigation) {
      seen = this.navigation;
      await seen;
    }
  }

  /** Há pedido ao servidor feito a partir de `since` e ainda sem resposta? Passou de 8 s, é conexão aberta. */
  private busy(since = 0): boolean {
    const now = this.cast.now();
    for (const [r, at] of this.pending) {
      if (now - at <= 8000) continue;
      this.pending.delete(r);
      if (/xhr|fetch/.test(r.resourceType())) background.add(endpoint(r));
    }
    return [...this.pending.values()].some((at) => at >= since);
  }

  /** Última ação feita, deste passo ou de um anterior. */
  private lastAction(): Action | null {
    return this.actions.findLast((a) => a.down && a.kind !== "scroll") ?? this.earlier;
  }

  /**
   * Espera a tela parar de mudar e devolve o ms em que ela parou. Página com animação que nunca para: segue quando o
   * servidor já respondeu.
   */
  private async calm(since: number, animated: boolean): Promise<number> {
    const start = this.cast.now();
    let last = start;
    let idle = 0; // tempo somado sem pedido em andamento: uma consulta a cada segundo não zera a conta
    for (;;) {
      await this.arrived();
      if (this.dialog) return this.cast.now();
      await this.filmed();
      const now = this.cast.now();
      if (!this.busy(since)) {
        idle += now - last;
        const still = Math.max(this.cast.lastChange, since);
        if (now - still >= QUIET) return still;
        if (idle > (animated ? 700 : 1600)) return now - idle;
      }
      last = now;
      if (now - start > TIMEOUT) return now;
      await sleep(20);
    }
  }

  private async settle(a: Action): Promise<void> {
    await sleep(40); // o app reage no próximo ciclo: requisição, navegação ou janela
    a.end = await this.calm(a.down, a.down - this.cast.lastChange < 90 && a.kind !== "type");
    if (this.dialog) {
      a.popup = this.dialog.popup;
      this.seen.push(this.dialog.popup.message, ...this.dialog.popup.buttons);
      return;
    }
    if (a.point) a.rest = await this.current.evaluate(pointerAt, a.point).catch(() => "default" as const);
    await this.look();
  }

  private async answer(ok: boolean, text?: string): Promise<void> {
    const d = this.dialog;
    if (!d) throw new Error("não há janela do navegador aberta (alert, confirm ou prompt)");
    const i = ok ? 0 : 1;
    if (i >= d.popup.buttons.length) throw new Error("um alert só tem OK: use t.accept()");
    if (text) d.popup.typed = text;
    const box = buttonBox(d.popup, i);
    const now = this.cast.now();
    const a: Action = { kind: "click", label: d.popup.buttons[i], box, point: { x: box.x + box.width / 2, y: box.y + box.height / 2 }, pointer: "default", ready: now, at: now, down: now, end: now };
    this.dialog = null;
    await this.act(async () => {
      this.actions.push(a);
      await whileOpen(this.current, () => (ok ? d.open.accept(text) : d.open.dismiss()));
      d.release();
      a.down = this.cast.now();
      await this.settle(a);
    });
  }

  private dialogOpens(): Promise<void> {
    return new Promise((r) => (this.onDialog = r));
  }

  /** O elemento, quando houver um só visível. Mensagem de erro com o que existe na tela. */
  private async only(target: Locator, what: string, timeoutMs = TIMEOUT): Promise<Locator> {
    const deadline = Date.now() + timeoutMs;
    const seen = target.filter({ visible: true });
    for (;;) {
      await this.arrived();
      const n = await seen.count();
      if (n === 1) return seen;
      if (Date.now() > deadline || (n > 1 && Date.now() > deadline - timeoutMs + 3000)) {
        if (n > 1) throw new Error(`${what}: o seletor casa com ${n} elementos visíveis (${await this.namesOf(seen)}), precisa ser um só: ${target}. O nome vale por pedaço: use exact: true com o nome inteiro, ou procure dentro da linha ou do painel`);
        throw new Error(`${what}: não apareceu na tela em ${Math.round(timeoutMs / 1000)}s: ${target}${await this.offer()}`);
      }
      await sleep(60);
    }
  }

  /** Nomes do que dá para usar na tela agora: quem escreveu o roteiro corrige sem abrir o navegador. */
  private async offer(): Promise<string> {
    const names = await this.current
      .locator("button, a, input, select, textarea, [role=button], [role=menuitem], [role=tab], [role=switch], [role=option]")
      .filter({ visible: true })
      .evaluateAll((els) => els.slice(0, 80).map((e) => {
        const f = e as HTMLInputElement;
        return `${e.closest("[aria-hidden=true],[inert]") ? "(atrás do que está aberto por cima) " : ""}${e.getAttribute("role") ?? e.tagName.toLowerCase()} "${(e.getAttribute("aria-label") || f.labels?.[0]?.innerText || f.innerText || f.placeholder || f.value || f.title || "").replace(/\s+/g, " ").trim().slice(0, 40)}"`;
      }))
      .catch(() => [] as string[]);
    return names.length ? `\n      na tela agora (${this.current.url()}): ${[...new Set(names)].slice(0, 40).join(", ")}` : `\n      a tela está vazia (${this.current.url()})`;
  }

  /** Leva a tela e o mouse até o alvo e deixa a ação pronta para acontecer. */
  private async approach(kind: Action["kind"], target: Locator, label?: string): Promise<Action> {
    const what = label ?? "alvo";
    const el = await this.only(target, what);
    const deadline = Date.now() + TIMEOUT;
    let info: Target;
    let box: Box;
    let calmBox = "";
    for (;;) {
      await this.bring(el);
      const b = await el.boundingBox();
      info = await el.evaluate(inspectTarget);
      const now = b ? JSON.stringify(b) : "";
      if (b && b.width > 1 && b.height > 1 && !info.disabled && !info.covered && now === calmBox) {
        box = b;
        break;
      }
      calmBox = now;
      if (Date.now() > deadline) {
        const why = !b || b.width <= 1 ? "não tem tamanho na tela (clique no rótulo dele)" : info.disabled ? "está desabilitado" : info.covered ? `está coberto por ${info.covered}` : "não para de se mexer";
        throw new Error(`"${label ?? info.name}": ${why}: ${target}`);
      }
      await sleep(50);
    }
    const name = label ?? info.name;
    if (!name) throw new Error(`o alvo não tem nome na tela: passe o nome dele no último argumento (ex.: t.click(alvo, "Editar")): ${target}`);
    await this.filmed();
    const point = { x: box.x + info.dx, y: box.y + info.dy };
    const a: Action = {
      kind, label: name, box: union([box])!, point: { x: Math.round(point.x), y: Math.round(point.y) },
      pointer: info.cursor === "pointer" ? "pointer" : info.cursor === "text" || (info.cursor === "auto" && /^(input|textarea)$/.test(info.tag) && !/^(checkbox|radio|button|submit|file)$/.test(info.type)) ? "text" : "default",
      ready: this.cast.now(), at: 0, down: 0, end: 0,
    };
    this.actions.push(a);
    this.seen.push(name);
    await this.current.mouse.move(point.x, point.y);
    // efeito de mouse em cima (cor do botão, dica): entra inteiro antes do clique
    const from = this.cast.now();
    do await this.filmed();
    while (this.cast.now() - Math.max(from, this.cast.lastChange) < 70 && this.cast.now() - from < 350);
    a.at = this.cast.now();
    return a;
  }

  private async press1(a: Action): Promise<void> {
    const { x, y } = a.point!;
    a.down = this.cast.now();
    await this.gesture((page) => page.mouse.click(x, y));
  }

  /** Faz o gesto e espera a resposta, que não chega quando ele abre uma janela do navegador ou fecha a própria aba. */
  private async gesture(make: (page: Page) => Promise<void>): Promise<void> {
    const page = this.current;
    const made = whileOpen(page, () => make(page));
    made.catch(() => undefined);
    await Promise.race([made, this.dialogOpens()]);
  }

  /** Rola devagar até o elemento, um quadro por passo: no vídeo sai liso, sem depender da velocidade do PC. */
  private async bring(el: Locator): Promise<void> {
    const plans: JSHandle<ScrollPlan>[] = [];
    let handle = (await el.elementHandle({ timeout: TIMEOUT })) as ElementHandle<Element> | null;
    while (handle) {
      plans.push(await handle.evaluateHandle(scrollPlan));
      const frame = await handle.ownerFrame();
      handle = frame?.parentFrame() ? ((await frame.frameElement()) as ElementHandle<Element>) : null;
    }
    const dist = Math.max(0, ...(await Promise.all(plans.map((p) => p.evaluate((s) => Math.max(0, ...s.map((i) => Math.max(Math.abs(i.top[1] - i.top[0]), Math.abs(i.left[1] - i.left[0])))))))));
    if (!dist) return;
    await this.filmed();
    const now = this.cast.now();
    const a: Action = { kind: "scroll", label: "", box: null, point: null, pointer: "default", ready: now, at: now, down: now, end: now };
    const steps = Math.max(9, Math.min(24, Math.round(dist / 36)));
    await this.cast.byHand(async (snap) => {
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        await Promise.all(plans.map((p) => p.evaluate(scrollStep, t * t * t * (10 - 15 * t + 6 * t * t))));
        await snap();
      }
    });
    a.end = this.cast.now();
    this.actions.push(a);
    await this.calm(a.down, true); // lista que carrega mais itens ao rolar
  }
}

/** Texto do elemento inteiro (também o que ainda está fora da tela), com o rótulo do campo: serve para esperar a prova chegar. */
function visibleTextOf(el: Element): string {
  const pair = [el, ...(el instanceof HTMLLabelElement ? [el.control] : ((el as HTMLInputElement).labels ?? []))].filter((e): e is Element => !!e);
  const fields = pair.flatMap((e) => [e, ...e.querySelectorAll("input,select,textarea")]).map((f) => (f instanceof HTMLSelectElement ? f.selectedOptions[0]?.label : (f instanceof HTMLInputElement && f.type !== "password") || f instanceof HTMLTextAreaElement ? f.value : "") ?? "");
  return [...pair.map((e) => (e as HTMLElement).innerText ?? e.textContent ?? ""), ...fields].join("\n");
}
