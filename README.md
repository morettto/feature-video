# /feature-video

Skill para agentes de código (Claude Code, Codex, Cursor e outros) que entrega **um vídeo MP4 narrado em português**, comprovando em tempo real que uma feature funciona. O vídeo mostra os critérios de aceite executados na aplicação de verdade, com zoom automático, cursor, checklist e legendas.

**100% gratuito:** voz neural da Microsoft via [edge-tts](https://github.com/rany2/edge-tts), gravação com Playwright e edição em código com Remotion. Nenhuma chave de API.

> English: an agent skill that records your running app with Playwright, narrates it in Brazilian Portuguese with free edge-tts voices and renders a polished MP4 with Remotion. It proves every acceptance criterion of a feature. It installs and checks its own dependencies on first run (Windows, Linux, macOS).

## Instalar (um comando)

Na raiz do seu projeto:

```bash
npx skills add morettto/feature-video
```

O instalador pergunta para qual agente instalar. Para escolher direto, use `-a claude-code`, `-a codex` ou `-a cursor`. Para todos os seus projetos, use `-g`.

## Usar

Abra o agente na raiz do projeto e peça:

```text
/feature-video crie o vídeo da feature de checkout mostrando todos os critérios de aceite
```

Na **primeira execução**, a própria skill verifica a máquina e prepara tudo. Leva alguns minutos e baixa cerca de 500 MB:

- cria `.feature-video-studio/` no projeto, isolado, sem mexer nas suas dependências;
- instala Remotion, Playwright e TypeScript;
- cria um ambiente Python com o edge-tts;
- baixa o Chromium e o navegador do Remotion. O FFmpeg já vem junto;
- instala as sub-skills [remotion-dev/skills](https://github.com/remotion-dev/skills) e [Remocn/remocn](https://github.com/Remocn/remocn);
- roda um teste de fumaça de ponta a ponta.

Se faltar algo do sistema (Python, ou bibliotecas do Chromium no Linux), o agente **pede sua permissão** e instala com winget, brew ou apt. Das próximas vezes, ele só confere (`STATUS: READY`) e vai direto ao vídeo.

O resultado sai em `.feature-video-studio/out/feature-demo.mp4`, com legendas em `out/feature-demo.srt`.

## Requisitos

- **Node.js 20+.** Para o instalador `npx skills`, use 22.20+.
- Windows 10/11, Linux (x64/arm64) ou macOS.
- Internet na primeira execução. A voz usa o serviço do Edge (`speech.platform.bing.com`).
- O resto (Python, edge-tts, navegadores, FFmpeg) a skill verifica e instala.

## Experimentar sem projeto próprio

A skill cria uma loja de exemplo com uma feature pronta, histórico git e critérios de aceite. A própria skill é copiada para dentro da loja, então o `/feature-video` já funciona lá:

```bash
node .claude/skills/feature-video/scripts/fv.mjs demo loja-exemplo
cd loja-exemplo
npm run dev
```

Deixe o `npm run dev` rodando e, em outro terminal na pasta `loja-exemplo`, abra o agente e peça:

```text
/feature-video crie o vídeo da feature de newsletter mostrando todos os critérios de aceite do FEATURE.md
```

## Comandos úteis

| Comando (na raiz do projeto) | O que faz |
|---|---|
| `node <skill>/scripts/fv.mjs doctor` | diagnóstico completo e próximo passo |
| `node <skill>/scripts/fv.mjs setup` | primeira instalação, reparo ou atualização do estúdio |
| `node .feature-video-studio/scripts/fv.mjs run smoke` | teste de fumaça de ponta a ponta |
| `node .feature-video-studio/scripts/fv.mjs run <tts\|record\|sync\|typecheck\|render\|studio\|clean>` | etapas do pipeline |

`<skill>` é a pasta onde a skill foi instalada, por exemplo `.claude/skills/feature-video`.

## Como funciona

1. **Roteiro**: o agente lê o `git diff`, cruza com os critérios de aceite e escreve `storyboard.json`, com uma cena por critério.
2. **Voz**: o edge-tts gera a narração em pt-BR, com o tempo de cada palavra.
3. **Gravação**: o Playwright executa cada critério no app real (erros, campos condicionais, loaders, sucesso), com cursor visível, e registra a posição exata de cada elemento.
4. **Sincronização**: a duração vem do áudio; o vídeo é convertido para 30fps fixos e acelerado ou desacelerado para casar com a fala.
5. **Render**: o Remotion monta abertura → cenas → encerramento, com zoom no elemento, checklist ✅, legendas palavra por palavra e transições suaves.

## Licenças

- Código desta skill: MIT.
- [Remotion](https://www.remotion.dev/docs/license/pricing): gratuito para pessoas físicas e empresas com até 3 pessoas; acima disso exige licença de empresa.
- edge-tts usa o serviço de leitura em voz alta do Microsoft Edge.
