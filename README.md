<div align="center">

# /feature-video

**Peça "grave o vídeo da feature" ao seu agente de código e receba um MP4 narrado que comprova, na aplicação real, cada critério de aceite.**

Com a sua voz, se você quiser. 100% gratuito. Nenhuma chave de API.

![Demonstração do /feature-video](docs/demo.gif)

</div>

> English: an agent skill (Claude Code, Codex, Cursor…) that records your running app with Playwright, narrates it in Brazilian Portuguese with free neural voices **or your own cloned voice** (local and login-free, engine picked by hardware: OmniVoice on a GPU or strong CPU, Pocket TTS on weak laptops; every scene checked by Whisper and captions timed on the final voice), and renders a polished, didactic MP4 with Remotion, proving every acceptance criterion. One command, any OS, sets itself up.

## Por que

Homologação, PR, demo para o cliente, evidência para o QA: todo mundo quer **ver** a feature funcionando. Gravar a tela, narrar, cortar e legendar toma uma tarde. Com o `/feature-video`, o agente lê o `git diff`, escreve o roteiro, executa cada critério no app de verdade e entrega o vídeo pronto.

| | O que você recebe |
|---|---|
| 🎬 **Prova real** | Cada critério é executado no app rodando, com assert antes de marcar ✅. Se falhar, o agente relata o bug em vez de fingir. |
| 🎓 **Didático** | Capítulo por critério ("Critério 2 de 3"), "O que observar", tela sempre inteira (sem zoom), destaque no elemento, cursor visível, checklist ao vivo e legendas palavra por palavra. |
| 🗣️ **Sua voz** | Grave 30 segundos no navegador e todos os vídeos passam a falar com a sua voz, sempre a mesma. Clonagem local e leve, nada sai do seu computador. |
| 📸 **Prints de evidência** | Além do vídeo, uma imagem por critério comprovado, com o critério, a descrição e o elemento destacado, mais uma galeria e um Markdown para colar no PR. |
| 🎨 **Sua marca** | A cor e o nome do produto pintam o vídeo inteiro. |
| ⚡ **Rápido** | `go` prepara tudo; `run all` narra na sua voz enquanto grava as cenas em paralelo (até 4 navegadores), renderiza em Full HD com FFmpeg (≈5× mais rápido que o render por navegador) e sobe o app local sozinho se ele estiver parado. |
| 💸 **Grátis** | edge-tts, Playwright, Remotion, OmniVoice, Pocket TTS e Whisper. Sem cartão, sem chave de API, sem login. |

## Instalar

Na raiz do seu projeto:

```bash
npx skills add morettto/feature-video
```

O instalador pergunta o agente (Claude Code, Codex, Cursor…). Para todos os projetos, use `-g`.

## Usar

Abra o agente na raiz do projeto e peça:

```text
/feature-video crie o vídeo da feature de checkout mostrando todos os critérios de aceite
```

Pronto. Na **primeira vez**, a skill prepara um estúdio isolado em `.feature-video-studio/` (Remotion, Playwright, edge-tts, navegadores; ~500 MB, alguns minutos). Antes de gerar, ela **pergunta qual voz usar** (a sua, gravada na hora, ou uma pronta) e guarda a escolha. Ela **não** mexe nas dependências do seu projeto. Se faltar algo do sistema (Python, bibliotecas do Chromium no Linux), o agente pede sua permissão antes de instalar.

O vídeo sai em `.feature-video-studio/out/feature-demo.mp4` (1920x1080 nativo, 30 fps, H.264 CRF 15, áudio AAC 192k), com legendas em `out/feature-demo.srt` e os **prints de cada critério** em `out/prints/` (abra `index.html`; `prints.md` cola direto no PR, no Jira ou no Notion).

## Escolha a voz (ou use a sua) 🎙️

```bash
node .claude/skills/feature-video/scripts/fv.mjs voice
```

Abre no navegador o **seletor de voz**:

- **Vozes prontas:** ouça e clique em **Usar** (Antonio, Francisca e as demais vozes pt-BR).
- **Minhas vozes:** as vozes que você já gravou, prontas para usar.
- **Gravar minha voz:** leia o texto da tela por ~30 segundos, marque a autorização e clique em **Salvar e usar esta voz**. Na primeira vez o motor de clonagem se instala sozinho.

A escolha vale para todos os seus projetos. Ou peça ao agente: `/feature-video quero os vídeos com a minha voz`.

- **Motor escolhido pelo hardware, sem você ver nada:**
  | Computador | Motor | Fidelidade à voz | Vídeo de 30 s (medido) |
  |---|---|---|---|
  | GPU NVIDIA (≥4 GB) ou CPU com ≥16 threads e ≥16 GB | [OmniVoice](https://github.com/k2-fsa/OmniVoice) (k2-fsa, Apache-2.0) | praticamente igual à real | 2min56 do zero (GTX 1660 Super) |
  | Notebook comum ou fraco | [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) em [ONNX](https://huggingface.co/KevinAHM/pocket-tts-onnx) (Kyutai, CC-BY-4.0) | timbre parecido | 5min18 do zero com só 4 threads |
  Forçar: `voice engine <omni|pocket|auto>`.
- **Mesma voz sempre:** a referência é a transcrição exata do que você disse (Whisper large-v3-turbo), fixada uma vez; todas as cenas usam a mesma, com semente fixa.
- **Conferida, inclusive acentos:** cada cena (no motor leve, cada frase) é transcrita pelo Whisper e comparada letra a letra com o roteiro, com acento ("calção" não passa por "calcão"). Se não bater, é refeita. Se a voz falhar, o vídeo **não** sai com outra voz.
- **Legenda colada na voz:** o tempo de cada palavra da legenda é medido na fala final da sua voz, com o texto exato do roteiro.
- **Medido como os grandes:** protocolo Seed-TTS-Eval (o mesmo do relatório da Fish Audio S2 e do benchmark Higgs-Multilingual), verificador de locutor WavLM-large. A narração do vídeo no motor fiel, contra um trecho da voz real que o modelo nunca ouviu, ficou em 0,756, acima de 0,673 (outro trecho real da mesma pessoa), com o tom a 0,4 semitom do real e 0% de erro de acento. Detalhes em `CHANGELOG.md`.
- **Privado:** roda na sua CPU. Nada é enviado para a internet depois do download do modelo.
- **Ética:** clone só a sua voz ou a de quem autorizou. A skill exige esse consentimento.

| Comando `voice` | O que faz |
|---|---|
| `voice` | abre o seletor no navegador: ouvir, escolher, gravar |
| `voice use <antonio\|francisca\|nome>` | troca a voz sem abrir o navegador |
| `voice status [--json]` | mostra a voz atual e as disponíveis |
| `voice clone <audio> --name <nome> --consent` | clona de um arquivo (wav, mp3, m4a, ogg) |
| `voice test` | gera uma amostra em `out/voz-<nome>.mp3` |
| `voice remove <nome>` | apaga a voz |

## Experimentar sem projeto próprio

```bash
node .claude/skills/feature-video/scripts/fv.mjs demo loja-exemplo
cd loja-exemplo
```

Abra o agente na pasta `loja-exemplo` (a skill já vai junto) e peça:

```text
/feature-video crie o vídeo da feature de newsletter mostrando todos os critérios de aceite do FEATURE.md
```

## Comandos

`<skill>` é a pasta da skill, por exemplo `.claude/skills/feature-video`. Rode na raiz do projeto.

| Comando | O que faz |
|---|---|
| `node <skill>/scripts/fv.mjs go` | **faz tudo:** prepara o que faltar e gera o vídeo |
| `node <skill>/scripts/fv.mjs doctor` | diagnóstico completo e próximo passo |
| `node <skill>/scripts/fv.mjs setup` | instala, repara ou atualiza o estúdio |
| `node .feature-video-studio/scripts/fv.mjs run all` | (narração ∥ gravação) → prints → sync → render |
| `node .feature-video-studio/scripts/fv.mjs run <etapa>` | `tts`, `record`, `prints`, `sync`, `typecheck`, `render`, `studio`, `smoke`, `clean` |
| `node <skill>/scripts/fv.mjs voice` | seletor de voz no navegador |

## Como funciona

1. **Roteiro:** o agente lê o `git diff`, cruza com os critérios de aceite e escreve `storyboard.json`, com capítulos, narração, "o que observar" e a cor da marca.
2. **Voz:** o edge-tts gera a narração em pt-BR com o tempo de cada palavra. Com a sua voz, o motor do seu hardware fala cada cena localmente, o Whisper confere a fala e mede o tempo de cada palavra da legenda.
3. **Gravação:** o Playwright executa cada critério no app real (erros, campos condicionais, loaders, sucesso), com cursor visível, captura a tela em 1920x1080 direto do Chromium e registra a posição exata de cada elemento. Roda ao mesmo tempo que a narração.
4. **Sincronização:** cada trecho da fala começa só quando a tela chega naquele ponto. O app aparece sempre em velocidade real, com mouse em ritmo de gente e sem esperas mortas; se a fala for mais longa, a tela espera no resultado que ela descreve. Depois que a gravação já sai em H.264 30fps, o sync copia o clipe sem reencodar.
5. **Render:** o estúdio compõe cada cena demo com FFmpeg (vídeo + uma camada PNG por estado com moldura, checklist, destaque e legendas), em paralelo, e usa o Remotion só para abertura/encerramento; sem FFmpeg completo no sistema, cai no Remotion. Tela sempre cheia (sem zoom), checklist ✅ e cortes secos. Todos os quadros são conferidos: se algum piscar, o vídeo é refeito em modo seguro.

## Requisitos

- **Node.js 20+** (para o `npx skills`, 22.20+).
- Windows 10/11, Linux (x64/arm64) ou macOS.
- Internet na primeira execução. A voz neural usa o serviço do Edge (`speech.platform.bing.com`); o modelo de voz clonada vem do Hugging Face (ou de `HF_ENDPOINT`).

## Licenças

- Código desta skill: MIT.
- [OmniVoice](https://github.com/k2-fsa/OmniVoice) (voz fiel): Apache-2.0, © Xiaomi / k2-fsa. [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) (voz leve): código MIT, pesos CC-BY-4.0, © Kyutai; exportação ONNX [KevinAHM/pocket-tts-onnx](https://huggingface.co/KevinAHM/pocket-tts-onnx) (CC-BY-4.0), `studio/scripts/pocket_onnx.py` adaptado dela. [Whisper large-v3-turbo](https://github.com/openai/whisper) (conferência e legendas): MIT, © OpenAI. Todos baixados na primeira vez.
- [Remotion](https://www.remotion.dev/docs/license/pricing): gratuito para pessoas físicas e empresas com até 3 pessoas; acima disso exige licença de empresa.
- edge-tts usa o serviço de leitura em voz alta do Microsoft Edge.
