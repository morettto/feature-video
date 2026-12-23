import { video, type Screen } from "../scripts/video";

const consulta = (page: Screen["page"], id: string) => page.getByRole("row", { name: id });

export default video({
  title: "Tabela de preços por operadora de saúde",
  app: "http://localhost:4410",
  before: "toda consulta era cobrada pela tabela particular da clínica, mesmo quando a operadora de saúde tinha valores próprios",
  after: "a tabela vinculada à operadora do paciente vence a particular quando as duas cobrem o mesmo exame",
  goal: "cobrar o valor certo de cada operadora de saúde, sem ajuste manual.",
  criteria: [
    {
      id: "ca-01",
      name: "A tabela da operadora vence a tabela particular",
      why: "Quando a operadora do paciente tem uma tabela vinculada que cobre o exame da consulta, o cálculo deve usar essa tabela, e não a particular da clínica.",
      steps: [
        { say: "No menu Cadastros, eu abro Tabelas de preços.", do: (t) => t.menu("Cadastros", "Tabelas de preços") },
        {
          say: "Digito 215 no campo Código e clico em Filtrar.",
          do: async (t) => {
            await t.type(t.page.getByLabel("Código"), "215");
            await t.click(t.page.getByRole("button", { name: "Filtrar" }));
          },
          show: (page) => page.getByRole("row", { name: "215" }),
          has: "215",
        },
        {
          say: "Abro a tabela 215, e o painel de operadoras vinculadas lista a Alfa Saúde e a Beta Vida.",
          do: (t) => t.click(t.page.getByRole("link", { name: "Editar tabela 215" })),
          show: (page) => page.locator("#operadoras"),
          has: ["Alfa Saúde", "Beta Vida"],
        },
        { say: "Agora, no menu Operação, eu abro Cálculo de cobrança.", do: (t) => t.menu("Operação", "Cálculo de cobrança") },
        {
          say: "Digito a consulta 48217, que é da Alfa Saúde, e clico em Buscar.",
          do: async (t) => {
            await t.type(t.page.getByLabel("Consulta"), "48217");
            await t.click(t.page.getByRole("button", { name: "Buscar" }));
          },
          show: (page) => consulta(page, "48217"),
          has: ["48217", "Alfa Saúde"],
        },
        {
          say: "Abro o menu Ações e escolho Calcular cobrança.",
          do: async (t) => {
            await t.click(t.page.getByRole("button", { name: "Ações ▾" }));
            await t.click(t.page.getByRole("menuitem", { name: "Calcular cobrança" }));
          },
        },
        {
          say: "Confirmo em Calcular, e o sistema avisa que a cobrança foi calculada.",
          do: (t) => t.click(t.page.getByRole("dialog").getByRole("button", { name: "Calcular" })),
          show: (page) => page.getByRole("dialog"),
          has: "Sucesso",
        },
        {
          say: "Clico em OK, e a consulta passa a mostrar a Tabela 215, com o valor de R$ 240,00.",
          do: (t) => t.click(t.page.getByRole("button", { name: "OK" })),
          show: (page) => consulta(page, "48217"),
          has: ["Tabela 215", "R$ 240,00"],
        },
      ],
    },
    {
      id: "ca-02",
      name: "Consulta sem operadora continua na tabela particular",
      why: "Se a consulta não tem operadora de saúde, nada muda: o cálculo segue usando a tabela particular da clínica.",
      steps: [
        { say: "No menu Operação, eu abro Cálculo de cobrança.", do: (t) => t.menu("Operação", "Cálculo de cobrança") },
        {
          say: "Digito a consulta 48230, que está sem operadora, e clico em Buscar.",
          do: async (t) => {
            await t.type(t.page.getByLabel("Consulta"), "48230");
            await t.click(t.page.getByRole("button", { name: "Buscar" }));
          },
          show: (page) => consulta(page, "48230"),
          has: "48230",
        },
        {
          say: "Abro o menu Ações, escolho Calcular cobrança e confirmo em Calcular.",
          do: async (t) => {
            await t.click(t.page.getByRole("button", { name: "Ações ▾" }));
            await t.click(t.page.getByRole("menuitem", { name: "Calcular cobrança" }));
            await t.click(t.page.getByRole("dialog").getByRole("button", { name: "Calcular" }));
          },
        },
        {
          say: "Clico em OK, e a consulta usa a Tabela 214, a particular, com o valor de R$ 380,00.",
          do: (t) => t.click(t.page.getByRole("button", { name: "OK" })),
          show: (page) => consulta(page, "48230"),
          has: ["Tabela 214", "R$ 380,00"],
        },
      ],
    },
    {
      id: "ca-03",
      name: "Vincular uma operadora pela tela da tabela",
      why: "O próprio usuário precisa conseguir vincular uma operadora de saúde, sem pedir alteração ao suporte.",
      prepare: (page) => page.request.post("http://localhost:4410/api/tabelas/216/operadoras", { data: { remover: 21 } }),
      steps: [
        { say: "No menu Cadastros, eu abro Tabelas de preços.", do: (t) => t.menu("Cadastros", "Tabelas de preços") },
        {
          say: "Filtro pelo código 216 e abro essa tabela para editar.",
          do: async (t) => {
            await t.type(t.page.getByLabel("Código"), "216");
            await t.click(t.page.getByRole("button", { name: "Filtrar" }));
            await t.click(t.page.getByRole("link", { name: "Editar tabela 216" }));
          },
        },
        {
          say: "No painel de operadoras vinculadas, o sistema mostra que ainda não há nenhuma operadora.",
          show: (page) => page.locator("#operadoras"),
          has: "Não há operadoras vinculadas",
        },
        {
          say: "Em Operadora de saúde, escolho Vale Sul Saúde e clico em Vincular.",
          do: async (t) => {
            await t.select(t.page.getByLabel("Operadora de saúde"), "Vale Sul Saúde");
            await t.click(t.page.getByRole("button", { name: "Vincular", exact: true }));
          },
        },
        {
          say: "A Vale Sul Saúde aparece na lista de operadoras vinculadas a esta tabela.",
          show: (page) => page.locator("#operadoras").getByRole("row", { name: "Vale Sul Saúde" }),
          has: "Vale Sul Saúde",
        },
      ],
    },
    {
      id: "ca-04",
      name: "Com a chave desligada, tudo volta a ser como antes",
      why: "O parâmetro Usar tabela por operadora de saúde permite voltar ao comportamento anterior sem uma nova publicação do sistema.",
      alone: true,
      cleanup: (page) => page.request.post("http://localhost:4410/api/parametros", { data: { tabelaPorOperadora: true } }),
      steps: [
        { say: "No menu Configurações, eu abro Parâmetros.", do: (t) => t.menu("Configurações", "Parâmetros") },
        {
          say: "Clico na chave Usar tabela por operadora de saúde, e ela fica como Desligado.",
          do: (t) => t.click(t.page.getByRole("switch", { name: "Usar tabela por operadora de saúde" })),
          show: (page) => page.locator(".switch"),
          has: "Desligado",
        },
        { say: "Volto ao menu Operação e abro Cálculo de cobrança.", do: (t) => t.menu("Operação", "Cálculo de cobrança") },
        {
          say: "Busco a mesma consulta 48217, da Alfa Saúde.",
          do: async (t) => {
            await t.type(t.page.getByLabel("Consulta"), "48217");
            await t.click(t.page.getByRole("button", { name: "Buscar" }));
          },
          show: (page) => consulta(page, "48217"),
          has: "Alfa Saúde",
        },
        {
          say: "No menu Ações, escolho Calcular cobrança e confirmo em Calcular.",
          do: async (t) => {
            await t.click(t.page.getByRole("button", { name: "Ações ▾" }));
            await t.click(t.page.getByRole("menuitem", { name: "Calcular cobrança" }));
            await t.click(t.page.getByRole("dialog").getByRole("button", { name: "Calcular" }));
          },
        },
        {
          say: "Clico em OK, e agora a consulta usa a Tabela 214, a particular, com R$ 380,00.",
          do: (t) => t.click(t.page.getByRole("button", { name: "OK" })),
          show: (page) => consulta(page, "48217"),
          has: ["Tabela 214", "R$ 380,00"],
        },
      ],
    },
    {
      id: "ca-05",
      name: "O CPF é obrigatório no cadastro de paciente",
      why: "O CPF identifica quem vai ser cobrado, por isso o cadastro não pode ser salvo sem ele.",
      steps: [
        { say: "No menu Cadastros, eu abro Pacientes.", do: (t) => t.menu("Cadastros", "Pacientes") },
        {
          say: "Preencho o nome completo, deixo o CPF vazio e clico em Salvar paciente.",
          do: async (t) => {
            await t.type(t.page.getByLabel("Nome completo"), "Carlos Souza");
            await t.click(t.page.getByRole("button", { name: "Salvar paciente" }));
          },
        },
        { say: "O sistema bloqueia o cadastro e avisa que o CPF é obrigatório.", show: (page) => page.getByText("CPF obrigatório"), has: "CPF obrigatório" },
      ],
    },
  ],
});
