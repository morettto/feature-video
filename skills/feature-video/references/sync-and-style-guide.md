# Guia de sincronização, câmera, legendas e narração pt-BR

## 1. Narração em pt-BR (edge-tts)

**Tom:** um colega mostrando a feature funcionando: claro, confiante, conversacional. Primeira pessoa do plural ("vamos testar", "agora marcamos").

**Estrutura de cada fala:** contexto curto → ação → reação da interface.
- ✅ "Ao tentar finalizar sem o CPF, o sistema bloqueia o envio e exibe o alerta em vermelho."
- ❌ "Clicamos no button submit e o componente ErrorMessage renderiza a prop message." (lê código)
- ❌ "Acessamos http dois pontos barra barra localhost três mil." (lê URL)
- ❌ "Validação OK." (telegráfico demais e sem contexto)

**Regras práticas:**
- De 10 a 25 palavras por cena, divididas em trechos com `|` (seção 2).
- Pontue para respirar: vírgulas e dois-pontos viram pausas naturais, e o ponto final fecha a ideia.
- Siglas comuns funcionam bem (CPF, CEP, CNPJ, PIX). Valores em reais podem ficar como "R$ 49,90".
- Evite inglês técnico quando houver equivalente (diga "botão", não "button"). Termos consagrados como "login" e "checkout" são aceitos.
- Nada de emojis, markdown, aspas decorativas ou caminhos de arquivo.
- Vozes: `pt-BR-AntonioNeural` (padrão, masculina, firme) e `pt-BR-FranciscaNeural` (feminina, calorosa). Use uma voz só no vídeo inteiro.

## 2. Ritmo e sincronização (fala amarrada à tela)

A narração de cada cena demo é dividida em trechos por `|`, e a gravação marca o início de cada trecho (menos o primeiro) com `rec.beat()`. A etapa `run sync` faz as contas. **Nunca edite durações à mão.**

| Situação | O que acontece |
|---|---|
| Velocidade do app | sempre real (1x), nunca acelerada; tela parada por mais de 0,45s é encurtada |
| Mouse | 0,28 a 0,65s por movimento, conforme a distância; clica 0,14s depois de chegar |
| Início de um trecho | 0,15s depois que a tela chega no `rec.beat()` dele; se há clique no trecho, a fala termina junto com o clique |
| Emenda entre trechos | sempre numa pausa real da voz (medida no áudio), com o excesso de silêncio aparado |
| Fala mais longa que a ação | a tela espera 0,5s depois da prova do trecho (ou no fim dele, se não há prova) |
| Ação mais longa que a fala | a fala seguinte espera a tela; acima de 2s sem fala o `sync` FALHA |
| Fim da cena | 0,5s depois da última palavra |
| Transição entre cenas | corte seco (sem sobreposição nem fade: nada de fantasma/piscada) |

**Onde pôr o `rec.beat()`:**
- O trecho descreve uma **ação** ("depois marcamos a opção"): logo antes do `humanClick`/`humanType`.
- O trecho comenta um **resultado** ("o alerta aparece"): logo depois do `assertVisible`, antes do `markEvent`.
- Ponha o `|` depois de vírgula, dois-pontos ou ponto: ali a voz já faz pausa, e a espera soa natural.

- **Carregamento de página** não aparece: o gravador segura a tela anterior até a nova estar pronta (load, rede quieta, fontes). A captura usa `Page.captureScreenshot` (quadro completo do compositor); não é usado `Page.startScreencast`, que podia entregar mosaico/tarja vazia presa na tela.
- **`rec.offCamera(fn)`** tira do vídeo o que não interessa (preparar dados, esperas longas).
- A gravação é capturada direto do Chromium em 1920x1080 (layout 1280x720, `deviceScaleFactor` 1.5) e salva como `tmp/raw/<id>.mp4` H.264 CRF 12. O sync gera o clipe **CFR 30fps** (`-r 30`, CRF 12) com o FFmpeg embutido no Remotion e confere `r_frame_rate = avg_frame_rate = 30/1`.

## 2.1 Gravação em paralelo

`await rec.recordScenes([["ca-01", async ({ page, rec }) => { ... }], ["ca-02", async ({ page, rec }) => { ... }]])` grava até 4 cenas ao mesmo tempo, cada uma no seu navegador; use sempre o `rec` do callback. Em cenas que dependem de dados criados por outra cena no servidor, use `rec.recordScene(id, fn)` em sequência. `FV_RECORD_WORKERS=1` desliga o paralelismo.

## 3. Câmera fixa (sem zoom)

A tela aparece **sempre inteira, em visão geral**, do começo ao fim da cena: zoom esconde contexto e amplia qualquer defeito da captura. O gravador não aproxima nunca e `zoomScale` (em qualquer método) é ignorado.

O foco fica com a **borda + badge** do evento de prova (que somem quando a tela muda) e com o destaque do ponteiro/clique.

- Os eventos de prova (`error_shown`, `success_shown`, `field_*`, `loading_*`, `highlight`) ganham **borda + badge** com o `label`, que some quando a tela muda (próximo evento ou troca de página). Escreva labels de 2 a 4 palavras ("CPF obrigatório", "Pedido confirmado").
- Eventos a menos de 0,2s um do outro se fundem (o mais recente vence), sem tremedeira.
- O checklist marca ✅ cerca de 0,6s depois do **último evento de prova** da última cena de cada critério.

## 4. Legendas

- Blocos de até 6 palavras, com quebra em fim de frase e em pausas longas. A palavra falada fica em verde-esmeralda.
- Os tempos vêm do `WordBoundary` do edge-tts (pontuação restaurada a partir do texto original). Se vierem vazios, há fallback proporcional e o sync avisa (`fallback`).
- `out/feature-demo.srt` sai com o mesmo tempo global do MP4 (para YouTube, Jira, Loom...).

## 5. Visual

Tema escuro `#0B0F19` com acentos `#6366F1` (índigo) e `#10B981` (esmeralda), fonte Inter embutida (idêntica em qualquer SO). Layout 1920x1080: navegador à esquerda (1408x792, 1,1x o viewport), checklist à direita (não cobre a UI gravada), legendas embaixo. Cores e posições ficam em `src/types.ts` (`THEME`, `LAYOUT`).

## 6. Troubleshooting

Sempre comece por `node <pasta-da-skill>/scripts/fv.mjs doctor`. Ele mostra o que está faltando e o comando exato para resolver.

**Instalação e primeira execução**
- `STATUS: NEEDS_SETUP`: rode `node <pasta-da-skill>/scripts/fv.mjs setup` (é seguro repetir; ele também atualiza o estúdio quando a skill muda).
- Arquivo do estúdio que você personalizou: o setup não sobrescreve. A versão nova fica ao lado, como `<arquivo>.fv-new`.
- Python ausente: `install-system python` (Windows: winget, por usuário, sem admin; macOS: brew; Linux: apt/dnf/pacman com sudo). No Ubuntu/Debian sem `python3-venv`, o setup tenta `pip --target` e `uv` antes de pedir o pacote do sistema.
- Linux sem as bibliotecas do Chromium (erro "missing dependencies" ou "shared libraries"): `install-system chromium-deps`.
- FFmpeg: não precisa instalar; vem com o Remotion (`@remotion/compositor-*`).

**edge-tts**
- `403` / `SkewAdjustmentError` / sem áudio: rode o `setup` de novo (ele atualiza o edge-tts; o serviço muda o token de tempos em tempos). Atrás de proxy corporativo, o host `speech.platform.bing.com` (WebSocket) precisa estar liberado. O script respeita `HTTPS_PROXY`.
- Cena com `wordsSource: "fallback"`: rode `run tts --force --only <id>`.

**Vídeo mudo, longo ou cortando frase**
- O `sync` falha e diz a cena e o trecho: *N s de tela sem fala* → fale mais nesse trecho (quebre com `|` + `rec.beat()`) ou use `rec.offCamera()`; *acaba sem pontuação* → mova o `|`; *sem `|`* → divida a narração; *N trechos e M rec.beat()* → acerte os beats e regrave.
- O `run tts`/`run all` recusa o storyboard antes de gravar quando passa de 30 palavras numa cena, falta pontuação/`|` ou algum critério ficou sem cena demo.

**Playwright / seletores**
- Prefira `getByRole`, `getByLabel`, `getByText` e `data-testid`. Evite classes CSS geradas (`.css-1x2y3z`).
- "strict mode violation": o locator achou mais de um elemento. Refine com `.filter({ hasText })`, `.first()` ou um container (`page.locator("form").getByRole(...)`).
- Checkbox ou radio customizado (input invisível): clique no `label` ou no elemento visível.
- Antes de corrigir, olhe `tmp/raw/<id>.error.png`. Com `FV_HEADED=1`, o navegador fica visível (exige o Chromium completo: `npx playwright install chromium` dentro do estúdio). Para regravar só uma cena, use `FV_ONLY=<id>`.
- Conteúdo em iframe: `page.frameLocator("iframe").getBy...` (o cursor visual só aparece no documento principal).
- `<select>` nativo: use `rec.humanSelect(locator, valor, label)`; o dropdown do sistema não aparece em vídeo.

**App com autenticação**
- Faça o login uma vez com `rec.loginOnce(async (page) => { ... })`. A sessão (`storageState`) é reaproveitada em todas as cenas e o login não aparece no vídeo.
- Use apenas credenciais de **teste** (seed do projeto, `.env.example` ou fornecidas pelo usuário). Nunca credenciais reais de produção.

**Servidor e portas**
- App fora do ar: suba o script de dev em segundo plano. O `waitForHttp(url, 90_000)` espera a porta responder.
- Porta ocupada: o Vite e o Next escolhem outra porta. Leia a URL que o servidor imprimiu. Não mate processos do usuário sem perguntar.

**Navegadores e rede restrita**
- O setup baixa o Chrome Headless Shell do Playwright (gravação) e o do Remotion (render). Se o download do Remotion falhar, o setup reaproveita o do Playwright automaticamente.
- Sem acesso aos downloads: defina `FV_CHROMIUM_EXECUTABLE` (Chrome/Chromium local) ou `FV_BROWSER_CHANNEL=chrome`, e `REMOTION_BROWSER_EXECUTABLE` (Chrome Headless Shell local). Com `FV_SKIP_BROWSER_DOWNLOAD=1`, o setup não tenta baixar.

**Render**
- Para conferir um frame rápido, dentro do estúdio: `npx remotion still src/index.ts FeatureDemo out/check.png --frame=<n>`.
- Render lento: feche outros programas ou passe `--concurrency=50%` (`run render --concurrency=50%`).
- Vídeo dessincronizado: confirme que rodou `run sync` depois da última gravação ou narração (ele refaz os MP4 CFR e o manifesto).

- Vídeo piscando: o `run render` confere todos os quadros e refaz sozinho no modo seguro (`FV_RENDER_SAFE=1`), que fica lembrado para o projeto. Para conferir um MP4 qualquer: `npm run check -- <arquivo.mp4>` dentro do estúdio. Entre cenas o corte é seco, sem crossfade.
- Render rápido: usa FFmpeg completo (overlay/alphamerge/loop). Sem ele no PATH, cai no Remotion sozinho (`FV_RENDER_ENGINE=remotion` força o Remotion). O render rápido também mostra o tempo em `[render-fast]`; para ver em paralelo os estados, ajuste `FV_RASTER_PAGES`.
- Gravação lenta: confirme que o script usa `recordScenes` (até 4 cenas em paralelo) e não `recordScene` em sequência; `FV_RECORD_WORKERS` controla o número de navegadores.
- Erro *N trechos e M rec.beat()*: cada `|` da narração precisa de um `rec.beat()` na gravação da mesma cena.

**Licença**
- edge-tts, Playwright e FFmpeg são gratuitos. O Remotion é gratuito para pessoas físicas e empresas com até 3 funcionários; acima disso exige licença de empresa (veja https://www.remotion.dev/docs/license/pricing).
