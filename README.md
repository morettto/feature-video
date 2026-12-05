<div align="center">

# /feature-video

**Peça "grave o vídeo da feature" ao seu agente de código e receba um MP4 narrado que comprova, na aplicação real, cada critério de aceite.**

Com a sua voz, se você quiser. 100% gratuito. Nenhuma chave de API.

![Demonstração do /feature-video](docs/demo.gif)

</div>

> English: an agent skill (Claude Code, Codex, Cursor…) that records your running app with Playwright, narrates it in Brazilian Portuguese with free neural voices **or your own cloned voice** (local: Qwen3-TTS speaks the script in your voice, OpenVoice V2 as fast fallback), and renders a polished, didactic MP4 with Remotion, proving every acceptance criterion. One command, any OS, sets itself up.

## Por que

Homologação, PR, demo para o cliente, evidência para o QA: todo mundo quer **ver** a feature funcionando. Gravar a tela, narrar, cortar e legendar toma uma tarde. Com o `/feature-video`, o agente lê o `git diff`, escreve o roteiro, executa cada critério no app de verdade e entrega o vídeo pronto.

| | O que você recebe |
|---|---|
| 🎬 **Prova real** | Cada critério é executado no app rodando, com assert antes de marcar ✅. Se falhar, o agente relata o bug em vez de fingir. |
| 🎓 **Didático** | Capítulo por critério ("Critério 2 de 3"), "O que observar", zoom automático no elemento, cursor visível, checklist ao vivo e legendas palavra por palavra. |
| 🗣️ **Sua voz** | Grave 30 segundos no navegador e todos os vídeos passam a falar com a sua voz. Clonagem local, nada sai do seu computador. |
| 📸 **Prints de evidência** | Além do vídeo, uma imagem por critério comprovado, com o critério, a descrição e o elemento destacado, mais uma galeria e um Markdown para colar no PR. |
| 🎨 **Sua marca** | A cor e o nome do produto pintam o vídeo inteiro. |
| ⚡ **Um comando** | `go` prepara tudo; `run all` grava, sincroniza e renderiza (e sobe o app local sozinho se ele estiver parado). |
| 💸 **Grátis** | edge-tts, Playwright, Remotion, Qwen3-TTS e OpenVoice. Sem cartão, sem chave, sem limite. |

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

Pronto. Na **primeira vez**, a skill prepara um estúdio isolado em `.feature-video-studio/` (Remotion, Playwright, edge-tts, navegadores; ~500 MB, alguns minutos) e roda um teste de ponta a ponta. Ela **não** mexe nas dependências do seu projeto. Se faltar algo do sistema (Python, bibliotecas do Chromium no Linux), o agente pede sua permissão antes de instalar.

O vídeo sai em `.feature-video-studio/out/feature-demo.mp4` (1080p, 30 fps), com legendas em `out/feature-demo.srt` e os **prints de cada critério** em `out/prints/` (abra `index.html`; `prints.md` cola direto no PR, no Jira ou no Notion).

## Escolha a voz (ou use a sua) 🎙️

```bash
node .claude/skills/feature-video/scripts/fv.mjs voice
```

Abre no navegador o **seletor de voz**:

- **Vozes prontas:** ouça e clique em **Usar** (Antonio, Francisca e as demais vozes pt-BR).
- **Minhas vozes:** as vozes que você já gravou, prontas para usar.
- **Gravar minha voz:** leia o texto da tela por ~30 segundos, marque a autorização e clique em **Salvar e usar esta voz**. Na primeira vez o motor de clonagem se instala sozinho.

A escolha vale para todos os seus projetos. Ou peça ao agente: `/feature-video quero os vídeos com a minha voz`.

- **Como funciona:** o [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS) 0.6B (Apache-2.0, local) fala o roteiro direto com a sua voz, a partir da sua gravação e do texto que você leu, com o seu timbre, ritmo e entonação. A fala é cortada limpa no fim de cada frase, e as legendas seguem os tempos medidos pelo edge-tts. Se a voz natural falhar numa cena, aquela cena usa a troca de timbre do [OpenVoice V2](https://github.com/myshell-ai/OpenVoice) (MIT). Velocidade medida num Ryzen 9 5900X, só CPU: 1,5 a 3,5 min por cena de 6 a 9 s (cerca de 15 min de voz num vídeo de 40 s). Em PC fraco, `FV_VOICE_ENGINE=rapida` usa só a troca de timbre: segundos por cena, mas soa mais robótica.
- **Rápido em qualquer máquina:** o conversor é leve, roda só na CPU usando todos os núcleos e converte mais rápido que o tempo de fala. Medido com o modelo oficial, para 7,8 s de fala: 2,5 s com 2 núcleos, 4,5 s com 1 núcleo, 8,7 s com meio núcleo e 16 s com um quarto de núcleo (máquina bem fraca). No Windows (Ryzen 9 5900X), contando a abertura do Python: 5,6 s com todos os núcleos e 10,5 s com 1 núcleo em prioridade baixa, para 7,5 s de fala. Cada narração é convertida uma vez e fica em cache.
- **Fiel:** no teste com o modelo oficial, a semelhança da narração com a voz-alvo subiu de 0,19 para 0,88 (cosseno da impressão de voz), com a duração idêntica.
- **Privado:** roda na sua CPU. Nada é enviado para a internet depois do download do modelo.
- **Ética:** clone só a sua voz ou a de quem autorizou. A skill exige esse consentimento.

| Comando `voice` | O que faz |
|---|---|
| `voice` | abre o seletor no navegador: ouvir, escolher, gravar |
| `voice use <antonio\|francisca\|nome>` | troca a voz sem abrir o navegador |
| `voice status` | mostra a voz atual e as disponíveis |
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
| `node .feature-video-studio/scripts/fv.mjs run all` | tts → gravação → prints → sync → typecheck → render |
| `node .feature-video-studio/scripts/fv.mjs run <etapa>` | `tts`, `record`, `prints`, `sync`, `typecheck`, `render`, `studio`, `smoke`, `clean` |
| `node <skill>/scripts/fv.mjs voice` | seletor de voz no navegador |

## Como funciona

1. **Roteiro:** o agente lê o `git diff`, cruza com os critérios de aceite e escreve `storyboard.json`, com capítulos, narração, "o que observar" e a cor da marca.
2. **Voz:** o edge-tts gera a narração em pt-BR com o tempo de cada palavra. Com a sua voz, o Qwen3-TTS refala cada cena localmente (ou o OpenVoice troca o timbre, no modo rápido).
3. **Gravação:** o Playwright executa cada critério no app real (erros, campos condicionais, loaders, sucesso), com cursor visível, e registra a posição exata de cada elemento.
4. **Sincronização:** a duração vem do áudio; o vídeo vira 30 fps constantes e acelera ou desacelera para casar com a fala.
5. **Render:** o Remotion monta abertura → capítulos → encerramento, com zoom no elemento, checklist ✅, legendas e transições.

## Requisitos

- **Node.js 20+** (para o `npx skills`, 22.20+).
- Windows 10/11, Linux (x64/arm64) ou macOS.
- Internet na primeira execução. A voz neural usa o serviço do Edge (`speech.platform.bing.com`); o modelo de voz clonada vem do Hugging Face (ou de `HF_ENDPOINT`).

## Licenças

- Código desta skill: MIT.
- [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS) (voz natural, baixado na primeira vez): Apache-2.0, © Alibaba Qwen.
- [OpenVoice V2](https://github.com/myshell-ai/OpenVoice) (núcleo do conversor de timbre, incluído em `studio/scripts/openvoice/`): MIT, © MyShell.ai.
- [Remotion](https://www.remotion.dev/docs/license/pricing): gratuito para pessoas físicas e empresas com até 3 pessoas; acima disso exige licença de empresa.
- edge-tts usa o serviço de leitura em voz alta do Microsoft Edge.
