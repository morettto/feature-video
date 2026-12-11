# Guia de sincronização, câmera, legendas e narração pt-BR

## 1. Narração em pt-BR (edge-tts)

**Tom:** um colega mostrando a feature funcionando: claro, confiante, conversacional. Primeira pessoa do plural ("vamos testar", "agora marcamos").

**Estrutura de cada fala:** contexto curto → ação → reação da interface.
- ✅ "Ao tentar finalizar sem o CPF, o sistema bloqueia o envio e exibe o alerta em vermelho."
- ❌ "Clicamos no button submit e o componente ErrorMessage renderiza a prop message." (lê código)
- ❌ "Acessamos http dois pontos barra barra localhost três mil." (lê URL)
- ❌ "Validação OK." (telegráfico demais e sem contexto)

**Regras práticas:**
- De 10 a 22 palavras por cena. Uma fala longa demais força a gravação a desacelerar; uma curta demais acelera o vídeo além de 2,2x.
- Pontue para respirar: vírgulas e dois-pontos viram pausas naturais, e o ponto final fecha a ideia.
- Siglas comuns funcionam bem (CPF, CEP, CNPJ, PIX). Valores em reais podem ficar como "R$ 49,90".
- Evite inglês técnico quando houver equivalente (diga "botão", não "button"). Termos consagrados como "login" e "checkout" são aceitos.
- Nada de emojis, markdown, aspas decorativas ou caminhos de arquivo.
- Vozes: `pt-BR-AntonioNeural` (padrão, masculina, firme) e `pt-BR-FranciscaNeural` (feminina, calorosa). Use uma voz só no vídeo inteiro.

## 2. Ritmo e sincronização (audio-driven)

A etapa `run sync` faz as contas abaixo. **Nunca edite durações à mão.**

| Grandeza | Regra |
|---|---|
| Duração da cena | `ceil((áudio + 0.45s) * 30)` frames (0,45s de respiro) |
| Transição entre cenas | `fade()` de 12 frames (0,4s) em `TransitionSeries` |
| Duração total | soma das cenas − 12 × (nº de cenas − 1) |
| `playbackRate` (demo) | `clamp(vídeo / (áudio + 0.45), 0.75, 2.2)` |
| Telemetria | `tempo ajustado = (tempo − corte inicial) / playbackRate` |

- **Vídeo mais curto que a fala:** a gravação desacelera até 0,75x e o último frame fica congelado até a fala terminar. Nunca há tela preta.
- **Vídeo mais longo que a fala:** acelera até 2,2x. Se ainda sobrar vídeo, a cena é **estendida** (a prova nunca é cortada) e o sync avisa. Corrija enriquecendo a narração ou dividindo a cena.
- **Corte inicial automático:** `rec.goto()` marca quando a página ficou pronta e o sync corta a tela branca do começo do clipe.
- A gravação é capturada direto do Chromium em 1920x1080 (layout 1280x720, `deviceScaleFactor` 1.5) e salva como `tmp/raw/<id>.mp4` H.264 CRF 12. O sync gera o clipe **CFR 30fps** (`-r 30`, CRF 12) com o FFmpeg embutido no Remotion e confere `r_frame_rate = avg_frame_rate = 30/1`.

## 3. Câmera (zoom automático)

O `ZoomCamera` lê a telemetria (boundingBox reais do viewport 1280x720). Ele entra no evento com `spring()` (0,6s), segura até +2,2s ou até o próximo evento, e volta para a visão geral (0,8s). Ele nunca mostra bordas vazias e reduz o zoom sozinho quando o elemento é grande.

| Ação (`TelemetryAction`) | Quando usar | `zoomScale` sugerido |
|---|---|---|
| `click` | qualquer clique (`humanClick`) | 1.2 |
| `type` | digitação (`humanType`) | 1.3 |
| `error_shown` | mensagem de erro/validação visível | 1.35 |
| `success_shown` | toast/banner/tela de sucesso | 1.35 |
| `field_appeared` | campo condicional que surgiu | 1.3 |
| `field_disappeared` | campo que sumiu (use `boxFrom` com o container) | 1.0 |
| `loading_start` | spinner/skeleton visível | 1.25 |
| `loading_end` | resultado que substituiu o loader | 1.3 |
| `highlight` | destacar um valor, badge, linha de tabela | 1.35 |

- Os eventos de prova (`error_shown`, `success_shown`, `field_*`, `loading_*`, `highlight`) ganham **borda pulsante + badge** com o `label`. Escreva labels de 2 a 4 palavras ("CPF obrigatório", "Pedido confirmado").
- Eventos a menos de 0,2s um do outro se fundem (o mais recente vence), sem tremedeira.
- Para uma visão geral proposital, use `zoomScale` 1.0.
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

**Licença**
- edge-tts, Playwright e FFmpeg são gratuitos. O Remotion é gratuito para pessoas físicas e empresas com até 3 funcionários; acima disso exige licença de empresa (veja https://www.remotion.dev/docs/license/pricing).
