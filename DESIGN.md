---
name: feature-video
description: O quadro do vídeo de evidência é um cartão de embarque em volta do sistema gravado.
colors:
  cor: "#0E6F7C"
  fundo: "oklch(0.31 0.068 209.46)"
  fosso: "oklch(0.215 0.045 209.46)"
  realce: "oklch(0.62 0.08 209.46)"
  claro: "oklch(0.87 0.055 209.46)"
  linha: "oklch(0.87 0.03 209.46)"
  papel: "oklch(0.982 0.006 209.46)"
  tinta: "oklch(0.2 0.03 209.46)"
  meia: "oklch(0.43 0.05 209.46)"
  marca: "#FFC83D"
  branco: "#FFFFFF"
typography:
  numeral:
    fontFamily: "Hanken Grotesk Variable, sans-serif"
    fontSize: "560px"
    fontWeight: 780
    lineHeight: 0.74
    letterSpacing: "-0.04em"
    fontFeature: "tnum"
  numeral-canhoto:
    fontFamily: "Hanken Grotesk Variable, sans-serif"
    fontSize: "168px"
    fontWeight: 760
    lineHeight: 0.86
    letterSpacing: "-0.04em"
    fontFeature: "tnum"
  display:
    fontFamily: "Hanken Grotesk Variable, sans-serif"
    fontSize: "116px"
    fontWeight: 760
    lineHeight: 1
    letterSpacing: "-0.034em"
  headline:
    fontFamily: "Hanken Grotesk Variable, sans-serif"
    fontSize: "98px"
    fontWeight: 740
    lineHeight: 1.03
    letterSpacing: "-0.03em"
  body-destaque:
    fontFamily: "Hanken Grotesk Variable, sans-serif"
    fontSize: "46px"
    fontWeight: 480
    lineHeight: 1.34
  legenda:
    fontFamily: "Hanken Grotesk Variable, sans-serif"
    fontSize: "42px"
    fontWeight: 560
    lineHeight: 1.2
    letterSpacing: "-0.006em"
  body:
    fontFamily: "Hanken Grotesk Variable, sans-serif"
    fontSize: "38px"
    fontWeight: 470
    lineHeight: 1.3
  title:
    fontFamily: "Hanken Grotesk Variable, sans-serif"
    fontSize: "30px"
    fontWeight: 700
    lineHeight: 1.2
  label:
    fontFamily: "Hanken Grotesk Variable, sans-serif"
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.24
    fontFeature: "tnum"
rounded:
  casa: "7px"
  contorno: "10px"
  print: "6px"
  marcador: "0.2em"
spacing:
  casas: "9px"
  nomes: "18px"
  tira: "28px"
  canhoto: "42px"
  legenda: "64px"
  corpo: "96px"
components:
  canhoto:
    backgroundColor: "{colors.fundo}"
    textColor: "{colors.branco}"
    typography: "{typography.label}"
    width: "320px"
    height: "1080px"
    padding: "40px 26px 38px 42px"
  faixa:
    backgroundColor: "{colors.fundo}"
    textColor: "{colors.branco}"
    width: "1600px"
    padding: "64px 96px 60px"
  corpo:
    backgroundColor: "{colors.papel}"
    textColor: "{colors.tinta}"
    width: "1600px"
    height: "1080px"
  legenda:
    backgroundColor: "{colors.fosso}"
    textColor: "{colors.branco}"
    typography: "{typography.legenda}"
    width: "1600px"
    height: "180px"
    padding: "0 64px"
  tira:
    backgroundColor: "{colors.fundo}"
    textColor: "{colors.claro}"
    typography: "{typography.label}"
    height: "50px"
    padding: "0 56px 0 64px"
  aviso:
    backgroundColor: "{colors.claro}"
    textColor: "{colors.fundo}"
    typography: "{typography.label}"
    rounded: "{rounded.casa}"
    padding: "0 14px"
  casa:
    textColor: "{colors.claro}"
    typography: "{typography.label}"
    rounded: "{rounded.casa}"
  casa-atual:
    backgroundColor: "{colors.branco}"
    textColor: "{colors.fundo}"
    rounded: "{rounded.casa}"
  casa-feita:
    backgroundColor: "{colors.claro}"
    textColor: "{colors.fundo}"
    rounded: "{rounded.casa}"
  marcador-lista:
    backgroundColor: "{colors.fundo}"
    textColor: "{colors.branco}"
    rounded: "{rounded.marcador}"
    size: "1.36em"
  contorno:
    rounded: "{rounded.contorno}"
---

# Design System: feature-video

## Overview

**Creative North Star: "O cartão de embarque"**

O quadro de 1920x1080 é um cartão de embarque. O corpo, com 1600 px de largura, mostra o que a voz lê ou o sistema gravado. O canhoto, com 320 px à direita, fica o vídeo inteiro e diz qual critério está sendo provado. Entre os dois há um picote de furos, e no encerramento o canhoto sai destacado.

O sistema gravado é o protagonista e pode ter qualquer aparência. Por isso o quadro usa um só matiz, tirado da cor da empresa (petróleo na falta dela), papel quase sem cor e um único amarelo. Quem assiste costuma ver o vídeo pela metade do tamanho: a letra é grande, o peso é firme e nada depende de detalhe fino.

A galeria de provas (`prints/index.html`) usa as mesmas cores, a mesma fonte e o mesmo picote, agora na horizontal, numa página que rola.

**Key Characteristics:**
- Corpo e canhoto separados por picote.
- Um matiz da marca, com claridade fixa em cada papel de cor.
- Numeral gigante e casas numeradas que viram marcas.
- Superfícies planas, cortes secos, nenhum zoom.
- Nada de texto escondido: o que não cabe encolhe até um piso.

## Colors

Uma paleta calculada em OKLCH a partir de uma cor só (`--cor`, padrão `#0E6F7C`), mais um amarelo fixo. O quadro aproveita o matiz e limita o croma, então claro e escuro têm sempre o mesmo contraste.

Fórmula: `oklch(from var(--cor) L min(c, teto) h)`. Com a cor padrão (matiz 209,46 e croma 0,0826), todos os tetos valem. Uma marca com croma menor que o teto mantém o próprio croma.

| Token | L | Teto de croma | Valor padrão em sRGB |
| --- | --- | --- | --- |
| fundo | 0,31 | 0,068 | #003943 |
| fosso | 0,215 | 0,045 | #001F25 |
| realce | 0,62 | 0,08 | #4393A0 |
| claro | 0,87 | 0,055 | #ABDFE8 |
| linha | 0,87 | 0,03 | #BFDADF |
| papel | 0,982 | 0,006 | #F5FAFB |
| tinta | 0,2 | 0,03 | #031A1D |
| meia | 0,43 | 0,05 | #2B575F |

### Primary
- **Fundo da marca** (fundo): canhoto, faixa dos cartões, tira de baixo, topo da galeria, número e marcador sobre o papel.
- **Fosso** (fosso): o campo da legenda, um degrau abaixo do fundo.

### Secondary
- **Claro** (claro): rótulos e textos de apoio sobre o fundo, casas feitas, avisos da tira.
- **Realce** (realce): só a borda das casas que ainda não chegaram.

### Tertiary
- **Amarelo de marcar** (marca): o numeral gigante do cartão de critério, o contorno do alvo e da prova e a onda do clique. Na galeria, também o contorno de foco do teclado. Não muda com a marca.

### Neutral
- **Papel** (papel): corpo dos cartões, furos do picote, fundo da galeria.
- **Tinta** (tinta): texto sobre o papel.
- **Meia tinta** (meia): rótulos Antes, Agora e Objetivo, a seta entre eles e o texto de apoio da galeria.
- **Linha** (linha): a divisória acima do Objetivo e entre as seções da galeria. A borda das imagens da galeria é um passo mais escura (L 0,82).
- **Branco** (branco): títulos e textos principais sobre o fundo, casa do critério em cena.

### Named Rules
**A regra do matiz emprestado.** A marca de quem gera o vídeo entra só como matiz. Claridade e teto de croma são do quadro.

**A regra do amarelo único.** O amarelo aponta: qual critério é, onde clicar, o que prova. Ele não vira fundo, texto corrido nem enfeite.

## Typography

**Display Font:** Hanken Grotesk Variable (com sans-serif)
**Body Font:** Hanken Grotesk Variable (com sans-serif)

**Character:** Uma família só, embutida em WOFF2 (licença em `studio/assets`), com algarismos tabulares. A hierarquia vem do tamanho e de poucos pesos: perto de 750 nos títulos, perto de 600 no que precisa saltar, perto de 470 no texto corrido.

### Hierarchy
- **Numeral** (780, 560px, 0.74): número do critério no cartão. Com dois dígitos, 440px; com três, 300px.
- **Numeral do canhoto** (760, 168px, 0.86): o número do critério ou o total, com piso de 110px.
- **Display** (760, 116px, 1): título da abertura, piso de 60px. O título do encerramento usa 124px, ou 92px na lista cheia.
- **Headline** (740, 98px, 1.03): nome do critério no cartão, piso de 52px.
- **Body destaque** (480, 46px, 1.34): motivo do critério, piso de 32px, até 1390px de largura.
- **Legenda** (560, 42px, 1.2): a frase em cena, piso de 32px, no máximo 118px de altura.
- **Body** (470, 38px, 1.3): Antes, Agora e Objetivo (os dois últimos em 600), piso de 27px.
- **Title** (700, 30px, 1.2): rótulos dos campos. No canhoto, o rótulo e o nome do critério usam 28px.
- **Label** (600, 26px, 1.24): canhoto, casas e tira. É o menor texto do quadro.

A lista do encerramento parte de 56px (até 5 critérios), 42px (até 12) ou 34px (mais que isso), em 560, e encolhe até 24px.

A galeria é lida na tela, não no vídeo, e tem escala própria: texto de 18px com entrelinha 1.5, título `clamp(34px, 5vw, 64px)`, nome do critério `clamp(24px, 3vw, 34px)` e legenda de imagem secundária em 16px.

### Named Rules
**A regra da meia tela.** Nenhum texto do quadro tem menos de 26px. Há duas exceções, que descem a 24px: a lista do encerramento, quando há muitos critérios, e o texto do canhoto com uma palavra comprida demais para a coluna, porque uma palavra nunca é partida. As janelas do navegador redesenhadas seguem os tamanhos do próprio navegador, ampliados em 1,25.

**A regra de nada cortado.** Texto do roteiro que não cabe encolhe até o piso. O endereço da tira não encolhe: perde o miolo. Se o canhoto ainda assim não couber, sai o título da feature, que a abertura já mostrou. Se nem assim couber, a geração para com erro.

## Layout

O quadro tem 1920x1080 e posições fixas. O sistema gravado ocupa 1600x900 no canto superior esquerdo (viewport de 1280x720 a 1,25, sem redimensionar). A legenda ocupa 1600x180 logo abaixo, dividida em frase e tira de 50px. O canhoto ocupa 320x1080 à direita. Nos cartões, o corpo toma os 1600x1080.

Cada cartão é uma faixa escura no alto e papel embaixo, com margem lateral de 96px. A altura da faixa muda com o papel do cartão: 450px na abertura, 630px no critério, 390px no encerramento (210px na lista cheia).

A abertura põe Antes e Agora em duas colunas iguais, com a seta numa coluna de 92px, e o Objetivo na largura toda, abaixo da linha. A lista do encerramento tem uma coluna até 5 critérios, duas até 12 e três acima disso, e preenche de cima para baixo.

No canhoto, o topo (empresa e feature), o meio (número, casas e nome) e o rodapé (data e versão) se espalham pela altura. Nada muda de lugar entre um corte e outro. As casas se organizam em 4 a 7 colunas, com linhas de tamanho parecido; acima de 20 critérios perdem o número e acima de 42 somem.

A galeria centraliza uma coluna de 1200px, com margem mínima de 20px. Os três campos do topo quebram em colunas de no mínimo 300px.

## Elevation & Depth

O quadro é plano. A profundidade vem de tons do mesmo matiz (papel, fundo, fosso) e do picote, sem sombra em cartão, canhoto ou legenda.

Sombra só existe onde algo fica por cima do sistema gravado, para se separar de qualquer cor que ele tenha.

### Shadow Vocabulary
- **Contorno de alvo e prova** (`box-shadow: 0 0 0 5px #FFC83D, 0 0 0 7px rgba(20,24,28,.62), inset 0 0 0 1.5px rgba(20,24,28,.5)`): anel amarelo com fio escuro por fora e por dentro. O miolo fica transparente.
- **Ponteiro** (`filter: drop-shadow(0 1.5px 1.5px rgba(0,0,0,.32))`): o mouse desenhado pelo vídeo.
- **Janelas redesenhadas**: a lista, o aviso de download e a caixa de diálogo têm a sombra suave que o navegador teria.

### Named Rules
**A regra da evidência intocada.** Sobre o sistema gravado entram só o ponteiro, o contorno e a janela do navegador redesenhada. Ele nunca é tingido, ampliado nem tapado por outra coisa, e a tira avisa quando há uma reprodução em cena.

## Shapes

Os blocos grandes são retos e encostam uns nos outros. O picote é a forma que assina o conjunto: furos redondos de 16px, na cor do papel, a cada 30px. No canhoto destacado, o furo mostra o papel dos dois lados do rasgo. Na galeria, os furos correm na horizontal sob o topo.

Peças pequenas têm cantos levemente arredondados: casas e avisos (7px), contorno (10px), imagens da galeria (6px), marcador da lista (0.2em). Os ícones são traços SVG de pontas redondas: a marca de feito, a seta e a seta de download.

## Components

### Canhoto
Fundo da marca, texto em 26px, respiro de 42px do lado do picote. Traz o nome da empresa (quando há), o título da feature em claro, o rótulo (Neste vídeo, Critério ou Comprovados), o numeral branco, as casas, o nome do critério em cena e a data e versão da gravação.

### Casas de critério
- **A fazer:** borda interna de 2px em realce, número em claro.
- **Em cena:** fundo branco, número no fundo da marca.
- **Feita:** fundo claro com a marca de feito.

### Faixa e corpo
A faixa carrega o título em branco. No cartão de critério, o numeral amarelo fica à esquerda, alinhado pela base com o nome, separados por 64px. O texto embaixo aparece de cima para baixo em 12 quadros, quando a voz chega nele.

### Legenda e tira
A frase fica no campo fosso, centrada na altura. A tira traz o endereço da página, os avisos do momento e o passo, numa linha só. O endereço vai inteiro. Só quando o texto medido passa do espaço que sobra ao lado dos avisos e do passo, o miolo sai e entram reticências. Podem aparecer dois avisos juntos.

### Aviso
Etiqueta clara na tira. Uma diz a tecla apertada ou a duração da espera encurtada. Outra, que pode vir junto, diz que a janela do navegador em cena é uma reprodução.

### Lista do encerramento
Marcador quadrado com borda no fundo da marca, que se preenche um a um, a cada 3 quadros. O número vai em 760 e o nome em 560.

### Contorno e ponteiro
O contorno tem folga de 7px no alvo e de 5px na prova (2px quando a prova é uma linha só) e surge em 3 quadros. O ponteiro percorre uma curva leve que desacelera. O clique solta uma onda amarela de 8 quadros.

### Janelas do navegador
Lista de `<select>`, diálogo e aviso de download são desenhados com os dados reais, na aparência e na fonte de sistema do navegador. Elas imitam o navegador e não fazem parte da identidade do quadro.

### Galeria de provas
Topo no fundo da marca com título, resumo, Antes, Agora, Objetivo e o índice dos critérios. Cada critério tem número grande, nome, motivo e os quadros do vídeo com a frase, o instante e o endereço. O foco do teclado tem contorno amarelo de 3px.

## Do's and Don'ts

### Do:
- **Do** calcular toda cor do quadro a partir de `--cor`, com a claridade e o teto de croma da tabela.
- **Do** manter canhoto, casas e nome no mesmo lugar entre um corte e outro.
- **Do** dar a todo texto variável um piso de tamanho e deixá-lo encolher em vez de cortar.
- **Do** avisar na tira sempre que uma janela do navegador for redesenhada.
- **Do** separar com picote o que é do sistema ou da voz do que é o canhoto.

### Don't:
- **Don't** usar texto abaixo de 26px no quadro, salvo os 24px da lista do encerramento e do canhoto com palavra comprida.
- **Don't** usar o amarelo `#FFC83D` fora do numeral gigante, do contorno de alvo e prova, da onda do clique e do foco da galeria.
- **Don't** tingir, ampliar ou cobrir o sistema gravado. O destaque é só contorno.
- **Don't** aplicar zoom nem transição entre capítulos: os cortes são secos.
- **Don't** inventar marca quando o roteiro não traz nome nem cor.
- **Don't** depender de fonte instalada ou de internet na hora de montar.
