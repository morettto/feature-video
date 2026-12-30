# Referência do roteiro

O roteiro é o arquivo `.feature-video-studio/tmp/roteiro.ts`, com `export default video({ ... })`. Um exemplo completo está no Passo 5 do [SKILL.md](../SKILL.md). Os tipos estão em `.feature-video-studio/src/types.ts`.

- [Campos](#campos)
- [Ações](#ações)
- [Provas](#provas)
- [O que é conferido em cada frase](#o-que-é-conferido-em-cada-frase)
- [Dados e ordem](#dados-e-ordem)
- [Estado que dura pouco](#estado-que-dura-pouco)
- [Login](#login)
- [Situações comuns](#situações-comuns)
- [Mensagens e correções](#mensagens-e-correções)
- [Rede e computador da empresa](#rede-e-computador-da-empresa)

## Campos

### Vídeo

| Campo | Regra |
|---|---|
| `title` | Nome da feature, até 90 letras. É lido na abertura. |
| `app` | Endereço da página inicial, depois do login. Todo critério começa nela. |
| `before`, `after` | Como era e como ficou, uma frase cada, até 170 letras. A voz já diz "Antes:" e "Agora:". |
| `goal` | Para que serve a mudança, até 150 letras. A voz já diz "Objetivo:". |
| `criteria` | Todos os critérios de aceite, na ordem do vídeo. |
| `brand` | Opcional. `{ name, accent }`: nome do produto e cor principal em hex (`"#0F6CBD"`). Pegue do tema do app. |
| `login` | Opcional. Entra com usuário de teste, fora do vídeo. Veja [Login](#login). Serve também para fechar um aviso que abre em toda visita. |
| `sharedData` | Opcional. `true` grava um critério de cada vez, na ordem. |
| `pronounce` | Opcional. Como a voz deve dizer um nome: `{ "Xpto": "Xis Pê Tê Ó" }`. A legenda não muda. |
| `context` | Opcional. Opções do navegador: `{ ignoreHTTPSErrors: true }`, `{ colorScheme: "dark" }`. App em inglês pede `{ locale: "en-US" }`: a voz passa a ler `1,234`, `05/06/2026` e `12/30` como o app escreve. |

### Critério

| Campo | Regra |
|---|---|
| `id` | Letras minúsculas, números e hífen: `ca-01`. |
| `name` | O nome do critério, até 90 letras. É lido em voz alta depois de "Critério 1:", então escreva só o nome. |
| `why` | O que vai ser validado e por qual regra, até 230 letras. |
| `steps` | Os passos. O último mostra o resultado. |
| `continues` | Começa na tela em que o critério anterior terminou, e não na página inicial. |
| `login` | Outro usuário só neste critério, para provar permissão. |
| `prepare`, `cleanup` | Funções que recebem outra página da mesma sessão, fora do vídeo. `cleanup` roda mesmo se o critério falhar. |
| `alone` | O critério muda algo que os outros usam, como um parâmetro. Ele grava sozinho, depois dos outros. |

### Passo

| Campo | Regra |
|---|---|
| `say` | Uma frase completa, até 150 letras. Números, valores e datas vão em algarismos, como na tela: `R$ 1.250,90`, `R$ 1,2 mi`, `30 de dez. de 2026`, `$1,250.90`, `3:45 PM`. |
| `do` | De uma a três ações de `t`. Sem ação, o passo mostra o que já está na tela. |
| `show` | A prova: o elemento que a frase descreve. Precisa casar com um só elemento visível. |
| `has` | O texto que a prova contém, ou uma lista. Obrigatório com `show`, a não ser que haja `count`. Aceita expressão regular. |
| `count` | Quantos elementos `show` encontra: "a lista tem 4 pedidos". |
| `gone` | Texto que não pode estar em nenhum lugar da página, nem na parte que só aparece rolando: porque sumiu ou porque não devia aparecer. Maiúsculas e acentos não importam. A frase pode dizer esse texto. |
| `brief` | `true` quando a prova é um estado que passa logo. Veja [Estado que dura pouco](#estado-que-dura-pouco). |
| `label` | Nome curto da prova no print. O padrão é o primeiro `has`. |
| `offscreen` | Termos da frase que a tela só mostra como imagem ou gráfico. Cada um aparece no relatório final, então use só nesse caso. |

## Ações

Dentro de `do`, use só os métodos de `t`. `t.page` serve para achar elementos. Um `page.goto()` ou um `locator.click()` direto é recusado, porque não apareceria no vídeo.

| Ação | Para quê |
|---|---|
| `t.menu("Grupo", "Item")` | Abrir uma tela pelo menu, com os nomes que estão nele. Aceita um nível ou vários. Um grupo que já está aberto não é clicado de novo. |
| `t.click(alvo)` | Clicar. |
| `t.type(campo, "texto")` | Clicar no campo, limpar e digitar. Data: veja "Campo de data" em [Situações comuns](#situações-comuns). |
| `t.select(campo, "Opção")` | Escolher em um `<select>`. A lista aparece aberta no vídeo. |
| `t.press("Enter")` | Tecla ou atalho. O vídeo mostra o nome que está no teclado, e a frase diz o mesmo nome: `"Escape"` é Esc, `"Control+S"` é Ctrl+S. |
| `t.hover(alvo)` | Passar o mouse, para menu ou dica que abre assim. |
| `t.scroll(alvo)` | Rolar até o elemento. Cliques e provas já rolam sozinhos. |
| `t.upload(campo, "arquivo")` | Anexar um arquivo. |
| `t.accept("texto")`, `t.dismiss()` | OK ou Cancelar na janela do navegador (`alert`, `confirm`, `prompt`). |
| `t.reload()` | F5, para provar que o dado ficou gravado. |
| `t.wait(alvo, { timeoutMs })` | Esperar um processo de mais de 20 segundos, depois do clique que o começa. O padrão é 120000. |
| `t.visit("/caminho")` | Abrir um endereço direto. Só para tela que não tem caminho por clique, como um link de e-mail. A frase precisa dizer "link" ou "endereço". |

Se o alvo não tem nome na tela, como um ícone sem dica, passe o nome no último argumento: `t.click(alvo, "Editar")`.

Não é preciso esperar carregamento nem pausar: a gravação só segue quando a tela para de mudar. O vídeo encurta as esperas. Quando ele corta 2 segundos ou mais, a tela mostra quanto a espera durou de verdade.

## Provas

- Aponte o menor elemento que mostra tudo o que a frase diz: a linha da tabela, a mensagem, o painel. A página inteira não prova nada.
- Prefira `getByRole`, `getByLabel` e `getByText`, com os nomes que `run look` mostrou.
- O `name` casa com um pedaço do texto: "Ações" também encontra "Configurações". Com nome curto, use `exact: true`.
- Um campo traz junto o rótulo dele: `page.getByLabel("Código")` destaca os dois, e `has` pode conferir o nome e o valor.
- Coloque em `has` os valores do critério: `["Tabela 215", "R$ 240,00"]`, e não só o nome da coluna.
- Para provar que algo sumiu, use `gone` com um texto que só existe nele: "Registro 42" também está no botão "Excluir registro 42". Para provar que algo não acontece, use `gone` com o texto que apareceria e `show` com o que a tela mostra no lugar.
- Para provar que um erro bloqueia, mostre a mensagem e também o estado que não mudou, se ele estiver na tela.

## O que é conferido em cada frase

Tudo o que a frase diz precisa estar escrito na tela durante aquele passo:

- números, valores com o sinal de negativo, datas e códigos;
- nomes com inicial maiúscula no meio da frase (menus, botões, pessoas) e e-mails;
- textos entre aspas;
- quantidades ("3 pedidos"), pela contagem de `count`, pelo número de textos em `has` ou pelo número escrito na tela.

A frase também precisa dizer o nome de cada alvo clicado ou preenchido. Uma palavra dele basta: "abro a tabela 215" serve para o botão "Editar tabela 215", e "busco" serve para "Buscar".

O verbo não é conferido. "O sistema envia o e-mail" passa se a tela só disser "e-mail", então releia cada frase com essa pergunta: a tela mostra isso mesmo?

## Dados e ordem

Os critérios gravam ao mesmo tempo, cada um em um navegador, e aparecem no vídeo na ordem do roteiro. Escolha conforme o caso:

| Caso | Use |
|---|---|
| Um critério precisa de um registro que ainda não existe | `prepare` cria o registro: `prepare: (page) => page.request.post("http://localhost:3000/api/pedidos", { data: { ... } })` |
| Um critério muda um parâmetro ou uma permissão geral | `alone: true`, com `cleanup` para voltar ao valor de antes |
| Um critério é a sequência direta do anterior | `continues: true` |
| Quase todos mexem no mesmo registro | `sharedData: true` no vídeo |

Cada geração repete as ações. Se um critério só funciona uma vez, como "vincular a operadora", desfaça em `prepare` ou `cleanup`.

O que um critério grava no servidor continua lá para os outros. Não escreva uma frase que dependa disso: depois de uma correção, só o critério alterado é gravado de novo. Deixe os dados prontos no `prepare` dele, ou use `continues`.

Se o app local estava parado, o comando o inicia e o encerra no fim. Um app que guarda os dados na memória volta ao começo a cada geração, então não conte com um registro criado antes.

## Estado que dura pouco

"Enviando...", "Processando..." e o botão desabilitado durante o envio somem antes de alguém ler. Coloque a ação, a prova e `brief: true` no mesmo passo:

```ts
{
  say: "Clico em Enviar pedido, e o botão muda para Enviando enquanto o servidor responde.",
  do: (t) => t.click(t.page.getByRole("button", { name: "Enviar pedido" })),
  show: (page) => page.getByRole("button", { name: "Enviando" }),
  has: "Enviando",
  brief: true,
},
```

Nesse passo a rede do navegador fica mais lenta, como na simulação de rede das ferramentas do desenvolvedor, e o vídeo para no instante em que a prova está na tela. A ação que provoca o estado precisa ser a última do passo. O resultado vem no passo seguinte.

Se mesmo assim o estado passar rápido demais, atrase a resposta do servidor:

```ts
prepare: (page) => page.context().route("**/api/pedidos", async (rota) => {
  await new Promise((pronto) => setTimeout(pronto, 1500));
  await rota.continue();
}),
```

## Login

Com usuário e senha de teste, a senha vem de variável de ambiente:

```ts
import { video, type Screen } from "../scripts/video";

const entrar = (usuario: string) => async (page: Screen["page"]) => {
  await page.goto("http://localhost:3000/login");
  await page.getByLabel("Usuário").fill(usuario);
  await page.getByLabel("Senha").fill(process.env.APP_SENHA ?? "");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL("**/inicio");
};
```

Use `login: entrar("gestor")` no vídeo e, para provar outro perfil, `login: entrar("consulta")` no critério. O login fica fora do vídeo.

Com SSO, segundo fator ou certificado, rode `run login <endereço>`. A pessoa entra em uma janela e a fecha. A sessão fica em `tmp/sessao.json`, só naquele computador, e o roteiro não precisa de `login`. Se a gravação cair na tela de login, a sessão venceu: rode de novo.

## Situações comuns

| Situação | Como fazer |
|---|---|
| Janela de confirmação do navegador | O passo que clica termina com a janela aberta. O passo seguinte usa `t.accept()` ou `t.dismiss()` e diz "OK" ou "Cancelar". O navegador não deixa filmar essa janela, então o vídeo a desenha com o texto que o app enviou e avisa embaixo que é uma reprodução. |
| Aviso de cookies, de novidades ou tour que abre em toda visita | Feche na função `login` do vídeo, mesmo que o app não peça senha: `login: async (page) => { await page.goto("http://localhost:3000"); await page.getByRole("button", { name: "Aceitar" }).click(); }`. Ela roda uma vez, fora do vídeo, e vale para todos os critérios. |
| Dois usuários no mesmo critério | Troque de usuário dentro dos passos: saia pelo menu do app e entre com o outro. Se o app não tem "Sair", use `t.visit` com o endereço de entrada. Digite a senha com `t.type(campo, process.env.APP_SENHA ?? "")`: o vídeo só mostra os pontos do campo. |
| O clique abre outra aba | Nada especial: o vídeo acompanha a aba nova e volta quando ela fecha. |
| Conteúdo dentro de um `iframe` | `t.page.frameLocator("iframe").getByRole(...)`, também em `show`. |
| Lista que não é um `<select>` | `t.click` para abrir e `t.click` na opção. |
| Caixa de seleção desenhada, sem tamanho na tela | Clique no texto dela: `t.page.getByText("Aceito os termos")`. |
| Várias linhas com o mesmo botão | Comece pela linha: `t.page.getByRole("row", { name: "215" }).getByRole("button", { name: "Editar" })`. |
| Campo com máscara | Digite só os números e confira em `has` o valor formatado. |
| Campo de data | No campo nativo (`<input type="date">`), `t.type(campo, "2026-05-20")`. Nos outros, digite como a tela mostra: `"20/05/2026"`. Se o clique abre um calendário, ele é fechado e o texto entra. Para escolher no calendário, `t.click` no campo e `t.click` no dia. |
| Aviso que some em poucos segundos | Coloque a ação e a prova no mesmo passo. |
| Download | O clique basta: o vídeo mostra o nome do arquivo baixado. Prove o conteúdo em outra tela, se ele importar. |
| PDF aberto no navegador | O vídeo mostra o documento, mas a skill não lê o texto dele. Aponte `show: (p) => p.locator("body")`, ou para o `iframe` quando o PDF abre dentro da página. Valor do PDF que a frase citar vai em `offscreen`: confira cada um no documento antes. |
| Impressão (`window.print`) | A janela de impressão é do sistema operacional e não aparece no vídeo. Prove o que o app mostra: a prévia, o PDF ou o aviso na tela. |
| Erro de validação | Preencha o resto, deixe o campo errado e mostre a mensagem. |

## Mensagens e correções

| Mensagem | O que fazer |
|---|---|
| `a frase diz X, e isso não está escrito na tela nesse momento` | Vá até a tela que mostra X, ou tire X da frase. |
| `a frase não diz o nome do que é usado na tela: "X"` | Diga X na frase. |
| `N ações numa frase só` | Divida em mais passos. |
| `frase repetida no mesmo critério` | Diga de outro jeito: "Volto ao menu Cadastros e abro...". |
| `o seletor casa com N elementos visíveis` | A mensagem lista os nomes que casaram. Use o nome completo com `exact: true`, ou comece pela linha, pela janela ou pelo painel. |
| `o menu não mostra "X"` | A lista `na tela agora` mostra os nomes do menu. Corrija o nome ou inclua o grupo que falta. |
| `há mais de um "X" à vista no menu` | Use `t.click` com um seletor que case com um só. |
| `não apareceu na tela em 20s` | A lista `na tela agora` mostra os nomes que existem. Corrija o nome ou inclua o passo que falta para chegar à tela. |
| `a prova não contém "X". Ela mostra: "..."` | Se o valor está em outro lugar, corrija `show`. Se o app mostra outro valor, é bug: relate. |
| `a prova (show) não apareceu na tela` | Confira se a ação do passo leva mesmo a essa tela. |
| `ela apareceu por N s logo depois da ação e sumiu` | Se é um estado que passa mesmo, use `brief: true`. Se o app desfez a mudança, é bug: relate. |
| `a prova passageira (brief) não apareceu` | Confira o texto do estado no código da tela. A ação que o provoca precisa estar no mesmo passo. |
| `depois do estado passageiro o passo faz outra ação` | Leve essa ação para o próximo passo. |
| `está na página, mas não dá para ler` | Aponte `show` para um elemento menor, ou feche o que está por cima. |
| `ainda está na página, fora da parte que aparece no vídeo` | O texto existe mais abaixo ou mais acima. Se é outra coisa com o mesmo nome, use em `gone` um texto mais completo. |
| `está desabilitado` | Falta preencher algo antes. |
| `o campo não aceita digitação`, `o texto não entrou no campo` | O campo só aceita escolha. Use `t.click` nele e `t.click` na opção ou no dia que abrir. |
| `está coberto por X` | Feche a janela ou o aviso que está por cima. Se ele abre em toda visita, feche na função `login`. |
| `chegue na tela clicando no menu` | Troque `page.goto` por `t.menu` ou `t.click`. |
| `há uma janela do navegador aberta` | Responda com `t.accept()` ou `t.dismiss()`. |
| `a tela é a de login` | Confira a função `login`, ou rode `run login`. |
| `Ns de silêncio depois da frase` | O passo demora mais que a fala. Fale um pouco mais nele ou divida as ações. |
| `texto não coube no quadro`, `não cabem juntos` | A mensagem diz qual cartão e qual texto. Encurte esse texto. Com muitos critérios de nome comprido, divida em dois vídeos. |
| `é um valor em inglês e outro em português` | "1,234" pode ser mil duzentos e trinta e quatro ou um vírgula 234. Diga como o app escreve, em `context`: `{ locale: "en-US" }` ou `{ locale: "pt-BR" }`. |
| `N letras, cabem M` | Encurte a frase ou divida em dois passos. |
| `X já rodou antes e mandou dados ao servidor` | Os dados podem ter ficado mudados desde a geração anterior. Desfaça a mudança em `prepare` ou `cleanup` de X. |
| `enquanto X gravava, Y mandou dados ao servidor` | Se isso muda o que X mostra, marque `alone: true` em Y. Se não muda, ignore essa linha. |
| `ERRO INTERNO da skill` | O roteiro não é a causa, e o comando já tentou duas vezes. Mostre as linhas ao usuário. |
| `a voz não conseguiu falar direito estas frases` | Reescreva a frase com outras palavras, ou ensine o nome em `pronounce`. App em inglês pede `context: { locale: "en-US" }`, para o rótulo da tela não ser conferido como português. |

Cada falha de gravação guarda um print em `tmp/raw/<critério>.erro.png`. Olhe esse print antes de mudar o roteiro.

## Rede e computador da empresa

| Situação | O que definir |
|---|---|
| Internet só por proxy | `HTTPS_PROXY=http://proxy:8080` |
| Certificado próprio da empresa | `NODE_EXTRA_CA_CERTS=C:\certs\empresa.pem` |
| O app de homologação abre com `ERR_CERT_AUTHORITY_INVALID` | No roteiro, `context: { ignoreHTTPSErrors: true }`. O `run look` lê a mesma opção: antes de ter os critérios, escreva o roteiro só com ela e `criteria: []`. Em `https://localhost` não precisa. |
| Download do navegador bloqueado | Nada: a skill usa o Edge ou o Chrome instalado. Para escolher, `FV_BROWSER_CHANNEL=msedge`. |
| Pacotes por um espelho interno | O registro do npm no `.npmrc`, `PIP_INDEX_URL` e `PLAYWRIGHT_DOWNLOAD_HOST` |
| Modelos de voz por um espelho interno | `HF_ENDPOINT` |
| Voz pronta bloqueada (`speech.platform.bing.com`) | Use uma voz gravada. Ela roda no computador, sem internet. |
| Computador ocupado com outras tarefas | `FV_WORKERS=1`. A skill já roda em prioridade baixa e limita os processos. |
| App lento | `FV_TIMEOUT_MS=60000`: quanto esperar por um elemento, em milissegundos. O padrão é 20000. |
