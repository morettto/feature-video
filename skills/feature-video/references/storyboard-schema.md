# Contrato do `tmp/storyboard.json`

O storyboard é o roteiro único do vídeo. O agente escreve esse arquivo em `.feature-video-studio/tmp/storyboard.json`. A etapa `run tts` lê o arquivo para gerar a voz, `run sync` usa para montar o manifesto, e os ids das cenas viram nomes de arquivo (`tmp/audio/<id>.mp3`, `tmp/raw/<id>.webm`...). Os tipos TypeScript estão em `.feature-video-studio/src/types.ts` (`Storyboard`, `StoryboardScene`).

## Campos

| Campo | Tipo | Regra |
|---|---|---|
| `featureTitle` | string | Título curto da feature (até ~45 caracteres cabem em 1 linha na abertura). |
| `featureSubtitle` | string | Uma frase dizendo o que a feature entrega. |
| `appUrl` | string | URL onde o app roda (ex.: `http://localhost:3000`). Aparece na barra do navegador quando a gravação não registra outra. |
| `voice` | string | `"pt-BR-AntonioNeural"` (padrão). Só vozes `pt-BR-*`. **A voz escolhida pelo usuário no seletor (`fv voice`) tem prioridade sobre este campo.** |
| `voiceRate` | string? | Opcional. Ajuste fino da velocidade no edge-tts (`"+5%"`, `"-4%"`). Deixe ausente na dúvida. |
| `voiceClone` | string? | **Normalmente ausente.** A voz é escolhida pelo usuário no seletor (`fv voice`) e vale para todos os vídeos; o campo só força uma voz clonada específica neste vídeo (`"off"` força a voz neural). |
| `brand` | `{ name?, accent?, accentSecondary? }`? | Opcional. Identidade visual: `name` aparece na abertura; `accent` (hex, ex.: `"#F97316"`) pinta destaques, chips e degradês. Pegue a cor principal do app (CSS/tailwind/tema) quando for óbvia. |
| `changesSummary` | string[] | De 2 a 5 alterações **reais** tiradas do `git diff`, em linguagem de produto (aparecem como chips na abertura). |
| `acceptanceCriteria` | `{ id, label }[]` | Todos os critérios. `id` curto (`ca-01`); `label` com até ~70 caracteres (cabe no HUD lateral). |
| `scenes` | `StoryboardScene[]` | Ordem do vídeo: `intro` → `demo`... → `outro`. |

### `StoryboardScene`

| Campo | Tipo | Regra |
|---|---|---|
| `id` | string | Único, só `[A-Za-z0-9._-]`. Convenção: `intro`, `ca-01`, `ca-01b`, `outro`. **O mesmo id é usado no `recordScene()`.** |
| `type` | `"intro" \| "demo" \| "outro"` | `demo` = gravação real do app. `intro` e `outro` são cards animados. |
| `title` | string | Título curto exibido no topo da cena demo. |
| `criterionId` | string? | Obrigatório em toda cena `demo`. Precisa existir em `acceptanceCriteria`. Várias cenas podem apontar para o mesmo critério: o checklist marca ✅ após o último evento de prova da última delas. |
| `narration` | string | Fala em pt-BR natural, com 10 a 22 palavras (veja o guia de estilo). |
| `uiStepsDescription` | string? | O que o Playwright vai fazer na cena. Serve de guia para escrever o `tmp/record_feature.ts`. |
| `lookFor` | string? | **Didática (recomendado em toda cena demo).** O que o espectador deve observar, em até ~8 palavras: `"o alerta vermelho abaixo do e-mail"`. Aparece no cartão de capítulo e como selo "Observe" durante a cena. |

**Capítulos automáticos:** a primeira cena `demo` de cada critério abre com um cartão "Critério N de T" (2,2 s) com o texto do critério e o `lookFor`. O app fica parado no primeiro quadro durante o cartão e começa a rodar logo depois; a narração já começa junto com o cartão, então abra a fala apresentando o critério ("Primeiro, vamos testar..."). Para desligar: `run sync -- --no-chapters`.

**Validações automáticas do `run sync`:** ids únicos, `type` válido, `criterionId` existente, todo critério coberto por pelo menos uma cena `demo` (senão o sync falha), aviso se a primeira cena não for `intro` ou a última não for `outro`.

## Exemplo completo e comentado

Feature: checkout com validação de CPF, endereço alternativo e confirmação assíncrona.
O que os comentários explicam:

- `changesSummary`: saiu do `git diff` (validação de CPF, novo campo condicional, loader).
- `ca-02`: um critério de campo condicional mostra o campo **aparecendo e sumindo**.
- `ca-03a` e `ca-03b`: um fluxo longo foi dividido em duas cenas do mesmo critério, cada uma com uma frase curta, para o zoom acompanhar cada evento.

```json
{
  "featureTitle": "Checkout com validação de CPF",
  "featureSubtitle": "CPF obrigatório, entrega em outro endereço e confirmação do pedido",
  "appUrl": "http://localhost:3000/checkout",
  "voice": "pt-BR-AntonioNeural",
  "brand": { "name": "Minha Loja", "accent": "#2563EB" },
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
      "narration": "Neste vídeo, vamos comprovar o novo checkout: validação do CPF, endereço alternativo e a confirmação do pedido."
    },
    {
      "id": "ca-01",
      "type": "demo",
      "title": "CPF obrigatório",
      "criterionId": "ca-01",
      "narration": "Primeiro, vamos testar a validação: ao tentar finalizar sem o CPF, o sistema bloqueia o envio e exibe o alerta em vermelho.",
      "lookFor": "o alerta vermelho no campo CPF",
      "uiStepsDescription": "Abrir /checkout; clicar em Finalizar pedido com CPF vazio; marcar error_shown no alerta."
    },
    {
      "id": "ca-02",
      "type": "demo",
      "title": "Endereço alternativo",
      "criterionId": "ca-02",
      "narration": "Marcando a entrega em outro endereço, o campo aparece na hora. Desmarcando, ele some e o formulário volta ao normal.",
      "lookFor": "o campo de endereço surgindo e sumindo",
      "uiStepsDescription": "Clicar no checkbox; field_appeared no campo; digitar endereço; desmarcar; field_disappeared."
    },
    {
      "id": "ca-03a",
      "type": "demo",
      "title": "Pagamento em processamento",
      "criterionId": "ca-03",
      "narration": "Agora com um CPF válido, finalizamos o pedido e o loader mostra que o pagamento está sendo processado.",
      "lookFor": "o loader no botão de pagamento",
      "uiStepsDescription": "Digitar CPF válido; clicar Finalizar; loading_start no spinner."
    },
    {
      "id": "ca-03b",
      "type": "demo",
      "title": "Pedido confirmado",
      "criterionId": "ca-03",
      "narration": "Em poucos segundos, o pedido é confirmado e o número aparece no aviso de sucesso.",
      "lookFor": "o aviso verde com o número do pedido",
      "uiStepsDescription": "Aguardar o toast; success_shown com o número do pedido."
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

- **Uma ideia por cena.** Se a narração passar de 22 palavras, divida a cena (`ca-03a`, `ca-03b`).
- **A narração descreve o que se vê.** Escreva no presente e na ordem dos eventos gravados: ação → reação da UI → resultado.
- **Abertura e encerramento curtos:** de 12 a 20 palavras cada. A abertura anuncia o que será comprovado; o encerramento confirma.
- **Os rótulos dos critérios** são exibidos no HUD e no encerramento: frases curtas, sem jargão técnico.
- **Depois de editar o storyboard**, rode `node .feature-video-studio/scripts/fv.mjs run tts` (só as cenas alteradas são regeradas) e depois `run sync`. Só regrave (`run record`) se as ações na tela mudaram.
