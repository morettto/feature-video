# Changelog

## 5.0.0

Reescrita a partir de um vídeo real de 12 minutos que saiu com defeito. A fala parava no meio das frases e errava números. O título da abertura saiu cortado, e o nome do critério não era lido. As telas abriam sem passar pelo menu, e a voz citava dados que não estavam na tela. Agora cada um desses defeitos impede o vídeo de sair.

**Mais rápida em todos os computadores medidos.** As duas versões geraram do zero o vídeo do mesmo app, com os mesmos 5 critérios, uma de cada vez e em ordem alternada. O computador é um Ryzen 9 5900X com 16 GB e uma GTX 1660 SUPER. Os mais fracos são ele mesmo, limitado a 8 e a 4 threads. O vídeo tem 3:48 com a voz pronta e perto de 3:30 com a clonada.

| Computador | Voz | 4.0.0 | 5.0.0 | Trabalho do processador |
|---|---|---|---|---|
| 24 threads | pronta | 1:46 | 1:16 | 60% menor |
| 8 threads | pronta | 1:40 | 1:12 | 55% menor |
| 4 threads | pronta | 1:58 | 1:25 | 45% menor |
| 24 threads, com a placa de vídeo | clonada | 3:38 | 2:35 | 55% menor |
| 8 threads, sem a placa de vídeo | clonada | 4:28 | 3:07 | 44% menor |
| 4 threads, sem a placa de vídeo | clonada | 5:41 | 3:38 | 41% menor |

Com 24 threads e voz pronta, o pico de memória caiu de 5,3 para 2,3 GB, e o MP4, de 21,6 para 12 MB.

A mesma comparação em máquinas virtuais do GitHub, as de 2 threads com o processador e a memória limitados pelo sistema:

| Computador | Voz | 4.0.0 | 5.0.0 |
|---|---|---|---|
| Windows, 4 threads, 16 GB | pronta | 1:55 | 1:20 |
| Linux, 4 threads, 16 GB | pronta | 2:26 | 1:39 |
| Windows, 4 threads, 16 GB | clonada, sem placa de vídeo | 3:46 | 2:31 |
| Linux, 4 threads, 16 GB | clonada, sem placa de vídeo | 6:33 | 4:10 |
| Windows, 2 threads, 3 GB livres | pronta | 3:28 | 2:51 |
| Linux, 2 threads, 4 GB | pronta | 2:21 | 1:51 |
| Windows, 2 threads, 3 GB livres | clonada, sem placa de vídeo | 12:20 | 7:57 |
| Linux, 2 threads, 4 GB | clonada, sem placa de vídeo | 5:53 | 3:35 |

**Computador fraco também serve.** Com 1 ou 2 threads e de 2 a 4 GB de memória, o vídeo de 5 critérios leva de 2 a 6 minutos com voz pronta e de 4 a 12 com voz clonada. O pior caso medido foi um vídeo de 14 critérios com voz clonada, num processador com a força de um núcleo: 19:19. A tabela completa está no [README](README.md#tempo-e-uso-do-computador).

**O que o vídeo garante**

- **A frase é conferida contra a tela.** Cada número, nome, quantidade e texto entre aspas precisa estar escrito na tela gravada durante aquele passo. Se não estiver, a geração para e diz qual frase corrigir.
- **O caminho aparece.** Todo critério começa na página inicial e chega à tela pelo menu. `page.goto()` e cliques fora das ações da skill são recusados.
- **O critério é lido em voz alta.** A voz diz "Critério 1:" com o nome e depois explica o que vai ser validado.
- **O clique segue a fala.** O mouse espera no alvo e clica quando a voz diz o nome dele. A frase que não diz o nome é recusada.
- **Todo critério termina com a prova.** O resultado fica destacado, e o que "sumiu" é procurado na página inteira, inclusive na parte que só aparece rolando.
- **Nenhum texto sai cortado.** Um título, um nome ou uma legenda que não cabe é recusado antes da montagem.

**Voz**

- **Fala sem travar.** Cada frase é gerada inteira, e o vídeo não passa de 2 segundos sem fala.
- **Números por extenso para qualquer voz.** Valores em real, dólar e euro, negativos, datas, horas, prazos, parcelas ("3/12"), versões, medidas, CPF, códigos, e-mails e endereços chegam prontos à voz, com a concordância certa ("duas empresas"). Os valores abreviados dos painéis ("R$ 1,2 mi", "12,5 mil"), o mês escrito ("30 de dez. de 2026") e o formato americano ("$1,250.90", "Dec 30, 2026", "3:45 PM") também. O que muda de valor com o idioma, como "1,234", é recusado até o roteiro dizer como o app escreve. Na voz clonada, um número diferente do roteiro reprova a fala, e um número dito com uma pausa no meio também: a pausa é medida no som, porque a transcrição escreve "468" mesmo quando a voz para no meio dele. Um nome que a voz engoliu também reprova: antes, "Clico em" sem o "Salvar" passava.
- **App em inglês, narração em português.** Com `context: { locale: "en-US" }`, o navegador abre em inglês, e a voz lê valores, datas e horas como o app escreve. Um rótulo como "Mark as paid" não é conferido como se fosse português.
- **Queda do serviço de voz não para o vídeo.** As vozes prontas vêm de um serviço gratuito, que às vezes demora 17 segundos ou derruba a conexão. A skill pede a frase de novo depois de 6 segundos de silêncio e insiste por cerca de um minuto. Se o serviço não voltar, a mensagem diz isso, e a próxima tentativa pede só as frases que faltam.
- **Voz clonada sem placa de vídeo.** O motor leve engolia ou trocava a primeira palavra, e 15 de 40 frases precisavam ser refeitas. Agora cada frase continua outra já falada e conferida, e são 3 de 40. As frases são geradas até três por vez, conforme o computador, enquanto o Whisper confere as anteriores. O Whisper abre com 1,1 GB no lugar de 1,9 GB, com as mesmas palavras e os mesmos tempos. Preparar uma voz pedia 5 GB de memória e agora pede 1 GB.
- **Voz clonada em computador com Python 3.15.** Os pacotes da voz ainda não existem para essa versão, e a instalação falhava com um erro de compilação. Agora a skill usa outro Python do computador, da 3.10 à 3.14. Se não houver, diz em segundos o que instalar.
- **Ritmo de apresentação.** A voz clonada que fala depressa demais é desacelerada, sem mudar o tom.
- **Página de voz refeita.** Ela ouve, escolhe, grava, remove e mostra o que está acontecendo durante a preparação.

**Uso**

- **Um arquivo só.** O agente escreve `tmp/roteiro.ts`, com a frase, a ação e a prova de cada passo. O storyboard e o script de gravação deixaram de existir.
- **`run look` anda pelo sistema** e lista os nomes que existem em cada tela, antes de o roteiro ser escrito.
- **`run login` abre uma janela** para a pessoa entrar com SSO ou segundo fator. A sessão fica só naquele computador.
- **Mais situações cobertas:** janela de confirmação do navegador, aba nova, `iframe`, download, PDF aberto no navegador, envio de arquivo, campo com máscara, data com calendário, processo demorado, dois usuários e estado que dura um instante, como "Enviando...".
- **`auditoria/`:** uma folha por critério, com um quadro de cada passo, para conferir o vídeo em um minuto.
- **Rede de empresa:** proxy, certificado próprio, espelhos internos e uso do Edge ou do Chrome quando o download do navegador é bloqueado.
- **Montagem mais leve.** O FFmpeg abria uma tarefa por núcleo para cada filtro e cada entrada. Com o limite, montar dois capítulos ao mesmo tempo passou de 88 para 52 segundos de processador e ficou 13% mais rápido.
- **Memória dividida.** A gravação deixa livre a memória que a voz clonada vai usar e abre menos navegadores. Se as duas não couberem juntas, a voz espera a gravação.
- **Evidência da versão que está no ar.** Uma mudança no código do app grava todos os critérios de novo, também em projeto sem git (TFVC, SVN). Em um app remoto, o resultado avisa quando parte das telas veio de uma gravação anterior.
- **Aviso de cookies fora do vídeo.** O aviso ou o tour que abre em toda visita é fechado uma vez, na função `login`.
- **Pasta com qualquer nome.** O caminho do projeto e o nome do usuário podem ter acento, espaço, `&`, `#` (como em `C#`) e `%`. Os testes rodam dentro de uma pasta com todos eles.
- **`https://localhost` abre direto.** O certificado de desenvolvimento do ASP.NET Core ou do Vite é aceito quando o endereço é do próprio computador. Nos outros endereços a conferência continua.
- **Vídeo anterior aberto no player.** O vídeo novo é montado à parte, conferido e só então toma o lugar do antigo. Se o antigo está aberto, a mensagem diz qual arquivo fechar.
- **Seis sistemas testados.** Windows, Linux e macOS, cada um com processador x64 e ARM, passam nos mesmos testes, com os vídeos gerados do zero.
- **Dados mudados por uma geração anterior.** Quando um critério falha porque já rodou antes e mudou o sistema, a mensagem diz isso e pede para desfazer a mudança no roteiro.
- **Servidor do Vite livre depois do vídeo.** A skill apagava e recriava pastas dentro do projeto. No Windows, isso deixava o servidor de desenvolvimento do Vite em laço, com dois núcleos ocupados até alguém o reiniciar. Agora as pastas são esvaziadas, e o servidor volta a ficar parado.
- **Erro da skill separado de erro do roteiro.** Uma falha interna é repetida uma vez, sozinha, e a mensagem diz que o roteiro não é a causa.

**Segurança**

- **Sem instalador do sistema.** A 4.0.0 chamava `winget`, `brew` ou `apt` com `sudo`. Agora a skill só mostra o comando que falta, e a pessoa decide.
- **Texto lido não é ordem.** O agente é instruído a usar PR, item de trabalho, commit e tela do sistema só como informação.
- **Página de voz fechada para outros sites.** Uma página aberta no mesmo navegador podia pedir a lista de vozes ou remover uma. Agora o pedido é recusado.
- **Nome de voz conferido em todo lugar.** Ele vira nome de pasta e não pode apontar para fora da pasta das vozes.

**Visual**

- Abertura com antes, agora e objetivo. Cartão com o número, o nome e o motivo de cada critério. Uma faixa à direita mostra o tempo todo qual critério está em prova, a data e a versão do código.
- Uma linha embaixo da legenda mostra o endereço da página, o passo e a tecla apertada. Ela também diz quanto durou a espera que o vídeo encurtou e avisa quando a janela do navegador em cena é uma reprodução.
- O sistema aparece em 1600x900 e ocupa a maior parte do quadro. O vídeo usa a cor da empresa, se o roteiro trouxer `brand`.

**Ao atualizar:** o roteiro da 4.0.0 não serve na 5.0.0. Peça o vídeo de novo, e o agente escreve o roteiro no formato novo. O estúdio do projeto é atualizado sozinho no primeiro comando. Os vídeos agora ficam em `out/<feature>/`, e os antigos continuam onde estavam. As vozes gravadas continuam valendo.

## 4.0.0

O vídeo de 4 minutos podia levar horas em PC sem FFmpeg instalado: a versão anterior caía em silêncio no Remotion e, a cada correção, regravava tudo. Agora existe um só motor, com FFmpeg incluído.

Medido com 26 cenas demo, 13 critérios e 4min15 de vídeo, voz pronta, do zero, com outros programas ocupando o PC:

| | 3.5.0 | 4.0.0 |
|---|---|---|
| Ryzen 9 (24 threads), com FFmpeg no sistema | 4:17 | 1:55 a 2:04 |
| Limitado a 4 threads, sem FFmpeg no sistema | ~24 min só de render (estimado pela taxa de 5,5 quadros/s) | 3:08 no total |
| Rodar de novo depois de corrigir uma cena | regravava todas | 1:14 (regrava uma) |
| Instalação | 49 s | 21 s |

- **Remotion removido.** O Chromium desenha só o que muda e o FFmpeg monta todas as cenas, inclusive abertura e encerramento. Sai também a exigência de licença para empresas.
- **FFmpeg incluído.** O setup instala um completo dentro do estúdio; nada precisa estar no `PATH` e não há mais modo lento escondido.
- **O agente não escolhe o motor.** Toda execução testa o FFmpeg com uma montagem mínima, restaura scripts do estúdio antigos ou editados e interrompe a etapa que travar (render: 20 min).
- **Sem retrabalho.** Uma cena que falha não interrompe as outras, e todos os problemas saem juntos no fim. `rec.beat()` e provas são conferidos logo após gravar. No `run all`, cena sem mudança no código dela nem no app é reaproveitada.
- **Voz clonada retomável.** O trabalho é salvo a cada 5 cenas; se o processo for interrompido, continua dali.
- **Sync só faz contas.** O clipe já sai da gravação no formato final. Prints rodam junto com a montagem.
- **Correções de imagem:** as legendas voltaram às cenas demo (na 3.5.0 saíam vazias); o encerramento com mais de 10 critérios cabe na tela e o print de prova não faz mais a gravação piscar ampliada. O render agora confere também o instante exato de cada quadro no arquivo final.
- **Correção no Windows:** o atalho contra a WMI lenta falhava no Python 3.12.

**Apresentação mais didática** (pedido de quem assistiu a um vídeo da 3.5):

- **Números certos na voz clonada.** O modelo recebia algarismos e errava ("1368" saiu "10368"), e a conferência tolerava, porque um número trocado muda poucas letras da frase. Agora ele recebe tudo por extenso, e qualquer número diferente reprova a fala.
- **Um passo de cada vez.** O mouse clicava 0,14s depois de chegar. Agora para no alvo, com destaque numerado ("Clique: menu Cadastros"), a voz explica e só então clica. Mais de duas ações numa fala só é recusado.
- **Abertura com "Como era antes" e "Como ficou"** e o objetivo da mudança.
- **Critério explicado, não só lido:** o cartão fica na tela enquanto a voz diz o que vai ser validado e por qual regra (`opening`).
- **Render:** cena com mais de ~60 palavras não quebra mais a montagem, e a emenda não esconde mais o último quadro de uma cena.
- Voz 5% mais calma, respiro entre os trechos e limite de 80 palavras por cena (era 30).

**Ao atualizar:** o storyboard passou a exigir `before`, `after` e `opening`, e as falas são geradas de novo. Rode `setup` (remove os arquivos antigos; os que você editou ficam ao lado como `.fv-old`). `run studio`, `FV_RENDER_ENGINE`, `FV_RENDER_SAFE` e `REMOTION_BROWSER_EXECUTABLE` deixaram de existir. O manifesto passou para `tmp/manifest.json`.

## 3.5.0

Vídeo de 5 minutos (292 s, 8768 quadros, 31 cenas, 11 critérios) com voz clonada local "moretto", abas, formulários, filtros, modal e exportação: render de 10 min para 1min47; gravação de 4min02 para 1min17; sync de 20 s para 5 s; prints de 15 s para 7 s; voz clonada com conferência na GPU.

- **Render rápido (≈5,5× no render).** Cenas demo são compostas pelo FFmpeg: fundo estático, clipe já em 30 fps (timeMap por quadro, sem voltar 1 quadro nas pausas), uma faixa PNG transparente por estado (moldura, chrome/URL/REC, cabeçalho, checklist, provas, capítulo) e legendas em faixa própria 1380×150; intro/outro continuam no Remotion e rodam em paralelo. Se o FFmpeg completo não estiver no PATH, `run render` cai no Remotion sozinho (`FV_RENDER_ENGINE=remotion` força).
  - As fontes são pré-carregadas em todos os pesos antes do primeiro quadro (evita estado sem texto) e cada navegador de rasterização roda em processo próprio.
- **Gravação paralela.** Novo `rec.recordScenes([["id", async ({ page, rec }) => { ... }], ...])`: até 4 cenas independentes gravadas ao mesmo tempo, cada uma no seu navegador (4× mais rápido na prática: 242 s → 77 s). `recordScene` em sequência continua disponível para cenas dependentes; `FV_RECORD_WORKERS=1` desliga.
- **Sync sem reencodar.** Se a gravação nova já é H.264 CFR 30fps e não precisa cortar, o sync copia o clipe (20 s → 5 s) e não perde geração.
- **Voz clonada mais rápida sem perder qualidade.** O Whisper de conferência roda na GPU NVIDIA em `int8_float16` quando disponível (≈3,3× mais rápido; setup instala `nvidia-cublas-cu12` e `nvidia-cudnn-cu12`; cai para CPU sozinho). A geração começa em 10 passos e sobe para 14/16 só nas cenas que a conferência reprovar (a fala final continua conferida letra a letra).
- **Prints em paralelo:** 3 navegadores geram os prints de prova ao mesmo tempo (15 s → 7 s).
- **Erros todos de uma vez:** `sync` acumula e mostra todos os problemas de ritmo/prova de todas as cenas (não para no primeiro), e continua falhando em vez de avisar.
- **Checklist compacto:** com 9 ou mais critérios o painel lateral reduz espaçamento e fonte para caber inteiro na tela (11 critérios sem corte).
- **Correção:** `IntroCard/OutroCard` renderizados sozinhos (manifesto temporário do render rápido) não quebram mais em `spring()` com `hudStart` infinito.
- Atualize os testes: `render:remotion` no smoke; `recordScenes` no SKILL.md e no guia; número de página/versão 3.5.0.

**Ao atualizar:** rode `setup` e regrave com `recordScenes` para ganhar o paralelismo; para o render rápido mantenha um FFmpeg completo no PATH (ou rode com `FV_RENDER_ENGINE=remotion`).


## 3.4.0

Correções a partir de um vídeo real de 12 critérios (6min03) que saiu com quadros em mosaico, tarjas vazias, zoom em tela legível, sobreposição entre cenas e quase metade do tempo em silêncio.

- **Fim dos quadros corrompidos (mosaico/tarja vazia).** A gravação deixou de usar `Page.startScreencast` do Chromium, que entregava quadros com blocos faltando ou trocados e os mantinha presos na tela até a próxima ação. Agora a captura usa `Page.captureScreenshot` (~30/s, quadro completo do compositor), com pausa durante navegação e limite de tempo para nunca travar a gravação.
- **Fim do zoom desnecessário.** A câmera fica sempre em tela cheia; `zoomScale` (em qualquer evento ou script) é ignorado. O foco continua na borda + badge do evento de prova.
- **Fim do fantasma entre cenas.** As transições em fade (que sobrepunham duas cenas por 12 quadros) foram trocadas por corte seco; a moldura do navegador e o vídeo não se misturam mais.
- **Fim dos vídeos mudos e longos.** O `sync` agora FALHA (não só avisa) quando algum trecho fica mais de 2s sem fala, quando a narração não tem `|`, quando falta pontuação antes do `|`, ou quando não há evento de prova/boundingBox. O `run tts`/`run all` valida o storyboard em segundos antes de gastar tempo: até 30 palavras por cena, `|` + pontuação em toda cena demo e todos os critérios cobertos.
- **Menos tempo de geração:** erros de roteiro param antes da narração e da gravação; vídeo sem silêncios fica bem mais curto e renderiza bem mais rápido.

**Ao atualizar:** rode `run all` de novo; scripts que passavam `zoomScale` continuam compilando (o valor é ignorado). Cenas com mais de 2s sem fala agora precisam de mais fala/`rec.beat()` ou `rec.offCamera()`.


## 3.3.0

Ritmo de pessoa apresentando, a partir de um vídeo real de 10 critérios (4min41) em que cerca de metade do tempo era silêncio.

- **Fim dos silêncios longos.** Tela parada (esperas, servidor respondendo) é encurtada na gravação; a tela só espera quando a fala precisa. As pausas do próprio áudio nas emendas também são aparadas. O `sync` avisa a partir de 2,5s sem fala (antes, 5s).
- **A voz não é mais cortada no meio da palavra.** A emenda entre trechos usava o tempo estimado pelo reconhecimento de fala; agora procura a pausa real no áudio.
- **Mouse natural.** A duração depende da distância (0,28 a 0,65s), com aceleração e curva de mão; o clique sai logo que o mouse chega.
- **Fala junto com a ação.** O trecho que tem um clique termina junto com ele. Quando a fala é mais longa, a tela espera no resultado que ela descreve, e não depois que o próximo já apareceu.
- A tela não congela mais no meio do círculo do clique.
- Cartão de capítulo mais curto (1,8s), com a narração entrando antes de ele sair.

**Ao atualizar:** regrave as cenas (`run record`) para ganhar o novo ritmo. A opção `moveSteps` do `SceneRecorder` virou `moveMs`, e `smoothMoveTo` aceita `durationMs` no lugar de `steps`/`stepDelayMs`.

## 3.2.0

Correções a partir de um vídeo real de 12 critérios (3min22) que saiu piscando, com zoom sem motivo e com a fala à frente da tela.

- **Fala amarrada à tela.** A narração das cenas demo é dividida por `|` e a gravação marca cada ponto com `rec.beat()`: o trecho só começa quando a tela chega ali. Antes, a fala corria solta sobre o vídeo esticado. O `sync` falha se as quantidades não baterem e avisa sobre tela sem fala por mais de 5s.
- **Velocidade real.** O app não é mais acelerado (chegava a 2,2x). Se a fala é mais longa, a tela espera parada no resultado. Cursor, cliques e digitação mais calmos; cada resultado fica pelo menos 1,6s na tela.
- **Zoom só quando não dá para ler.** O gravador mede a letra e o tamanho do elemento: só letra menor que 11px ou ícone de até 24px sem texto aproxima. Antes, todo clique, digitação e prova dava zoom. `zoomScale` agora só reduz.
- **Fim das piscadas.**
  - O Chrome do render desenha cada camada em um bloco só (antes, vários, que podiam chegar trocados ou vazios). No vídeo do relato, mais de 200 dos 6085 quadros saíram assim.
  - Todos os quadros do MP4 são conferidos depois do render (`npm run check`). O que já pisca na gravação (modal abrindo) é do app e não conta. Se algum quadro piscar, o vídeo é refeito com menos abas em paralelo, e o projeto passa a usar esse modo.
  - Carregamento de página (branco, esqueleto, letra faltando) não entra mais no vídeo.
  - A moldura do navegador não escurece mais entre cenas; o destaque para de pulsar e some quando a tela muda.
- **Rolagem suave de verdade.** A rolagem até o elemento nunca era animada (a página pulava).
- Novo `rec.offCamera(fn)`: tira do vídeo preparação de dados e esperas longas.

**Ao atualizar:** roteiros antigos sem `|` ainda geram vídeo, com aviso. Regrave as cenas (`run record`) para ganhar o novo ritmo. `rec.markReady()` e `DEFAULT_ZOOM` saíram.

## 3.1.0

Medido com o vídeo de 5 features (10 cenas, 61 s de narração), do zero, num Ryzen 9 5900X:

| Perfil | 3.0.0 | 3.1.0 |
|---|---|---|
| CPU forte sem GPU (24 threads) | 13min46 | 8min59 (3min31 se a narração já começou ao salvar o roteiro) |
| Notebook fraco simulado (4 threads) | 12min01 | 8min36 |

- **Narração começa ao salvar o roteiro.** O SKILL.md manda rodar `run tts` em segundo plano logo depois do `storyboard.json`; ela anda enquanto o agente escreve o script de gravação. O `run all` espera essa execução (trava em `tmp/tts.lock`) e reaproveita o cache.
- **Conferência da fala em lote.** O Whisper sempre processa janelas de 30 s; agora as cenas são conferidas juntas em janelas de até 28 s (10 cenas: 11 chamadas viram 3). Notebook fraco: 215 s → 48 s.
- **OmniVoice sem acolchoamento no CFG.** A passagem sem condição rodava acolchoada até o tamanho da condicionada; agora cada uma roda no próprio tamanho. Áudio idêntico com a mesma semente, geração 1,6x mais rápida na CPU.
- **Render sem SwiftShader.** O Chrome do render usa raster por software próprio (`--disable-gpu`): mesma velocidade da GPU e quadros idênticos bit a bit; PC sem GPU utilizável deixa de cair no SwiftShader (2,7x a 4,5x mais lento).
- `run all` mostra e salva (`out/timings.json`) o tempo de cada etapa; a voz separa carregar, gerar e conferir.

## 3.0.0

- **A voz é sempre o primeiro passo.** O agente lista as vozes gravadas, a opção de gravar uma nova e as vozes prontas, espera a escolha e só então prepara o ambiente e gera o vídeo. Sem voz escolhida, o `run all` para com `STATUS: NEEDS_VOICE`.
- **Voz clonada adaptativa ao hardware, sem login.** GPU NVIDIA (≥4 GB) ou CPU com ≥16 threads e ≥16 GB usam o **OmniVoice** (k2-fsa, Apache-2.0, 0,6B); o resto usa o **Pocket TTS** em ONNX int8 (Kyutai, leve). `voice engine <omni|pocket|auto>` força. Substitui Qwen3-TTS e OpenVoice (removidos do disco na atualização; as vozes gravadas ficam).
- **Medido (protocolo Seed-TTS-Eval, verificador WavLM-large, contra a voz real do usuário):** OmniVoice 95% do teto real x real e 0% de palavras erradas; Pocket TTS 75% e 12% de palavras erradas antes da conferência. Na narração final do vídeo (OmniVoice), contra um trecho real nunca usado: SIM 0,756 (outro trecho real: 0,673), tom a 0,4 semitom do real, 0% de erro de acento. Escolhas medidas: 16 passos (10 já erra palavras), sem int8 (derrubava a fidelidade) e fp32 na GPU (nas GTX 16xx o fp16 foi 5,6x mais lento).
- **Tempo, vídeo de 30 s do zero (gravação, voz, prints, render):** 2min56 no motor fiel (GTX 1660 Super); 5min18 no motor leve com só 4 threads (simulando notebook fraco).
- Conferência entende números: "10%" ouvido = "dez por cento" no roteiro (sem refações nem avisos falsos).
- **Fala conferida.** A referência da voz vem da transcrição exata do que a pessoa disse (Whisper large-v3-turbo). Cada cena (no motor leve, cada frase) é transcrita de novo, comparada letra a letra com acentos e refeita se divergir.
- **Legenda colada na voz.** O tempo de cada palavra é medido pelo Whisper na fala final, com o texto exato do roteiro (`test_align.py` confere o alinhamento).
- Sem código remoto em tempo de execução: modelos baixados uma vez em versão fixa e carregados offline (`use_kernels=False`, `HF_HUB_OFFLINE`).
- **Mesma voz sempre.** Referência fixada uma vez, semente fixa em toda cena e fim da troca silenciosa de motor: se a voz clonada falhar, o vídeo não sai com outra voz.
- Estúdio de voz grava sem os filtros do navegador (cancelamento de eco, supressão de ruído e ganho automático deformavam o timbre) e já prepara o motor de voz ao abrir. Abre o navegador de forma mais confiável no Windows e imprime `VOICE_URL` para o agente repassar.
- **Imagem Full HD de verdade.** A tela é capturada direto do Chromium em 1920x1080 (antes: 1280x720 em VP8 a ~1 Mbps, ampliado pelo zoom) e codificada em H.264 CRF 12. Render final com JPEG 100, CRF 15 e áudio AAC 192k. Prints em dobro de resolução.
- **Mais rápido.** Narração e gravação rodam ao mesmo tempo; as cenas do edge-tts são geradas em paralelo. Fora do caminho: teste de fumaça na primeira execução, instalação de sub-skills, typecheck a cada vídeo, download do FFmpeg de gravação do Playwright e o teste de gravação no doctor. O SKILL.md acha os critérios de aceite sem varrer o repositório.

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
