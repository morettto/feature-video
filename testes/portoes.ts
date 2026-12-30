/**
 * portoes.ts - as travas funcionam? Cada critério aqui repete de propósito um defeito que já saiu em vídeo entregue, e
 * a gravação precisa RECUSAR, com uma mensagem que diga o que corrigir. Roda no app-clinica (porta 4410).
 */
import assert from "node:assert/strict";
import http from "node:http";
import type { Page } from "playwright";
import { APP, BODY, CANVAS, CAPTIONS, caption, criterionCard, FONT, introCard, notes, notices, outroCard, rail, RAIL, styles } from "../src/frames";
import { dialogPopup, downloadPopup, listPopup } from "../src/popup";
import type { Criterion, Step } from "../src/types";
import { fit, fontFace } from "../scripts/canvas";
import { problemsOf } from "../scripts/check";
import { openContext, record } from "../scripts/record";
import { Screen as Tela } from "../scripts/screen";
import { video, type Screen } from "../scripts/video";

const menu = (grupo: string, item: string): Step => ({
  say: `No menu ${grupo}, eu abro ${item}.`,
  do: (t) => t.menu(grupo, item),
});
const tabelas = menu("Cadastros", "Tabelas de preços");
const row = (nome: string) => (p: Screen["page"]) => p.getByRole("row", { name: nome });

const calculo = menu("Operação", "Cálculo de cobrança");
const busca = (s: Partial<Step> & { say: string }, depois?: Step["do"]): Step => ({
  do: async (t) => {
    await t.type(t.page.getByLabel("Consulta"), "48217");
    await t.click(t.page.getByRole("button", { name: "Buscar" }));
    await depois?.(t);
  },
  show: (p) => p.getByText("Carregando"),
  has: "Carregando",
  ...s,
});

/**
 * Tudo que o vídeo desenha, com os maiores textos que o roteiro aceita: cabe na peça, não encolhe abaixo do que se lê com
 * o vídeo pela metade, e o canhoto não se mexe de um corte para o outro. Uma tecla posicionada pela borda da tela de
 * desenho já ficou fora do vídeo.
 */
async function tudoNoQuadro(page: Page) {
  type Peca = { nome: string; html: string; size: { width: number; height: number }; minimo?: number };
  const span = { from: 0, to: 60 };
  const box = { x: 1200, y: 690, width: 80, height: 30 }; // canto de baixo, à direita
  const demo = {
    source: [0], moves: [{ ...span, x0: 1240, y0: 700, x1: 1240, y1: 700, pointer: "default" as const }], clicks: [], urls: [{ at: 0, url: "http://localhost/tela" }], proofs: [], keys: [], skips: [],
    rings: [{ ...span, box, kind: "target" as const }, { ...span, box, kind: "proof" as const }],
    popups: [listPopup(box, ["Selecione", "Opção de nome comprido"], 1), dialogPopup("prompt", "Nome do registro?"), downloadPopup("relatorio-de-fechamento-do-mes-de-novembro.csv")].map((popup) => ({ ...span, popup })),
  };
  const avisos = [
    { ...demo, keys: [{ ...span, label: "Ctrl+Shift+S" }] }, { ...demo, skips: [{ ...span, sec: 112.5 }] },
    ...demo.popups.map((p) => ({ ...demo, popups: [p] })), { ...demo, popups: [] },
  ].map((d) => notices({ ...d, popups: d.keys.length + d.skips.length ? [demo.popups[1]] : d.popups }, 30));
  const janela = "Reprodução da janela do navegador"; // com uma janela redesenhada na tela, isso é dito o tempo todo
  assert.deepEqual(avisos, [["Teclas Ctrl+Shift+S", janela], ["Espera de 112,5 s encurtada", janela], ["Reprodução da lista do navegador"], [janela], ["Reprodução do aviso do navegador"], []]);

  const texto = (n: number, i = 0) => ["Tabela de preços por operadora de saúde ", "O gestor vincula a operadora ", "Vencimento, desconto e observação "][i % 3].repeat(9).slice(0, n).trim();
  const m = (n: number, letras = 90) => ({
    title: texto(90), before: texto(170), after: texto(170), goal: texto(150), brand: { name: "Rede Clínica Aurora" }, recordedAt: new Date().toISOString(), commit: "0123abc com mudanças locais", chapters: [],
    criteria: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: texto(letras, i), why: texto(230) })),
  }) as never;
  const cues = [0, 0, 0, 0, 0];
  const longe = "https://homologacao.exemplo.com.br/cadastros/tabelas-de-precos/215/operadoras-vinculadas?aba=historico&pagina=12&ordem=vencimento";
  const inteiro = "https://homologacao.exemplo.com.br/cadastros/tabelas-de-precos/215?aba=operadoras-vinculadas";
  const videos = [m(1), m(5), m(12), m(15), m(20, 60), m(30, 40)].map((v) => ({ v, n: (v as { criteria: unknown[] }).criteria.length }));
  const pecas: Peca[] = [
    { nome: "marcas", html: notes(demo, 30), size: APP, minimo: 0 },
    ...avisos.map((a) => ({ nome: `legenda com "${a.join()}"`, html: caption(texto(150), 10, 12, longe, a), size: CAPTIONS })),
    ...videos.flatMap(({ v, n }): Peca[] => [
      { nome: `abertura ${n}`, html: introCard(v, cues, 99), size: BODY }, { nome: `critério ${n}`, html: criterionCard(v, n - 1, cues, 99), size: BODY }, { nome: `fecho ${n}`, html: outroCard(v, 999), size: BODY, minimo: n > 12 ? 24 : 26 },
      ...[-1, 0, n - 1, n].map((i) => ({ nome: `canhoto ${i} de ${n}`, html: rail(v, i), size: RAIL })),
    ]),
  ];
  await page.setViewportSize({ width: CANVAS.width, height: CANVAS.height });
  await page.setContent(`<script>var __name=(f)=>f</script><style>${fontFace()}${styles()}</style><body></body>`);
  await page.evaluate((f) => document.fonts.load(`500 40px "${f}"`, "Ação 0123"), FONT);
  const onde = async (url: string, notas: string[] = []) => { await page.evaluate(fit, caption("Abro.", 10, 12, url, notas)); return page.locator(".onde").innerText(); };
  assert.equal(await onde(inteiro), inteiro.slice(8), "endereço que cabe aparece inteiro");
  assert.match(await onde(longe, avisos[0]), /^homologacao.*….*vencimento$/, "endereço que não cabe perde só o miolo");
  assert.match(await onde(`https://m.com/${"MW08".repeat(40)}/fim`), /^m\.com.*….*fim$/, "a conta é pela largura das letras, e não pela quantidade");
  const lugares = new Map<string, string>();
  for (const { nome, html, size, minimo = 26 } of pecas) {
    assert.deepEqual(await page.evaluate(fit, html), [], `${nome}: o texto não cabe`);
    const { fora, miudo, lugar } = await page.evaluate(([w, h, min]) => {
      const all = [...document.querySelectorAll<HTMLElement>("body *")];
      const at = (e: Element) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
      const name = (e: Element) => `<${e.tagName.toLowerCase()} class="${e.getAttribute("class") ?? ""}"> ${at(e)}`;
      return {
        fora: all.filter((e) => { const [l, t, r, b] = at(e); return r > l && b > t && (l < 0 || t < 0 || r > w || b > h || (e.classList.contains("onde") && e.scrollWidth > e.clientWidth)); }).map(name),
        miudo: all.filter((e) => [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < min).map((e) => `${name(e)} ${getComputedStyle(e).fontSize}`),
        lugar: ["h2", "h2 b", ".casas", ".nomes", "dl"].map((s) => document.querySelector(`.canhoto ${s}`)).map((e) => (e ? at(e).slice(0, 2).join() : "")).join(" "),
      };
    }, [size.width, size.height, minimo] as const);
    assert.deepEqual(fora, [], `${nome}: parte da peça fica fora do quadro`);
    assert.deepEqual(miudo, [], `${nome}: texto pequeno demais`);
    if (!nome.startsWith("canhoto")) continue;
    const video = nome.split(" de ")[1];
    assert.equal(lugar, lugares.get(video) ?? lugar, `${nome}: o canhoto mudou de lugar`);
    lugares.set(video, lugar);
  }
  assert.equal((await page.evaluate(fit, outroCard(m(20), 999))).length, 1, "20 nomes de 90 letras não cabem no cartão final, e isso precisa ser dito");
  console.log(`[portoes] ${pecas.length} peças do vídeo cabem inteiras, legíveis pela metade do tamanho, com os maiores textos`);
}

/**
 * Nenhuma palavra sai partida entre duas linhas, nem o "R$" separado do valor. Só o que é mais largo que a linha inteira,
 * como um e-mail na coluna estreita, pode quebrar no meio.
 */
async function palavrasInteiras(page: Page) {
  const nomes = ["O filtro Recusado lista só os reembolsos recusados", "Internacionalização das responsabilidades compartilhadas", "Pedido de R$ 1.250,00 vai para o gestor", "Contato por atendimento.corporativo@exemplo.com.br"];
  const v = {
    title: "Desenvolvimento de contraprestações interdependentes", before: "Uma despesa de R$ 320,50 ia para o gestor.", after: "O limite é R$ 500,00. Uma despesa de Transporte de R$ 320,50 fica Aprovado, sem passar pelo gestor.", goal: "Aprovar na hora.",
    brand: { name: "Transcontinental" }, recordedAt: new Date().toISOString(), commit: "0123abc com mudanças locais", chapters: [],
    criteria: [...nomes, ...nomes, ...nomes].map((name, i) => ({ id: `c${i}`, name, why: "O limite é R$ 500,00. Uma despesa de Transporte de R$ 320,50 deve ficar Aprovado, sem passar pelo gestor." })),
  } as never;
  const cues = [0, 0, 0, 0, 0];
  const pecas = [introCard(v, cues, 99), outroCard(v, 999), ...nomes.flatMap((_, i) => [criterionCard(v, i, cues, 99), rail(v, i)]), caption("São o 3102, de Caio Mendes, e o 3106, de Gil Teixeira, os dois com situação Recusado.", 1, 4, "http://localhost:4430/#/reembolsos")];
  const linhas = () => {
    const out: string[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) for (const w of n.textContent!.matchAll(/[^ \n]+/g)) {
      const r = document.createRange();
      r.setStart(n, w.index);
      r.setEnd(n, w.index + w[0].length);
      if (new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size > 1) out.push(w[0]);
    }
    return out;
  };
  for (const html of pecas) {
    assert.deepEqual(await page.evaluate(fit, html), [], "o texto não cabe");
    assert.deepEqual((await page.evaluate(linhas)).filter((w) => !w.includes("@")), [], `palavra partida entre duas linhas em ${html.slice(0, 40)}`);
  }
  const quebra = await page.evaluate(() => {
    const [p] = document.querySelectorAll(".legenda p");
    const r = document.createRange();
    const text = p.firstChild!;
    const top = (i: number) => { r.setStart(text, i); r.setEnd(text, i + 1); return r.getBoundingClientRect().top; };
    const at = [...text.textContent!].findIndex((_, i) => i > 0 && top(i) > top(0) + 20);
    return [text.textContent!.slice(0, at).trim(), document.querySelector(".onde")!.textContent!];
  });
  assert.match(quebra[0], /\p{L}{4,},?$|\d,?$/u, `a primeira linha da legenda acaba em palavra curta: "${quebra[0]}"`);
  assert.equal(quebra[1], "localhost:4430/#/reembolsos");
  console.log(`[portoes] ${pecas.length} peças sem palavra partida, sem "R$" longe do valor`);
}

/** Campo em que o clique abre outra coisa: [nome, atributos, código do clique]. */
const CAMPOS = `<!doctype html><meta charset="utf-8"><h1>Campos</h1><div id="form">
  <p><label>Data da despesa <input id="data" role="combobox" aria-haspopup="dialog" aria-expanded="false"></label></p>
  <p><label>Data da entrega <input id="presa"></label></p>
  <p><label>Data do vale <input id="leitura" readonly></label></p>
  <p><label>CEP <input oninput="this.value=this.value.replace(/\\D/g,'')"></label></p>
  <p><span id="cidade" role="combobox" aria-expanded="false" tabindex="0" aria-label="Cidade">Escolha a cidade</span></p></div>
  <div id="cal" role="dialog" aria-label="Calendário" hidden><button>Mês anterior</button><button id="dia">15</button></div>
  <div id="lista" hidden><input id="busca" aria-label="Buscar cidade"><p id="achou"></p></div>
  <script>
    let dono;
    const abre = (campo) => () => { dono = campo; cal.hidden = false; campo.ariaExpanded = "true"; setTimeout(() => { form.ariaHidden = "true"; dia.focus(); }, 50); };
    data.onclick = abre(data);
    presa.onclick = () => { abre(presa)(); presa.removeAttribute("aria-expanded"); };
    addEventListener("focusin", (e) => { if (!cal.hidden && !cal.contains(e.target)) setTimeout(() => dia.focus(), 20); });
    cal.onkeydown = (e) => { if (e.key !== "Escape" || dono === presa) return; cal.hidden = true; form.removeAttribute("aria-hidden"); dono.ariaExpanded = "false"; dono.focus(); };
    cidade.onclick = () => { lista.hidden = false; cidade.ariaExpanded = "true"; busca.focus(); };
    busca.oninput = () => (achou.textContent = "Encontrei " + busca.value);
  </script>`;

/** [defeito, passos, mensagem esperada] */
const cases: [string, Step[], RegExp][] = [
  // "tá aqui as operadoras da tabela 215", com a tela mostrando outra coisa
  ["numero-fora-da-tela", [tabelas, { say: "Aqui estão as operadoras da tabela 215.", show: (p) => p.getByRole("heading", { name: "Tabelas de preços" }), has: "Tabelas" }], /diz 215, e isso não está escrito na tela/],
  ["operadora-fora-da-tela", [tabelas, { say: "A lista mostra a tabela vinculada à operadora Vale Sul Saúde.", show: (p) => p.getByRole("heading", { name: "Tabelas de preços" }), has: "Tabelas" }], /diz Vale, e isso não está escrito na tela/],
  ["quantidade-errada", [tabelas, { say: "A busca encontra 7 tabelas.", show: (p) => p.getByText("tabelas encontradas"), has: "encontradas" }], /quantidade 7/],
  ["contagem-errada", [tabelas, { say: "Aparece uma linha com o cabeçalho Código.", show: (p) => p.getByRole("columnheader", { name: "Código" }), count: 3 }], /a frase conta 3, mas a tela tem 1/],
  // clique que a voz não anuncia
  ["alvo-sem-nome", [tabelas, { say: "Agora eu continuo a busca.", do: (t) => t.click(t.page.getByRole("button", { name: "Filtrar" })), show: row("Código"), has: "Código" }], /não diz o nome do que é usado na tela: "Filtrar"/],
  ["acoes-demais", [tabelas, { say: "Escolho a situação Ativa, digito o código 215, clico em Filtrar e abro Editar.", do: async (t) => { await t.select(t.page.getByLabel("Situação"), "Ativa"); await t.type(t.page.getByLabel("Código"), "215"); await t.click(t.page.getByRole("button", { name: "Filtrar" })); await t.click(t.page.getByRole("link", { name: "Editar tabela 215" })); } }, { say: "A tabela aberta é a 215.", show: (p) => p.getByRole("heading", { level: 1 }), has: "215" }], /4 ações numa frase só/],
  // chegar na tela sem passar pelo menu
  ["pula-o-menu", [{ say: "Abro as Tabelas de preços.", do: (t) => t.page.goto("http://localhost:4410/tabelas"), show: row("Código"), has: "Código" }], /page\.goto\(\) não pode dentro de um passo.*clicando no menu/],
  ["endereco-direto", [{ say: "Abro as Tabelas de preços.", do: (t) => t.visit("/tabelas"), show: row("Código"), has: "Código" }], /t\.visit abre um endereço direto/],
  ["clique-escondido", [tabelas, { say: "Clico em Filtrar e a lista aparece.", do: (t) => t.page.getByRole("button", { name: "Filtrar" }).click(), show: row("Código"), has: "Código" }], /locator\.click\(\) não pode dentro de um passo/],
  // prova que não prova
  ["prova-ausente", [tabelas, { say: "O sistema mostra o aviso de sucesso.", show: (p) => p.getByText("Sucesso"), has: "Sucesso" }], /a prova \(show\) não apareceu/],
  ["prova-sem-o-texto", [tabelas, { say: "A primeira linha mostra a situação bloqueada.", show: row("175"), has: "Bloqueada" }], /a prova não contém "Bloqueada"\. Ela mostra: "175/],
  ["prova-ambigua", [tabelas, { say: "A linha da tabela aparece na lista.", show: (p) => p.getByRole("row"), has: "175" }], /show casou com \d+ elementos/],
  ["nao-sumiu", [tabelas, { say: "A tabela 175 não está mais na lista.", gone: "Particular Blumenau 1" }], /"Particular Blumenau 1" ainda está na tela/],
  ["nao-sumiu-duas-celulas", [tabelas, { say: "A tabela 175 não está mais na lista.", gone: "175 Particular Blumenau 1" }], /"175 Particular Blumenau 1" ainda está na tela/],
  ["so-rolou-para-fora", [tabelas, { say: "Clico em Editar tabela 175, e o painel de operadoras sumiu.", do: (t) => t.click(t.page.getByRole("link", { name: "Editar tabela 175" })), gone: "Não há operadoras vinculadas" }], /"Não há operadoras vinculadas" ainda está na página, fora da parte que aparece no vídeo/],
  // alvo que uma pessoa não conseguiria usar
  ["alvo-inexistente", [tabelas, { say: "Clico em Exportar.", do: (t) => t.click(t.page.getByRole("button", { name: "Exportar" })), show: row("Código"), has: "Código" }], /não apareceu na tela em \d+s[\s\S]*na tela agora[\s\S]*"Filtrar"/],
  ["alvo-ambiguo", [tabelas, { say: "Clico em Editar.", do: (t) => t.click(t.page.getByRole("link", { name: "Editar" })), show: row("Código"), has: "Código" }], /casa com \d+ elementos visíveis \("Editar tabela 175", /],
  ["menu-sem-o-item", [{ say: "No menu Cadastros, eu abro Fretes.", do: (t) => t.menu("Cadastros", "Fretes"), show: row("Código"), has: "Código" }], /o menu não mostra "Fretes"[\s\S]*na tela agora[\s\S]*"Pacientes"/],
  // estado que passa logo
  ["passageiro-sem-brief", [calculo, busca({ say: "Digito 48217, clico em Buscar, e a lista mostra Carregando." })], /apareceu por [\d,]+s logo depois da ação e sumiu[\s\S]*brief: true/],
  ["passageiro-ausente", [calculo, busca({ say: "Digito 48217, clico em Buscar, e aparece Processando.", show: (p) => p.getByText("Processando"), has: "Processando", brief: true })], /prova passageira \(brief\) não apareceu/],
  ["passageiro-no-meio", [calculo, busca({ say: "Digito 48217, clico em Buscar com Carregando e abro Ações.", brief: true }, (t) => t.click(t.page.getByRole("button", { name: "Ações ▾" })))], /depois do estado passageiro o passo faz outra ação \("Ações/],
];

/** Erros que só o texto já mostra: precisam sair em segundos, sem abrir o navegador. */
const base = { title: "Teste", app: "http://localhost:4410", before: "era de um jeito", after: "ficou de outro", goal: "testar as travas" };
const ok: Step = { say: "A lista aparece na tela.", show: row("Código"), has: "Código" };
const texts: [string, Partial<Criterion>, RegExp][] = [
  ["sem prova", { steps: [{ say: "Clico em Filtrar agora.", do: (t) => t.press("Enter") }] }, /nenhum passo prova o critério/],
  ["termina sem resultado", { steps: [ok, { say: "Clico em Filtrar agora.", do: (t) => t.press("Enter") }] }, /o último passo precisa mostrar o resultado/],
  ["afirma sem provar", { steps: [{ say: "O sistema mostra as 2 operadoras da tabela 215.", do: (t) => t.press("Enter") }, ok] }, /afirma um resultado \("mostra"\)/],
  ["nome com prefixo", { name: "Critério 1: valida o CPF" }, /escreva só o nome/],
  ["número por extenso", { steps: [{ ...ok, say: "A lista tem quatrocentas e quinze linhas." }] }, /número em algarismos/],
  ["mil por extenso", { steps: [{ ...ok, say: "O valor passa a ser de mil reais." }] }, /número em algarismos \("mil"\)/],
  ["valor que muda com o idioma", { steps: [{ ...ok, say: "A lista mostra 1,234 pedidos." }] }, /"1,234" é um valor em inglês e outro em português/],
  ["data que muda com o idioma", { why: "O total de $1,250.90 vence em 05/06/2026." }, /"05\/06\/2026" é um valor em inglês/],
  ["símbolo lido em voz alta", { why: "O campo `cpf` é obrigatório." }, /tire os símbolos/],
  ["frase comprida demais", { steps: [{ ...ok, say: `A lista ${"mostra mais uma linha e ".repeat(9)}acabou.` }] }, /cabem 150/],
  ["nada na tela", { steps: [{ say: "Agora vem a parte importante." }, ok] }, /nada acontece na tela/],
  ["show sem has", { steps: [{ say: "A lista aparece na tela.", show: ok.show }] }, /show precisa de has/],
  ["estado passageiro sem a ação", { steps: [{ ...ok, brief: true }] }, /brief precisa, no mesmo passo, da ação/],
  ["senha no roteiro", { login: async (page) => { await page.getByLabel("Senha").fill("minha-senha-123"); } }, /senha escrita no roteiro/],
];

/** O que o vídeo desenha e o que conta como escrito na tela. Devolve um PDF de verdade, para o teste dos arquivos. */
async function desenhos(): Promise<Buffer> {
  // texto que só existe escondido não conta como "ainda está lá"; texto fora da parte visível conta
  const context = await openContext(video({ ...base, criteria: [] }), null);
  const page = await context.newPage();
  await page.setContent(`<style>.fora{position:fixed;top:0;width:200px}</style>
    <p>à vista</p><p style="opacity:0">aviso apagado</p><p style="display:none">sem exibir</p><p style="visibility:hidden">invisível</p>
    <div style="height:0;overflow:hidden">grupo recolhido</div><div class="fora" style="left:-200px">gaveta esquerda</div><div class="fora" style="left:100vw">gaveta direita</div>
    <span style="position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap">só leitor de tela</span>
    <div style="height:60px;overflow:auto"><div style="height:400px">topo da lista</div><p>linha rolada</p></div>
    <div style="width:300px;overflow:auto"><div style="width:3000px;text-align:right">coluna rolada</div></div>
    <div id="d" style="width:300px;overflow:auto"><div style="width:3000px">primeira coluna</div></div>
    <div class="fora" style="left:-200px"><div style="height:50px;overflow:auto"><div style="height:400px">lista da gaveta</div></div></div>
    <section id="s"></section><iframe srcdoc="<p>dentro do quadro</p>"></iframe><iframe style="display:none" srcdoc="<p>quadro escondido</p>"></iframe>
    <div style="height:3000px"></div><p>fim da página</p><input value="valor digitado">`);
  await page.evaluate(() => {
    document.getElementById("s")!.attachShadow({ mode: "open" }).innerHTML = "<p>componente</p>";
    document.getElementById("d")!.scrollLeft = 2000;
  });
  await page.frameLocator("iframe").first().getByText("dentro do quadro").waitFor();
  const screen = new Tela();
  await screen.follow(page);
  const [now, whole] = [await screen.read(), await screen.read(true)];
  const pdf = await page.pdf();
  await tudoNoQuadro(page);
  await palavrasInteiras(page);
  await context.browser()!.close();
  const there = ["à vista", "topo da lista", "linha rolada", "coluna rolada", "primeira coluna", "componente", "dentro do quadro", "fim da página", "valor digitado"];
  const hidden = ["aviso apagado", "sem exibir", "invisível", "grupo recolhido", "gaveta esquerda", "gaveta direita", "lista da gaveta", "só leitor de tela", "quadro escondido"];
  assert.deepEqual([there.filter((x) => !whole.includes(x)), hidden.filter((x) => whole.includes(x))], [[], []], `página inteira:\n${whole}`);
  assert.deepEqual(["linha rolada", "coluna rolada", "primeira coluna", "fim da página", ...hidden].filter((x) => now.includes(x)), [], `parte visível:\n${now}`);
  console.log("[portoes] texto fora da vista conta, texto escondido não");
  return pdf;
}

async function main(): Promise<void> {
  for (const [name, part, want] of texts) {
    const problems = problemsOf({ ...base, criteria: [{ id: "ca-01", name: "Lista de tabelas", why: "A lista precisa abrir.", steps: [ok], ...part }] });
    assert.ok(problems.some((p) => want.test(p)), `"${name}" passou: ${JSON.stringify(problems)}`);
  }
  assert.deepEqual(problemsOf({ ...base, criteria: [{ id: "ca-01", name: "Lista de tabelas", why: "A lista precisa abrir.", steps: [{ say: "Escolho a operadora Vale Sul e clico em Filtrar.", do: (t) => t.press("Enter") }, ok] }] }), [], "roteiro certo foi recusado");
  const valores = (why: string, context?: { locale: string }) => problemsOf({ ...base, context, criteria: [{ id: "ca-01", name: "Lista de tabelas", why, steps: [ok] }] });
  assert.deepEqual([valores("São 1,234 pedidos até 05/06/2026.", { locale: "en-US" }), valores("O litro a R$ 5,789, 12,5 kg e $12,500 até 30/12/2026."), valores("O saco de 12,500 kg sai por R$ 45,90 em 05/06/2026.")], [[], [], []], "valor sem dúvida foi recusado");
  console.log(`[portoes] ${texts.length} erros de texto recusados`);

  const desenhado = desenhos();
  desenhado.catch(() => undefined); // o erro aparece no await
  const v = video({ ...base, criteria: cases.map(([id, steps]) => ({ id, name: id, why: id, steps })) });
  const problems = await record(v);
  const bad = cases.filter(([id, , want]) => !problems.some((p) => p.startsWith(`${id}`) && want.test(p)));
  for (const [id, , want] of bad) console.error(`  - ${id}: esperava ${want}, veio ${JSON.stringify(problems.filter((p) => p.startsWith(id)), null, 1)}`);
  if (bad.length) throw new Error(`${bad.length} defeito(s) passaram pelas travas`);
  console.log(`[portoes] ${cases.length} defeitos de tela recusados`);

  // roteiro certo que derrubava a gravação: acaba com a aba nova aberta, e o navegador fecha as duas de uma vez
  const aba = await record(video({ ...base, criteria: [{ id: "aba", name: "aba", why: "aba", steps: [calculo, { say: "Abro Ações, escolho Exportar planilha, e a Exportação abre em outra aba.", do: async (t) => { await t.click(t.page.getByRole("button", { name: "Ações ▾" })); await t.click(t.page.getByRole("menuitem", { name: "Exportar planilha" })); }, show: (p) => p.getByRole("heading", { level: 1 }), has: "Exporta" }] }] }));
  assert.deepEqual(aba, []);
  console.log("[portoes] critério que acaba em outra aba grava sem erro");

  // arquivos: o aviso de download aparece mesmo quando chega atrasado, e o PDF aberto no navegador conta como PDF na tela
  const abrir = "window.open(window.URL.createObjectURL(b))";
  const arquivos: [nome: string, codigo: string, frase: string, prova?: Step["show"]][] = [
    ["Baixar planilha", "location.href='/x.csv'", "O navegador baixa o arquivo relatorio-11.csv."],
    ["Baixar em outra aba", "window.open('/x.csv')", "O navegador baixa o arquivo relatorio-11.csv."],
    ["Gerar planilha", "const a=document.createElement('a');a.href=window.URL.createObjectURL(new Blob(['a;b']));a.download='relatorio-11.csv';setTimeout(()=>a.click(),900)", "O navegador baixa o arquivo relatorio-11.csv."],
    ["Abrir boleto", "window.open('/b.pdf')", "O boleto abre em PDF, em outra aba.", (p) => p.locator("body")],
    ["Imprimir boleto", `fetch('/b.pdf').then(r=>r.blob()).then(b=>${abrir})`, "O boleto abre em PDF, em outra aba.", (p) => p.locator("body")],
    ["Mostrar boleto", "const f=document.createElement('iframe');f.src='/b.pdf';f.width=800;f.height=400;document.body.append(f)", "O boleto aparece em PDF na mesma página.", (p) => p.locator("iframe")],
    ["Imprimir página", "window.print()", "A tela Arquivos continua aberta."],
  ];
  const pdf = await desenhado;
  const server = http.createServer((q, s) => {
    if (q.url === "/x.csv") setTimeout(() => s.writeHead(200, { "content-type": "text/csv", "content-disposition": 'attachment; filename="relatorio-11.csv"' }).end("a;b"), 300);
    else if (q.url === "/b.pdf") s.writeHead(200, { "content-type": "application/pdf" }).end(pdf);
    else if (q.url === "/campos") s.writeHead(200, { "content-type": "text/html" }).end(CAMPOS);
    else s.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><h1>Arquivos</h1>${arquivos.map(([nome, codigo]) => `<p><button onclick="${codigo}">${nome}</button></p>`).join("")}`);
  }).listen(0);
  const { port } = server.address() as { port: number };
  const baixados = await record(video({
    ...base, app: `http://localhost:${port}`,
    criteria: arquivos.map(([nome, , frase, prova], i) => ({ id: `arquivo-${i}`, name: nome, why: nome, steps: [{ say: `Clico em ${nome}.`, do: (t) => t.click(t.page.getByRole("button", { name: nome })) }, { say: frase, show: prova ?? ((p) => p.getByRole("heading")) }] })),
  }));
  assert.deepEqual(baixados, []);
  console.log(`[portoes] ${arquivos.length} jeitos de baixar, abrir e imprimir gravam certo`);

  // digitar num campo em que o clique abre um calendário ou uma lista: o texto entra, ou a gravação diz que não entrou
  const digita = (campo: string, valor: string, resto: Partial<Step>): Step[] => [{ say: `Em ${campo}, digito ${valor}.`, do: (t) => t.type(t.page.getByRole("combobox", { name: campo }).or(t.page.getByRole("textbox", { name: campo })), valor), ...resto }];
  const campos = await record(video({
    ...base, app: `http://localhost:${port}/campos`,
    criteria: [
      { id: "calendario", name: "a", why: "a", steps: digita("Data da despesa", "15/12/2026", { show: (p) => p.getByLabel("Data da despesa"), has: "15/12/2026" }) },
      { id: "busca-da-lista", name: "b", why: "b", steps: digita("Cidade", "Lages", { show: (p) => p.getByText("Encontrei"), has: "Encontrei Lages" }) },
      { id: "campo-que-recusa", name: "c", why: "c", steps: digita("CEP", "abc", { say: "Digito letras no CEP, e ele continua vazio.", show: (p) => p.getByLabel("CEP"), has: "CEP" }) },
      { id: "teclado-preso", name: "d", why: "d", steps: digita("Data da entrega", "15/12/2026", { show: (p) => p.getByLabel("Data da entrega"), has: "15/12/2026" }) },
      { id: "so-leitura", name: "e", why: "e", steps: digita("Data do vale", "15/12/2026", { show: (p) => p.getByLabel("Data do vale"), has: "15/12/2026" }) },
    ],
  }));
  server.close();
  assert.equal(campos.length, 2, campos.join("\n"));
  assert.match(campos.find((p) => p.startsWith("teclado-preso")) ?? "", /"Data da entrega": o texto não entrou no campo/);
  assert.match(campos.find((p) => p.startsWith("so-leitura")) ?? "", /"Data do vale": o campo não aceita digitação/);
  console.log("[portoes] digitar em campo com calendário ou lista: o texto entra ou é apontado");

  // um critério muda o servidor enquanto o outro grava: a falha precisa dizer quem foi
  process.env.FV_WORKERS = "2";
  const [falha] = await record(video({
    ...base,
    criteria: [
      { id: "le", name: "le", why: "le", steps: [tabelas, calculo, tabelas, calculo, { say: "O sistema mostra o aviso de sucesso.", show: (p) => p.getByText("Sucesso"), has: "Sucesso" }] },
      { id: "grava", name: "grava", why: "grava", steps: [calculo, busca({ say: "Digito 48217 e clico em Buscar.", show: row("48217"), has: "48217" }), { say: "Abro Ações e escolho Calcular cobrança.", do: async (t) => { await t.click(t.page.getByRole("button", { name: "Ações ▾" })); await t.click(t.page.getByRole("menuitem", { name: "Calcular cobrança" })); } }, { say: "Clico em Calcular, e aparece Sucesso.", do: (t) => t.click(t.page.getByRole("dialog").getByRole("button", { name: "Calcular" })), show: (p) => p.getByRole("dialog", { name: "Sucesso" }), has: "Sucesso" }], cleanup: async (page) => void (await page.request.get("http://localhost:4410/api/reset")) },
    ],
  }));
  assert.match(falha ?? "", /^le, passo 5[\s\S]*enquanto le gravava, grava mandou dados ao servidor \(/, falha);
  console.log("[portoes] critério que atrapalha o outro é apontado");

  // o critério que já mudou os dados numa geração anterior e não desfaz: a falha seguinte lembra disso
  const [repetida] = await record(video({ ...base, criteria: [{ id: "grava", name: "grava", why: "grava", steps: [calculo, { say: "O sistema mostra o aviso de sucesso.", show: (p) => p.getByText("Sucesso"), has: "Sucesso" }] }] }));
  assert.match(repetida ?? "", /^grava, passo 2[\s\S]*grava já rodou antes e mandou dados ao servidor \(POST \/api\/calcular\)/, repetida);
  console.log("[portoes] critério que só funciona uma vez é apontado na segunda geração");
}

main().catch((e) => {
  console.error(`[portoes] FALHOU: ${e.message}`);
  process.exit(1);
});
