import path from "node:path";
import { STUDIO, video, type Screen } from "../scripts/video";

const abrir = (nome: string) => (t: Screen) => t.click(t.page.getByRole("link", { name: nome, exact: true }));
const entrar = (usuario: string) => async (page: Screen["page"]) => {
  await page.goto("http://localhost:4420/entrar");
  await page.getByLabel("Usuário").fill(usuario);
  await page.getByLabel("Senha").fill(process.env.APP_SENHA ?? "segredo-de-teste");
  await page.getByRole("button", { name: "Entrar no sistema" }).click();
  await page.waitForURL("**/perfil");
};

export default video({
  title: "Casos difíceis de tela",
  app: "http://localhost:4420",
  before: "cada tela fora do comum virava um vídeo com defeito",
  after: "a gravação entende janela nativa, aba nova, quadro interno, arquivo e processo demorado",
  goal: "provar que nenhum desses casos estraga o vídeo",
  brand: { name: "Laboratório", accent: "#B4232A" },
  sharedData: false,
  criteria: [
    {
      id: "janelas",
      name: "Janelas do próprio navegador",
      why: "A captura de tela não enxerga confirmação, pergunta e alerta do navegador, então o vídeo precisa mostrar cada um com o texto verdadeiro.",
      steps: [
        { say: "No menu, eu abro Janelas.", do: abrir("Janelas") },
        { say: "Clico em Excluir registro 42, e o navegador pede a confirmação.", do: (t) => t.click(t.page.getByRole("button", { name: "Excluir registro 42" })) },
        { say: "Confirmo em OK, e o registro 42 some da lista.", do: (t) => t.accept(), show: (p) => p.getByRole("status"), has: "1 registro excluído", gone: "Lia" },
        { say: "Agora clico em Dar apelido, e o navegador pergunta o nome novo do registro 43.", do: (t) => t.click(t.page.getByRole("button", { name: "Dar apelido" })) },
        { say: "Respondo Trovão, confirmo em OK, e a tabela passa a mostrar esse apelido.", do: (t) => t.accept("Trovão"), show: (p) => p.getByRole("row", { name: "Registro 43" }), has: "Trovão" },
      ],
    },
    {
      id: "aba",
      name: "Comprovante que abre em outra aba",
      why: "Quando o sistema abre uma aba nova, o vídeo tem de acompanhar a pessoa até lá e voltar com ela.",
      steps: [
        { say: "No menu, eu abro Comprovantes.", do: abrir("Comprovantes") },
        { say: "Clico em Abrir comprovante, e o sistema mostra o comprovante 7788 em outra aba.", do: (t) => t.click(t.page.getByRole("link", { name: "Abrir comprovante" })), show: (p) => p.getByRole("heading"), has: "7788" },
        { say: "Clico em Fechar comprovante, e volto para a lista de comprovantes.", do: (t) => t.click(t.page.getByRole("button", { name: "Fechar comprovante" })), show: (p) => p.getByRole("heading"), has: "Comprovantes" },
      ],
    },
    {
      id: "arquivos",
      name: "Baixar e anexar arquivos",
      why: "O download não aparece dentro da página, e o envio passa pela janela de arquivos do sistema operacional.",
      steps: [
        { say: "No menu, eu abro Relatórios.", do: abrir("Relatórios") },
        { say: "Clico em Baixar planilha, e o navegador baixa o fechamento do mês.", do: (t) => t.click(t.page.getByRole("link", { name: "Baixar planilha" })) },
        { say: "Depois, no menu, eu abro Anexos.", do: abrir("Anexos") },
        { say: "Em Anexar nota fiscal, escolho um arquivo, e ele aparece na lista.", do: (t) => t.upload(t.page.getByLabel("Anexar nota fiscal"), path.join(STUDIO, "tsconfig.json")), show: (p) => p.getByRole("listitem"), has: "tsconfig.json" },
      ],
    },
    {
      id: "quadro",
      name: "Conteúdo dentro de um quadro de outro sistema",
      why: "Mapas e painéis costumam vir em um quadro interno, que rola separado do resto da página.",
      steps: [
        { say: "No menu, eu abro o Mapa da frota.", do: abrir("Mapa da frota") },
        { say: "Clico em Localizar caminhão 12, e o mapa informa que ele está em Aurora, a 40 km do destino.", do: (t) => t.click(t.page.frameLocator("iframe").getByRole("button", { name: "Localizar caminhão 12" })), show: (p) => p.frameLocator("iframe").locator("#r"), has: ["Aurora", "40 km"] },
        { say: "Depois, no menu, eu abro a Tabela larga.", do: abrir("Tabela larga") },
        { say: "Rolando a tabela para o lado, a coluna Valor final mostra R$ 77,40.", show: (p) => p.getByRole("cell", { name: "R$ 77,40" }), has: "77,40" },
      ],
    },
    {
      id: "campos",
      name: "Campos com máscara, data e aviso que some",
      why: "O que a pessoa digita muda de formato no campo, e o aviso de sucesso fica poucos segundos na tela.",
      steps: [
        { say: "No menu, eu abro Notas.", do: abrir("Notas") },
        { say: "Na Nota do dia, escrevo o recado e clico em Salvar nota: aparece o aviso Nota salva.", do: async (t) => { await t.type(t.page.getByLabel("Nota do dia"), "Carga frágil, entregar pela doca 3"); await t.click(t.page.getByRole("button", { name: "Salvar nota" })); }, show: (p) => p.getByText("Nota salva"), has: "Nota salva" },
        { say: "Aperto F5 para recarregar, e o recado continua gravado.", do: (t) => t.reload(), show: (p) => p.getByLabel("Nota do dia"), has: "doca 3" },
        { say: "Em Valor do frete, digito os números, e o campo monta R$ 1.250,90 sozinho.", do: (t) => t.type(t.page.getByLabel("Valor do frete"), "125090"), show: (p) => p.getByLabel("Valor do frete"), has: "1.250,90" },
        { say: "Na Data da coleta, escolho 20/05/2026, e a coleta fica marcada para esse dia.", do: (t) => t.type(t.page.getByLabel("Data da coleta"), "2026-05-20"), show: (p) => p.getByRole("status"), has: "20/05/2026" },
        { say: "Saio pelo menu, em Pedidos, mesmo com o frete preenchido, e a lista abre.", do: abrir("Pedidos"), show: (p) => p.getByRole("heading"), has: "Pedidos" },
      ],
    },
    {
      id: "lote",
      name: "Processo demorado",
      why: "Uma espera de vários segundos não pode virar vídeo parado, e também não pode parecer que o sistema respondeu na hora.",
      steps: [
        { say: "No menu, eu abro Lote noturno.", do: abrir("Lote noturno") },
        { say: "Clico em Processar lote, e o sistema informa que calculou 1.284 viagens.", do: (t) => t.click(t.page.getByRole("button", { name: "Processar lote" })), show: (p) => p.getByRole("status"), has: "1.284 viagens calculadas" },
      ],
    },
    {
      id: "gestor",
      name: "O gestor vê a aprovação de pagamentos",
      why: "Cada perfil enxerga só o que pode fazer, e o gestor é quem aprova os pagamentos.",
      login: entrar("gestor"),
      steps: [{ say: "Entro como gestora e, no menu, abro Perfil: o botão Aprovar pagamentos aparece.", do: abrir("Perfil"), show: (p) => p.getByRole("button", { name: "Aprovar pagamentos" }), has: "Aprovar pagamentos" }],
    },
    {
      id: "consulta",
      name: "Quem só consulta não vê a aprovação",
      why: "O mesmo menu, com um usuário de consulta, não pode oferecer a aprovação de pagamentos.",
      login: entrar("consulta"),
      steps: [{ say: "Com um usuário de consulta, abro o mesmo menu, Perfil, e o sistema avisa que ele não tem acesso a pagamentos.", do: abrir("Perfil"), show: (p) => p.getByText("não tem acesso"), has: "não tem acesso a pagamentos", gone: "Aprovar pagamentos" }],
    },
    {
      id: "pedidos",
      name: "Pedido novo entra no fim da lista",
      why: "O pedido criado precisa aparecer na hora, sem recarregar a página.",
      prepare: async (page) => { await page.request.post("http://localhost:4420/api/pedido", { data: "{}" }); },
      steps: [
        { say: "No menu, eu abro Pedidos, e a lista já tem 4 pedidos.", do: abrir("Pedidos"), show: (p) => p.getByRole("listitem"), count: 4 },
        { say: "Clico em Novo pedido, e o Pedido 505 entra no fim da lista.", do: (t) => t.click(t.page.getByRole("button", { name: "Novo pedido" })), show: (p) => p.getByRole("listitem").last(), has: "Pedido 505" },
      ],
    },
    {
      id: "pedidos-2",
      name: "Pedido novo continua lá depois de recarregar",
      why: "O pedido precisa ficar gravado no servidor, e não só na tela.",
      continues: true,
      steps: [{ say: "Recarrego a página, e o Pedido 505 continua na lista.", do: (t) => t.reload(), show: (p) => p.getByText("Pedido 505"), has: "505" }],
    },
    {
      id: "componentes",
      name: "Componentes que escondem o conteúdo",
      why: "Componente fechado, menu que abre com o mouse em cima e caixa de seleção desenhada não podem impedir a gravação.",
      steps: [
        { say: "No menu, eu abro Componentes.", do: abrir("Componentes") },
        { say: "Clico em Turno da noite, e ele mostra o horário, das 22:00 às 06:00.", do: (t) => t.click(t.page.getByRole("button", { name: "Turno da noite" })), show: (p) => p.getByText("Turno escolhido"), has: ["22:00", "06:00"] },
        { say: "Passo o mouse em Mais opções e clico em Exportar turno: o turno sai exportado.", do: async (t) => { await t.hover(t.page.getByRole("button", { name: "Mais opções" })); await t.click(t.page.getByRole("button", { name: "Exportar turno" })); }, show: (p) => p.getByRole("status"), has: "Turno exportado" },
        { say: "No fim da página, marco Aceito o turno extra, e o sistema registra o aceite.", do: (t) => t.click(t.page.getByText("Aceito o turno extra")), show: (p) => p.getByText("Turno extra aceito"), has: "Turno extra aceito" },
      ],
    },
    {
      id: "grupos",
      name: "Menu em grupos com nomes repetidos",
      why: "Sistema grande repete o mesmo item em módulos diferentes, e um grupo que já está aberto não pode ser fechado sem querer.",
      steps: [
        { say: "No menu, eu abro Menu em grupos.", do: abrir("Menu em grupos") },
        { say: "No módulo Frota, abro a Consulta.", do: (t) => t.menu("Frota", "Consulta"), show: (p) => p.getByRole("status"), has: "Frota: Consulta" },
        { say: "No Financeiro também existe uma Consulta, e é ela que abre agora.", do: (t) => t.menu("Financeiro", "Consulta"), show: (p) => p.getByRole("status"), has: "Financeiro: Consulta" },
        { say: "O grupo Frota continua aberto, então vou direto em Manutenção.", do: (t) => t.menu("Frota", "Manutenção"), show: (p) => p.getByRole("status"), has: "Frota: Manutenção" },
        { say: "Em Ferramentas, basta passar o mouse para chegar na Calculadora.", do: (t) => t.menu("Ferramentas", "Calculadora"), show: (p) => p.getByRole("status"), has: "Ferramentas: Calculadora" },
      ],
    },
    {
      id: "envio",
      name: "Estado que dura um instante",
      why: "O botão precisa avisar que está enviando, para ninguém clicar duas vezes, mesmo quando o servidor responde rápido.",
      steps: [
        { say: "No menu, eu abro Envio de lote, que tem 3 notas prontas.", do: abrir("Envio de lote"), show: (p) => p.getByRole("status"), has: "3 notas prontas" },
        { say: "Clico em Enviar lote, e o botão muda para Enviando enquanto o servidor responde.", do: (t) => t.click(t.page.getByRole("button", { name: "Enviar lote" })), show: (p) => p.getByRole("button", { name: "Enviando" }), has: "Enviando", brief: true },
        { say: "Quando o servidor termina, aparecem as 3 notas enviadas.", show: (p) => p.getByRole("status"), has: "3 notas enviadas" },
      ],
    },
    {
      id: "painel",
      name: "Painel com animação que nunca para",
      why: "Gráfico ao vivo e consulta automática não podem prender a gravação para sempre.",
      steps: [
        { say: "No menu, eu abro o Painel ao vivo, que mostra 18 pedidos na fila.", do: abrir("Painel ao vivo"), show: (p) => p.getByText("Pedidos na fila"), has: "18" },
        { say: "Clico em Pausar painel, e o botão passa a mostrar Painel pausado.", do: (t) => t.click(t.page.getByRole("button", { name: "Pausar painel" })), show: (p) => p.getByRole("button", { name: "Painel pausado" }), has: "Painel pausado" },
      ],
    },
  ],
});
