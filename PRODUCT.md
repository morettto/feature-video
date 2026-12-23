# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- Quem gera: pessoas desenvolvedoras e QA que terminaram uma feature e precisam entregar a evidência dela. Rodam `/feature-video` dentro de um agente de código, no próprio computador, sem saber editar vídeo.
- Quem assiste: PO, QA, liderança técnica e auditoria. Abrem o MP4 anexado ao item de trabalho, muitas vezes numa janela menor que a tela, e querem confirmar critério por critério que a feature faz o que foi pedido. (Inferido do pedido de quem mantém a skill.)

## Product Purpose

Transformar os critérios de aceite de uma feature em um vídeo narrado em português do Brasil, gravado no sistema real, que prova cada critério na tela. Deu certo quando quem assiste aprova a feature só com o vídeo, sem abrir o sistema nem perguntar nada.

## Positioning

A frase só entra no vídeo se a tela confirma: cada número, nome e resultado dito é procurado na tela gravada naquele instante, e o clique acontece quando a voz diz o nome do alvo.

## Operating Context

- O roteiro é escrito por um agente de código a partir da feature e dos critérios; a pessoa só roda o comando e assiste.
- O vídeo é anexado a item de trabalho, pull request ou conversa. Vai junto um arquivo de legenda e um print de cada prova.
- O sistema gravado é de qualquer empresa e qualquer aparência. O quadro em volta não pode competir com ele nem parecer parte dele.

## Capabilities and Constraints

- Quadro de 1920x1080 a 30 quadros por segundo. O sistema aparece em 1600x900, sem redução em relação ao que foi gravado.
- Capítulos: abertura (título, antes, agora, objetivo), um capítulo por critério (nome e motivo lidos em voz alta, depois a demonstração) e encerramento.
- De 1 a mais de 12 critérios no mesmo vídeo. Títulos de até 90 letras, nomes de critério de até 90, legendas de até 150: nenhum texto pode ser cortado.
- Montagem só com FFmpeg e telas estáticas desenhadas no navegador. Nada pode depender de internet na hora de montar, inclusive fontes.
- Sem zoom na tela gravada e cortes secos entre capítulos (decisões tomadas em versões anteriores).
- Funciona em Windows, Linux e macOS, em computador comum, sem ocupar a máquina toda.
- Vocabulário: critério, passo, prova, roteiro, evidência.

## Brand Commitments

- Nome: `feature-video`.
- O roteiro pode trazer o nome e a cor da empresa de quem gera; sem isso, o vídeo não inventa marca.
- Régua de acabamento: a das grandes empresas de tecnologia. É nível de execução, não aparência a copiar.

## Evidence on Hand

- `testes/app-clinica`: sistema fictício usado para gerar os vídeos de teste. Todos os nomes, empresas e valores são inventados.
- Não existem depoimentos, clientes nem métricas de uso. Nada disso pode ser afirmado.

## Product Principles

1. O que a voz diz está na tela, naquele instante.
2. O sistema real é o protagonista; o quadro em volta só orienta.
3. Quem assiste sabe, em qualquer segundo, qual critério está sendo provado.
4. Erro para a geração; nunca vira defeito no vídeo.
5. Rodar de novo é barato: só o que mudou é refeito.

## Accessibility & Inclusion

- Legenda sempre visível no quadro e em arquivo `.srt`.
- Texto do quadro legível com o vídeo reduzido à metade do tamanho.
