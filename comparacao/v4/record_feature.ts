import { SceneRecorder, waitForHttp } from "../scripts/playwright_helpers";
import type { Page } from "playwright";
const APP = "http://localhost:4410";
type R = SceneRecorder;
const menu = async (page: Page, rec: R, g: string, i: string) => {
  await rec.humanClick(page.getByRole("button", { name: g }), `menu ${g}`);
  await rec.beat();
  await rec.humanClick(page.getByRole("link", { name: i }), i);
};
const calc = async (page: Page, rec: R, v: string, t: string, valor: string) => {
  await rec.goto(APP); await menu(page, rec, "Operação", "Cálculo de cobrança"); await rec.beat();
  await rec.humanType(page.getByLabel("Consulta"), v, "Consulta"); await rec.beat();
  await rec.humanClick(page.getByRole("button", { name: "Buscar" }), "botão Buscar"); await rec.beat();
  await rec.humanClick(page.locator("#acoes"), "menu Ações"); await rec.beat();
  await rec.humanClick(page.getByRole("menuitem", { name: "Calcular cobrança" }), "Calcular cobrança"); await rec.beat();
  await rec.humanClick(page.getByRole("dialog").getByRole("button", { name: "Calcular" }), "botão Calcular"); await rec.beat();
  await rec.humanClick(page.getByRole("button", { name: "OK" }), "botão OK");
  const linha = page.getByRole("row", { name: new RegExp(v) });
  await rec.assertVisible(linha, { hasText: t }); await rec.assertText(linha, valor); await rec.beat();
  await rec.markEvent(linha, "success_shown", `${t}, ${valor}`);
};
const abrir = async (page: Page, rec: R, id: string) => {
  await rec.goto(APP); await menu(page, rec, "Cadastros", "Tabelas de preços"); await rec.beat();
  await rec.humanType(page.getByLabel("Código"), id, "Código"); await rec.beat();
  await rec.humanClick(page.getByRole("button", { name: "Filtrar" }), "botão Filtrar"); await rec.beat();
  await rec.humanClick(page.getByRole("link", { name: `Editar tabela ${id}` }), "Editar");
};
async function main() {
  if (!(await waitForHttp(APP, 90_000))) throw new Error("app fora do ar");
  await fetch(`${APP}/api/reset`);
  const rec = new SceneRecorder();
  try {
    await rec.recordScenes([
      ["ca-01", async ({ page, rec }) => { await abrir(page, rec, "215"); await rec.beat(); const p = page.locator("#operadoras"); await rec.assertVisible(p, { hasText: "Alfa" }); await rec.markEvent(p, "highlight", "2 operadoras"); await rec.markEvent(p.getByRole("cell", { name: "Alfa Saúde", exact: true }), "success_shown", "Alfa e Beta"); }],
      ["ca-01b", async ({ page, rec }) => calc(page, rec, "48217", "Tabela 215", "240,00")],
      ["ca-02", async ({ page, rec }) => calc(page, rec, "48230", "Tabela 214", "380,00")],
      ["ca-03", async ({ page, rec }) => { await abrir(page, rec, "216"); await rec.beat(); await rec.humanSelect(page.getByLabel("Operadora de saúde"), { label: "Vale Sul Saúde" }, "Operadora de saúde"); await rec.beat(); await rec.humanClick(page.getByRole("button", { name: "Vincular", exact: true }), "botão Vincular"); const c = page.getByRole("cell", { name: "Vale Sul Saúde", exact: true }); await rec.assertVisible(c); await rec.beat(); await rec.markEvent(c, "success_shown", "Operadora vinculada"); }],
      ["ca-05", async ({ page, rec }) => { await rec.goto(APP); await menu(page, rec, "Cadastros", "Pacientes"); await rec.beat(); await rec.humanType(page.getByLabel("Nome completo"), "Carlos Teste", "Nome completo"); await rec.beat(); await rec.humanClick(page.getByRole("button", { name: "Salvar paciente" }), "Salvar paciente"); const e = page.getByText("CPF obrigatório"); await rec.assertVisible(e); await rec.beat(); await rec.markEvent(e, "error_shown", "CPF obrigatório"); }],
    ]);
    await rec.recordScene("ca-04", async ({ page }) => { await rec.goto(APP); await menu(page, rec, "Configurações", "Parâmetros"); await rec.beat(); await rec.humanClick(page.getByRole("switch"), "chave"); const e = page.locator("#estado"); await rec.assertVisible(e, { hasText: "Desligado" }); await rec.beat(); await rec.markEvent(e, "success_shown", "Desligado"); });
    await rec.recordScene("ca-04b", async ({ page }) => calc(page, rec, "48217", "Tabela 214", "380,00"));
  } finally { await rec.close(); }
}
main().catch((e) => { console.error(e); process.exit(1); });
