---
version: 1
slug: "skills-feature-video-studio-src-frames-ts"
primary_target: "skills/feature-video/studio/src/frames.ts"
related_targets: ["skills/feature-video/studio/scripts/evidence.ts"]
---

# Quadros do vídeo de evidência

Modo do visitante: Read. Quem assiste (PO, QA, liderança, auditoria) quer entender e aprovar critério por critério, muitas vezes com o vídeo reduzido à metade.

Escopo: tudo que `src/frames.ts` desenha (abertura, cartão de critério, tela de demonstração, encerramento) e a galeria `out/prints/index.html`.

Conteúdo real: textos do roteiro, tela gravada do sistema, endereço, data e versão. Nada é inventado.

Restrições: 1920x1080, estados estáticos desenhados no Chromium e montados com FFmpeg, sem zoom, cortes secos, fonte embutida, de 1 a mais de 12 critérios, nenhum texto cortado, nenhum texto com menos de 26 px (24 na lista final acima de 12 critérios).

## Direction contract

THESIS: o quadro é um cartão de embarque; o corpo mostra o sistema ou o que a voz lê, e o canhoto diz o tempo todo qual critério está sendo provado. Recusa a gravação de tela centralizada numa moldura escura com legenda flutuante.

OWN-WORLD: fundo profundo tirado do matiz da marca (petróleo na falta dela), papel quase sem cor, um único amarelo, no numeral, no contorno do alvo e da prova e na onda do clique, picote de furos entre o corpo e o canhoto, Hanken Grotesk em poucos pesos, numeral gigante, casas numeradas que viram marcas.

STORY: a pessoa lê o que mudou e por quê, ouve o nome do critério, vê cada passo feito no sistema e o contorno em volta da linha que prova, e termina com todos os critérios marcados e o canhoto destacado do cartão. Uma tira sob a legenda traz o endereço da página, o passo e os avisos do momento (tecla apertada, espera encurtada, janela do navegador redesenhada), para nada disso cobrir o sistema gravado.

FIRST VIEWPORT: faixa escura de 450 px com o título em até 116 px; embaixo, campos Antes, Agora e Objetivo impressos quando a voz chega em cada um; à direita, canhoto de 320 px com o total de critérios. Nada no canhoto muda de lugar entre um corte e outro.

FORM: cartão de embarque com canhoto, posição 7 de 7 na lista ordenada. seed:7d91f82cbe3f42f4

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Decisões em aberto

A página de decisão foi servida e segue sem resposta; a construção usa a direção sorteada.

O destaque é só contorno. Um preenchimento amarelo mudaria a cor da própria evidência.
