<div align="center">

# /feature-video

**Peça o vídeo da feature ao seu agente de código e receba um MP4 narrado que prova, no sistema em execução, cada critério de aceite.**

Gratuito e local, com voz pronta ou com a sua voz.

![Trecho de um vídeo gerado pela skill](docs/demo.gif)

</div>

> English: an agent skill that turns acceptance criteria into a narrated Full HD evidence video narrated in Brazilian Portuguese, for apps in Portuguese or English. It drives your running app in a real browser, reads each criterion aloud, and refuses to render a sentence whose numbers, names or quotes are not on screen at that moment. Free, runs on your computer (Windows, Linux, macOS), with ready-made voices or your own cloned voice.

## O que você recebe

Cada vídeo sai na pasta `.feature-video-studio/out/<feature>/`:

| Arquivo | Conteúdo |
|---|---|
| `<feature>.mp4` | Vídeo de 1920x1080 a 30 quadros por segundo: abertura com antes, agora e objetivo, um capítulo por critério e encerramento. |
| `<feature>.srt` | Legenda. Ela também aparece dentro do vídeo. |
| `prints/` | Uma imagem por prova, com o destaque e a frase. O `prints.md` cola no PR ou no item de trabalho, e o `index.html` abre no navegador. |
| `auditoria/` | Uma folha por critério, com um quadro de cada passo, para conferir o vídeo inteiro em um minuto. |

## Instalar

Na raiz do seu projeto:

```bash
npx skills add morettto/feature-video
```

O instalador pergunta qual agente você usa. Para instalar em todos os projetos, acrescente `-g`.

## Usar

Abra o agente na raiz do projeto e peça:

```text
/feature-video gere o vídeo da feature de checkout com todos os critérios de aceite do FEATURE.md
```

O agente pergunta qual voz usar, prepara o que falta no computador, anda pelo sistema, escreve o roteiro, gera o vídeo e olha as folhas de auditoria. Os critérios podem vir da mensagem, de um arquivo, do PR ou do item de trabalho da branch.

Se o sistema pede login, o agente usa um usuário de teste com a senha em variável de ambiente, ou abre uma janela para você entrar com SSO e segundo fator.

Num teste com a skill recém-instalada e um agente sem contexto (Claude Sonnet, num Ryzen 9 5900X com o navegador já baixado), uma frase como a de cima virou um vídeo de 4:33 com 5 critérios em 3:36, contando preparar o projeto, andar pelo app, escrever o roteiro, gerar e conferir.

## O que é conferido antes de o vídeo sair

O comando para e diz o que corrigir quando uma destas conferências falha:

- **Fala e tela.** Cada número, nome, quantidade e texto entre aspas de uma frase é procurado na tela gravada naquele passo.
- **Caminho.** Todo critério começa na página inicial e chega à tela pelo menu. Endereço direto é recusado.
- **Prova.** Todo critério termina com um resultado destacado na tela.
- **Clique.** A frase precisa dizer o nome do que é clicado, e o clique acontece quando a voz diz esse nome.
- **Voz clonada.** Cada frase é transcrita e comparada com o roteiro. Um número diferente, um número dito com uma pausa no meio ou um nome que faltou reprova a fala.
- **Texto do quadro.** Um título, um nome ou uma legenda que não cabe é recusado, em vez de sair cortado.
- **Imagem.** Todos os quadros passam por uma busca de piscadas, e o arquivo final é aberto e medido.

O verbo da frase não é conferido. "O sistema bloqueia o pedido" passa se a tela só mostrar "pedido". Por isso o agente olha as folhas de auditoria. Assista ao vídeo antes de anexar como evidência.

## Escolher a voz

Peça ao agente ("use a voz da Francisca", "quero a minha voz") ou abra a página de voz:

```bash
node .claude/skills/feature-video/scripts/fv.mjs voice
```

Nela você ouve as vozes prontas e as suas, escolhe uma ou grava a sua lendo um texto de 30 segundos. A escolha vale para todos os projetos do computador.

| Computador | Motor da voz clonada | Espaço em disco |
|---|---|---|
| Placa NVIDIA com 4 GB ou mais, ou processador com 16 threads e 16 GB de memória | [OmniVoice](https://github.com/k2-fsa/OmniVoice), o mais parecido com a voz real | cerca de 11 GB |
| Notebook comum | [Pocket TTS](https://github.com/kyutai-labs/pocket-tts), timbre aproximado | cerca de 2 GB |

O motor certo é escolhido sozinho e baixado quando você grava a primeira voz. Clone apenas a sua voz ou a de quem autorizou: a skill pede essa confirmação.

## Tempo e uso do computador

Tempo para gerar do zero um vídeo de 3 a 4 minutos, com 5 critérios e 41 frases:

| Computador | Voz | Tempo total |
|---|---|---|
| Ryzen 9 5900X, 24 threads, 16 GB | pronta | 1:16 |
| O mesmo, limitado a 8 threads | pronta | 1:12 |
| O mesmo, limitado a 4 threads | pronta | 1:25 |
| O mesmo, com uma GTX 1660 SUPER | clonada, OmniVoice | 2:35 a 4:15, em quatro medidas |
| O mesmo, limitado a 8 threads e sem usar a placa de vídeo | clonada, Pocket TTS | 3:07 |
| O mesmo, limitado a 4 threads e sem usar a placa de vídeo | clonada, Pocket TTS | 3:38 |

As medidas foram feitas com navegador e outros programas abertos, alguns deles usando a placa de vídeo. A skill usou em média 4 dos 24 núcleos lógicos no primeiro caso. No mesmo computador, um vídeo de 6 minutos com 14 critérios levou 1:21 com voz pronta e 4:27 com voz clonada, e um de 16 minutos com 24 critérios levou 3:39 com voz pronta.

Num computador fraco, a voz pronta leva de 2 a 6 minutos, e a clonada, de 4 a 12. Estas medidas são de máquinas virtuais do GitHub, com o processador e a memória limitados pelo sistema, tudo instalado do zero:

| Computador | Voz | Preparar, só na primeira vez | Vídeo de 4 minutos, 5 critérios | Vídeo de 6 minutos, 14 critérios |
|---|---|---|---|---|
| Linux, 2 threads, 4 GB | pronta | 0:13 | 2:01 | 2:47 |
| Windows, 2 threads, 3 GB livres | pronta | 0:35 | 2:33 | 3:47 |
| Linux, 1 thread, 2 GB | pronta | 0:19 | 2:41 | 3:54 |
| Linux, 1 thread a 50%, 4 GB | pronta | 0:36 | 5:23 | 8:27 |
| Linux, 2 threads, 4 GB | clonada, Pocket TTS | 1:01 | 3:45 | 7:00 |
| Linux, 2 threads, 8 GB | clonada, Pocket TTS | 1:27 | 7:41 | 12:17 |
| Windows, 2 threads, 2 GB livres | clonada, Pocket TTS | 3:34 | 8:47 | 11:45 |
| Windows, 2 threads, 3 GB livres | clonada, Pocket TTS | 3:27 | 9:34 | 14:39 |
| Linux, 1 thread, 2 GB | clonada, Pocket TTS | 1:41 | 9:39 | 16:08 |
| Linux, 2 threads a 50%, 4 GB | clonada, Pocket TTS | 1:11 | 11:05 | 19:19 |

O GitHub sorteia o modelo do processador: a máquina de 4 GB recebeu um bem mais novo que a de 8 GB. O tempo de preparar depende da internet, que lá é mais rápida que a de uma casa: são cerca de 400 MB com voz pronta e mais 1,9 GB com a clonada.

A fala e a gravação rodam ao mesmo tempo, com vários critérios em paralelo e em prioridade baixa. A quantidade de processos simultâneos sai do número de núcleos e da memória livre naquele momento, com no máximo quatro navegadores e duas montagens. As duas etapas foram dimensionadas para ocupar até dois terços dos núcleos. Quando a gravação e a voz clonada não cabem juntas na memória livre, a voz espera a gravação. Depois de uma correção, só o que mudou é refeito.

## Segurança e privacidade

- **Seu código fica intacto.** A skill instala tudo em `.feature-video-studio/`, que o git ignora, e na sua pasta de usuário: o navegador do Playwright e, com voz clonada, `~/.feature-video/`. Ela não muda as dependências nem os arquivos do projeto.
- **Programa do sistema, só com a sua permissão.** Se falta o Python, a skill mostra o comando inteiro e para. Ela não tem instalador próprio e nunca pede senha de administrador.
- **Vídeos, prints e gravações ficam no computador.** Nada é enviado para um serviço da skill, porque ele não existe.
- **Voz pronta usa a internet.** O texto das frases vai para o serviço de leitura em voz alta do Microsoft Edge (`speech.platform.bing.com`).
- **Voz clonada é local.** Depois que o modelo é baixado, nem o texto nem a voz saem do computador. Os modelos vêm do Hugging Face, em versão fixa e em formatos que só guardam dados, sem código.
- **A página de voz é só sua.** Ela abre em `localhost`, e pedidos vindos de outros sites são recusados.
- **Senhas não entram no roteiro.** Uma senha escrita nele é recusada. A sessão aberta por SSO fica em um arquivo local, fora do git.
- **Dados reais aparecem no vídeo.** Use um ambiente de teste com dados fictícios.

Proxy, certificado próprio, espelho de pacotes e navegador bloqueado estão em [Rede e computador da empresa](skills/feature-video/references/roteiro.md#rede-e-computador-da-empresa).

## Experimentar sem projeto próprio

Com a skill instalada, crie a loja de exemplo e abra o agente nela:

```bash
node .claude/skills/feature-video/scripts/fv.mjs demo loja-exemplo
cd loja-exemplo
npm run dev
```

```text
/feature-video gere o vídeo da feature de newsletter com todos os critérios de aceite do FEATURE.md
```

## Comandos

O agente roda estes comandos por você. `FV` é `scripts/fv.mjs`, na pasta da skill.

| Comando | O que faz |
|---|---|
| `node FV go` | Prepara o que falta e, com o roteiro escrito, gera o vídeo. |
| `node FV run all` | Gera o vídeo. |
| `node FV run check` | Confere o roteiro em segundos. |
| `node FV run look <endereço> ["o que clicar" ...]` | Anda pelo sistema e lista o que há em cada tela. |
| `node FV run login <endereço>` | Abre uma janela para você entrar no sistema. |
| `node FV voice` | Abre a página de voz. |
| `node FV voice use <antonio\|francisca\|nome>` | Troca a voz. |
| `node FV voice clone <áudio> --name <nome> --consent` | Cria uma voz a partir de um arquivo de áudio. |
| `node FV doctor` | Mostra o que está pronto e o que falta. |

O roteiro é um arquivo TypeScript, `.feature-video-studio/tmp/roteiro.ts`. O formato está na [referência do roteiro](skills/feature-video/references/roteiro.md).

## Requisitos

- Windows 10 ou 11, Linux (x64 ou arm64) ou macOS.
- Node.js 20 ou mais novo. O instalador `npx skills` pede o 22.20.
- Python 3.9 ou mais novo. A voz clonada precisa de uma versão entre a 3.10 e a 3.14, que pode estar instalada ao lado de outra. Se faltar, o agente pede permissão para instalar.
- Internet na primeira preparação. O FFmpeg e o navegador são baixados para o estúdio, e o Edge ou o Chrome instalado serve de reserva.

## Mudar a skill

Os testes rodam na raiz deste repositório:

```bash
node skills/feature-video/scripts/fv.mjs setup --project testes/app-clinica
node testes/rodar.mjs
```

O cabeçalho de [testes/rodar.mjs](testes/rodar.mjs) descreve cada grupo de testes, inclusive os que geram e auditam vídeos inteiros. As mudanças de cada versão estão no [CHANGELOG.md](CHANGELOG.md).

## Licenças

- Código desta skill: MIT.
- [OmniVoice](https://github.com/k2-fsa/OmniVoice): Apache-2.0, © Xiaomi / k2-fsa.
- [Pocket TTS](https://github.com/kyutai-labs/pocket-tts): código MIT, pesos CC-BY-4.0, © Kyutai. A exportação [KevinAHM/pocket-tts-onnx](https://huggingface.co/KevinAHM/pocket-tts-onnx) é CC-BY-4.0, e `studio/scripts/pocket_onnx.py` é adaptado dela.
- [Whisper large-v3-turbo](https://github.com/openai/whisper): MIT, © OpenAI.
- [FFmpeg](https://ffmpeg.org): GPL, baixado pelo pacote [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg) (BSD-2).
- [Hanken Grotesk](https://github.com/marcologous/hanken-grotesk): SIL Open Font License 1.1, incluída em `studio/assets`.
- As vozes prontas usam o serviço de leitura em voz alta do Microsoft Edge pelo pacote [edge-tts](https://github.com/rany2/edge-tts). Ele não é um produto oficial da Microsoft e não tem garantia de disponibilidade.
