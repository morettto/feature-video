# Changelog

## 2.2.1

- Corrige a voz natural, que caía sempre na troca de timbre por um erro ao salvar o resultado. No Windows, o torchaudio agora vem do índice de CPU do PyTorch, na versão casada com o torch.

## 2.2.0

- **Voz natural.** A sua voz clonada agora é falada por um modelo de fala de verdade (Qwen3-TTS 0.6B, Apache-2.0, local e gratuito), com o seu timbre, ritmo e entonação, em vez de só trocar o timbre de uma voz sintética. Instala sozinho na primeira vez (`voice setup` ou no primeiro `run all` com a sua voz).
- Fim das frases limpo: a fala é cortada logo depois da última palavra, com final suave; ruídos soltos depois da fala são descartados. Cada cena é conferida pela duração e refeita se sair errada.
- Se a voz natural falhar numa cena, aquela cena usa a troca de timbre (OpenVoice) e o vídeo sai do mesmo jeito. `FV_VOICE_ENGINE=rapida` força a troca de timbre (mais rápida em PC fraco).
- Velocidade medida (Ryzen 9 5900X, só CPU): cerca de 1 a 1,5 min por cena de 8 s.

## 2.1.2

Medido no Windows real (Ryzen 9 5900X, Python 3.14), limitando a CPU a 1 e 2 núcleos com prioridade baixa:
- **Voz clonada até 16x mais rápida em alguns Windows.** Nesses PCs, a consulta WMI do Python (`platform.machine()`) trava por cerca de 80 s, e o torch e o edge-tts chamam isso ao importar. A skill agora desliga a WMI em todo Python que roda (o Python usa o registro, que responde na hora). Converter 7,5 s de fala: de 88 s para 5,6 s (todos os núcleos) e de 91 s para 10,5 s (1 núcleo).
- A lista completa de vozes prontas volta a aparecer no seletor nesses PCs (antes estourava o limite de 20 s e mostrava só Antonio e Francisca).

## 2.1.1

Encontrado no teste de "primeira vez" no Windows (skill instalada do GitHub, voz gravada pelo seletor):
- O seletor de voz não trava mais: amostras ("Ouvir"), lista de vozes e clonagem rodam em segundo plano, com limite de tempo. Antes, gerar uma amostra podia congelar a página inteira.
- Amostras usam a mesma biblioteca do edge-tts da narração (sem depender do CLI); FFmpeg com `-nostdin`.
- Depois de salvar a voz, a página mostra o sucesso e fecha sozinha em 10 s para o agente continuar; o botão de concluir ficou em destaque.

## 2.1.0

### Novo
- **Seletor de voz no navegador.** `fv voice` abre uma página para ouvir e escolher uma voz pronta (as vozes pt-BR que o edge-tts confirma), escolher uma voz já gravada ou gravar a própria voz e usá-la. A escolha vale para todos os projetos do computador e tem prioridade sobre o storyboard. Na primeira gravação, o motor de clonagem se instala sozinho em segundo plano; a página mostra o progresso e salva a voz quando ele termina.
- **Prints de evidência.** Cada evento de prova tira um print da tela no instante exato; o passo `prints` (incluído no `run all`) gera `out/prints/<criterio>-<n>.png` com o critério, "Critério N de T", a descrição, "O que observar" e o elemento destacado (vermelho para erro, verde para sucesso), mais `index.html` (galeria) e `prints.md`.
- Voz clonada mais natural: a voz base segue o tom da pessoa (grave → Antonio, aguda → Francisca).
- `voice use <nome>` aceita vozes prontas e clonadas; `voice test` gera a amostra da voz atual.

### Melhorado
- Conversão de voz usa todos os núcleos da CPU.
- Página do seletor carrega na hora (estado lido do disco, sem subir o Python).
- O setup atualiza sempre todos os scripts internos do estúdio.

## 2.0.0

### Novo
- **Voz clonada nativa, local e gratuita.** `fv voice record` abre um gravador no navegador (~30 s de leitura) e clona a voz; `fv voice clone <audio> --consent` clona de um arquivo. O edge-tts fala o roteiro e o conversor de timbre do OpenVoice V2 (MIT) troca o timbre **sem mudar a duração**, então legendas e sincronia continuam exatas. Tudo roda na CPU, com ambiente compartilhado entre projetos em `~/.feature-video/`. A voz recém-criada vira o padrão; `voice use`, `voice test` e `voice remove` completam o fluxo. Consentimento obrigatório.
- **Capítulos didáticos.** A primeira cena de cada critério abre com o cartão "Critério N de T" e "O que observar"; o app fica parado no primeiro quadro durante o cartão e roda logo depois. Campo novo `lookFor` no storyboard, com o selo "Observe" no cabeçalho da cena.
- **Identidade visual.** Campo `brand` (`name`, `accent`, `accentSecondary`): a cor da marca pinta destaques, chips, degradês e o fundo; o nome aparece na abertura.
- **Um comando.** `fv go` prepara o que faltar (setup, teste de fumaça) e gera o vídeo; `run all` executa tts → gravação → sync → typecheck → render com resumo final, e sobe o app local (`npm run dev`/`start`) sozinho se ele estiver parado.
- Ajuda do `fv.mjs` reescrita; `doctor` mostra a voz da narração.

### Melhorado
- O setup sempre atualiza os arquivos internos da skill (`fv.mjs`, motor de voz); só os arquivos que o usuário costuma personalizar ganham `.fv-new` em caso de conflito.
- README reescrito com GIF de demonstração.

## 1.1.1
- `demo` copia a skill para dentro da loja de exemplo.
- `doctor` e `setup` validam a gravação de vídeo do Playwright (FFmpeg ausente ou incompatível) e o setup baixa o FFmpeg de gravação.
- Erro claro quando o Playwright não gera o vídeo de uma cena.

## 1.1.0
- Primeira versão pública: vídeo narrado em pt-BR com edge-tts, gravação com Playwright e render com Remotion; auto-instalação em Windows, Linux e macOS.
