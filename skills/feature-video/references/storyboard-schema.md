# Contrato do `tmp/storyboard.json`

O storyboard é o roteiro único do vídeo. O agente escreve esse arquivo em `.feature-video-studio/tmp/storyboard.json`. A etapa `run tts` lê o arquivo para gerar a voz, `run sync` usa para montar o manifesto, e os ids das cenas viram nomes de arquivo (`tmp/audio/<id>.mp3`, `tmp/raw/<id>.mp4`...). Os tipos TypeScript estão em `.feature-video-studio/src/types.ts` (`Storyboard`, `StoryboardScene`).

## Campos

| Campo | Tipo | Regra |
|---|---|---|
| `featureTitle` | string | Título curto da feature (até ~45 caracteres cabem em 1 linha na abertura). |
| `featureSubtitle` | string | Uma frase dizendo o que a feature entrega. |
| `appUrl` | string | URL onde o app roda (ex.: `http://localhost:3000`). Aparece na barra do navegador quando a gravação não registra outra. |
| `voice` | string | `"pt-BR-AntonioNeural"` (padrão). Só vozes `pt-BR-*`. **A voz escolhida pelo usuário (`fv voice`) sempre vence; não mude este campo.** |
| `voiceRate` | string? | Opcional. Ajuste fino da velocidade no edge-tts (`"+5%"`, `"-4%"`). Padrão `"-5%"`. Deixe ausente na dúvida. |
| `voiceClone` | string? | **Não use.** A voz é escolhida pelo usuário (`fv voice`) e vale para todos os vídeos. |
| `brand` | `{ name?, accent?, accentSecondary? }`? | Opcional. Identidade visual: `name` aparece na abertura; `accent` (hex, ex.: `"#F97316"`) pinta destaques, chips e degradês. Pegue a cor principal do app (CSS/tailwind/tema) quando for óbvia. |
| `before` | string | Obrigatório. Como o sistema era antes, em uma frase (até ~160 caracteres). Aparece na abertura em "Como era antes". |
| `after` | string | Obrigatório. Como ficou, em uma frase (até ~160 caracteres). Aparece em "Como ficou", com o `changesSummary` embaixo. |
| `changesSummary` | string[] | De 2 a 5 alterações **reais** tiradas do `git diff`, em linguagem de produto (as 4 primeiras aparecem na abertura). |
| `acceptanceCriteria` | `{ id, label }[]` | Todos os critérios. `id` curto (`ca-01`); `label` com até ~70 caracteres (cabe no HUD lateral). |
| `scenes` | `StoryboardScene[]` | Ordem do vídeo: `intro` → `demo`... → `outro`. |

### `StoryboardScene`

| Campo | Tipo | Regra |
|---|---|---|
| `id` | string | Único, só `[A-Za-z0-9._-]`. Convenção: `intro`, `ca-01`, `ca-01b`, `outro`. **O mesmo id é usado no `recordScene()`.** |
| `type` | `"intro" \| "demo" \| "outro"` | `demo` = gravação real do app. `intro` e `outro` são cards animados. |
| `title` | string | Título curto exibido no topo da cena demo. |
| `criterionId` | string? | Obrigatório em toda cena `demo`. Precisa existir em `acceptanceCriteria`. Várias cenas podem apontar para o mesmo critério: o checklist marca ✅ após o último evento de prova da última delas. |
| `narration` | string | Fala em pt-BR natural. `intro`: 25 a 90 palavras (antes, depois, objetivo). `demo`: 8 a 80, com até 30 por trecho. `outro`: 5 a 45. Em cenas `demo`, `\|` separa pelo menos dois trechos, cada um terminado em pontuação; cada trecho começa no `rec.beat()` correspondente da gravação e cobre um passo (máximo 2 ações). O `\|` não é falado. |
| `opening` | string? | Obrigatório na primeira cena `demo` de cada critério, e só nela: 12 a 50 palavras, terminando em ponto. Apresenta o critério: o que vai ser validado, o que deve (ou não deve mais) acontecer e por qual regra. |
| `uiStepsDescription` | string? | O que o Playwright vai fazer na cena. Serve de guia para escrever o `tmp/record_feature.ts`. |
| `lookFor` | string? | **Didática (recomendado em toda cena demo).** O que o espectador deve observar, em até ~8 palavras: `"o alerta vermelho abaixo do e-mail"`. Aparece no cartão de capítulo e como selo "Observe" durante a cena. |

**Capítulos automáticos:** a primeira cena `demo` de cada critério abre com um cartão "Critério N de T", com o texto do critério e o `lookFor`. Ele fica na tela enquanto o `opening` é falado; depois o app aparece.

**Validações automáticas:** o `run tts`/`run all` recusa o storyboard antes de gravar (ids únicos, `type`, `criterionId`, `before`/`after`, todo critério com cena `demo` e `opening`, tamanho das falas, `|` e pontuação nos trechos). O `run sync` falha (e lista TODOS os problemas de uma vez) se faltar `rec.beat()` para algum `|`, se algum trecho ficar mais de 2s sem fala, ou se faltar evento de prova (erro/sucesso/campo/loading).

## Exemplo completo e comentado

Feature: checkout com validação de CPF, endereço alternativo e confirmação assíncrona.
O que os comentários explicam:

- `changesSummary`: saiu do `git diff` (validação de CPF, novo campo condicional, loader).
- `ca-02`: um critério de campo condicional mostra o campo **aparecendo e sumindo**.
- `opening`: só na primeira cena de cada critério; `ca-03b` continua o mesmo critério e não tem.
- `ca-03a` e `ca-03b`: um fluxo longo foi dividido em duas cenas do mesmo critério, cada uma com os `|`/`rec.beat()` próprios.

```json
{
  "featureTitle": "Checkout com validação de CPF",
  "featureSubtitle": "CPF obrigatório, entrega em outro endereço e confirmação do pedido",
  "appUrl": "http://localhost:3000/checkout",
  "voice": "pt-BR-AntonioNeural",
  "brand": { "name": "Minha Loja", "accent": "#2563EB" },
  "before": "O pedido era finalizado mesmo sem CPF, e só dava para entregar no endereço do cadastro.",
  "after": "O CPF é obrigatório e o cliente pode pedir a entrega em outro endereço.",
  "changesSummary": [
    "CPF obrigatório e validado ao finalizar o pedido",
    "Campo condicional de endereço alternativo",
    "Loader durante o pagamento e toast de confirmação"
  ],
  "acceptanceCriteria": [
    { "id": "ca-01", "label": "Sem CPF, o pedido é bloqueado com mensagem de erro" },
    { "id": "ca-02", "label": "Endereço alternativo aparece e some conforme o checkbox" },
    { "id": "ca-03", "label": "Com dados válidos, o pedido é processado e confirmado" }
  ],
  "scenes": [
    {
      "id": "intro",
      "type": "intro",
      "title": "Abertura",
      "narration": "Antes, dava para finalizar o pedido sem CPF, e a entrega só ia para o endereço do cadastro. Agora o CPF é obrigatório e o cliente pode escolher outro endereço. O objetivo é não ter mais pedido parado por falta de nota fiscal."
    },
    {
      "id": "ca-01",
      "type": "demo",
      "title": "CPF obrigatório",
      "criterionId": "ca-01",
      "opening": "No primeiro critério, vamos validar que o pedido não pode mais ser finalizado sem CPF, porque a nota fiscal depende dele.",
      "narration": "Com o campo CPF vazio, eu clico no botão Finalizar pedido, | e o sistema bloqueia o envio, com o alerta em vermelho logo abaixo do campo.",
      "lookFor": "o alerta vermelho no campo CPF",
      "uiStepsDescription": "Abrir /checkout; clicar em Finalizar pedido com CPF vazio; beat; marcar error_shown no alerta."
    },
    {
      "id": "ca-02",
      "type": "demo",
      "title": "Endereço alternativo",
      "criterionId": "ca-02",
      "opening": "Agora vamos validar o endereço alternativo. O campo só deve aparecer para quem pede entrega em outro lugar, para não confundir os demais clientes.",
      "narration": "Aqui embaixo, eu marco a opção Entregar em outro endereço, | e o campo de endereço aparece na hora. | Nele eu digito a rua e o número da entrega. | Se eu desmarcar a opção, o campo some e vale o endereço do cadastro.",
      "lookFor": "o campo de endereço surgindo e sumindo",
      "uiStepsDescription": "Clicar no checkbox; beat; field_appeared no campo; digitar endereço; beat; desmarcar; field_disappeared."
    },
    {
      "id": "ca-03a",
      "type": "demo",
      "title": "Pagamento em processamento",
      "criterionId": "ca-03",
      "opening": "No último critério, vamos validar o caminho completo: com os dados corretos, o pedido deve ser processado e confirmado, sem precisar atualizar a página.",
      "narration": "No campo CPF, eu digito um número válido, | e clico em Finalizar pedido. | O botão mostra que o pagamento está sendo processado.",
      "lookFor": "o loader no botão de pagamento",
      "uiStepsDescription": "Digitar CPF válido; clicar Finalizar; beat; loading_start no spinner."
    },
    {
      "id": "ca-03b",
      "type": "demo",
      "title": "Pedido confirmado",
      "criterionId": "ca-03",
      "narration": "Em poucos segundos, | o pedido é confirmado e o número aparece no aviso de sucesso.",
      "lookFor": "o aviso verde com o número do pedido",
      "uiStepsDescription": "Aguardar o toast; beat; success_shown com o número do pedido."
    },
    {
      "id": "outro",
      "type": "outro",
      "title": "Encerramento",
      "narration": "Pronto: os três critérios de aceite foram comprovados com a aplicação rodando de verdade."
    }
  ]
}
```

## Boas práticas

- **Um passo por trecho, um assunto por cena.** Mostre o caminho desde o menu. Se a narração passar de 80 palavras, divida a cena (`ca-03a`, `ca-03b`).
- **A narração descreve o que se vê.** Escreva no presente e na ordem dos eventos gravados: ação → reação da UI → resultado.
- **Abertura:** como era, como ficou e o objetivo, para quem vai testar entender o porquê. **Encerramento:** uma ou duas frases confirmando.
- **Os rótulos dos critérios** são exibidos no HUD e no encerramento: frases curtas, sem jargão técnico.
- **Depois de editar o storyboard**, rode `node .feature-video-studio/scripts/fv.mjs run tts` (só as cenas alteradas são regeradas) e depois `run sync`. Só regrave (`run record`) se as ações na tela mudaram.
