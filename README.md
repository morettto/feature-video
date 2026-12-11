<div align="center">

# /feature-video

**Peça "grave o vídeo da feature" ao seu agente de código e receba um MP4 narrado que comprova, na aplicação real, cada critério de aceite.**

Com a sua voz, se você quiser. 100% gratuito. Nenhuma chave de API.

![Demonstração do /feature-video](docs/demo.gif)

</div>

> English: an agent skill (Claude Code, Codex, Cursor…) that records your running app with Playwright, narrates it in Brazilian Portuguese with free neural voices **or your own cloned voice** (local, light and login-free: Pocket TTS in ONNX speaks the script in your voice, faster than real time on 2 CPU cores), and renders a polished, didactic MP4 with Remotion, proving every acceptance criterion. One command, any OS, sets itself up.

## Por que

Homologação, PR, demo para o cliente, evidência para o QA: todo mundo quer **ver** a feature funcionando. Gravar a tela, narrar, cortar e legendar toma uma tarde. Com o `/feature-video`, o agente lê o `git diff`, escreve o roteiro, executa cada critério no app de verdade e entrega o vídeo pronto.

| | O que você recebe |
|---|---|
| 🎬 **Prova real** | Cada critério é executado no app rodando, com assert antes de marcar ✅. Se falhar, o agente relata o bug em vez de fingir. |
| 🎓 **Didático** | Capítulo por critério ("Critério 2 de 3"), "O que observar", zoom automático no elemento, cursor visível, checklist ao vivo e legendas palavra por palavra. |
| 🗣️ **Sua voz** | Grave 30 segundos no navegador e todos os vídeos passam a falar com a sua voz, sempre a mesma. Clonagem local e leve, nada sai do seu computador. |
| 📸 **Prints de evidência** | Além do vídeo, uma imagem por critério comprovado, com o critério, a descrição e o elemento destacado, mais uma galeria e um Markdown para colar no PR. |
| 🎨 **Sua marca** | A cor e o nome do produto pintam o vídeo inteiro. |
| ⚡ **Rápido** | `go` prepara tudo; `run all` narra e grava ao mesmo tempo, sincroniza e renderiza em Full HD (e sobe o app local sozinho se ele estiver parado). |
| 💸 **Grátis** | edge-tts, Playwright, Remotion e Pocket TTS. Sem cartão, sem chave de API. |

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

- **Como funciona:** o [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) (Kyutai, ~100M parâmetros), na [exportação ONNX int8](https://huggingface.co/KevinAHM/pocket-tts-onnx), fala o roteiro direto com a sua voz: timbre, ritmo e entonação. Uma frase por vez, com o silêncio do fim cortado e pausa natural entre frases; frase que sai com pausa estranha é refeita. A impressão da sua voz é calculada uma vez e todas as cenas usam a mesma, com semente fixa: a voz não muda de cena para cena nem de vídeo para vídeo. Se algo falhar, o vídeo **não** sai com outra voz.
- **Leve e sem login:** ~250 MB no total (onnxruntime + modelo de 165 MB, versão fixa e conferida por sha256), 2 núcleos de CPU, sem torch, sem GPU, sem conta em lugar nenhum. Medido: 8 s de fala gerados em 3,5 s.
- **Acentos:** o texto vai com acentuação para o modelo ("calção" e "calcão" viram sons diferentes) e as legendas usam o texto original.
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
2. **Voz:** o edge-tts gera a narração em pt-BR com o tempo de cada palavra. Com a sua voz, o Pocket TTS fala cada cena localmente e as legendas seguem os tempos medidos.
3. **Gravação:** o Playwright executa cada critério no app real (erros, campos condicionais, loaders, sucesso), com cursor visível, captura a tela em 1920x1080 direto do Chromium e registra a posição exata de cada elemento. Roda ao mesmo tempo que a narração.
4. **Sincronização:** a duração vem do áudio; o vídeo vira 30 fps constantes e acelera ou desacelera para casar com a fala.
5. **Render:** o Remotion monta abertura → capítulos → encerramento, com zoom no elemento, checklist ✅, legendas e transições.

## Requisitos

- **Node.js 20+** (para o `npx skills`, 22.20+).
- Windows 10/11, Linux (x64/arm64) ou macOS.
- Internet na primeira execução. A voz neural usa o serviço do Edge (`speech.platform.bing.com`); o modelo de voz clonada vem do Hugging Face (ou de `HF_ENDPOINT`).

## Licenças

- Código desta skill: MIT.
- [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) (voz clonada, baixado na primeira vez): código MIT, pesos CC-BY-4.0, © Kyutai. Exportação ONNX: [KevinAHM/pocket-tts-onnx](https://huggingface.co/KevinAHM/pocket-tts-onnx) (CC-BY-4.0); `studio/scripts/pocket_onnx.py` é adaptado do código dela.
- [Remotion](https://www.remotion.dev/docs/license/pricing): gratuito para pessoas físicas e empresas com até 3 pessoas; acima disso exige licença de empresa.
- edge-tts usa o serviço de leitura em voz alta do Microsoft Edge.
