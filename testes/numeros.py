#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
numeros.py - as vozes neurais leem número direito? Fala frases com todo tipo de número, transcreve o áudio e compara
os VALORES. Precisa de internet (edge-tts) e do Whisper da voz clonada.

Uso, um depois do outro (cada motor tem o seu Python):
  <estudio>/.venv/Scripts/python.exe testes/numeros.py falar <pasta>
  ~/.feature-video/voice-v3/Scripts/python.exe testes/numeros.py ouvir <pasta>
"""
import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "skills" / "feature-video" / "studio" / "scripts"))
sys.stdout.reconfigure(encoding="utf-8")
from speech_text import errors, spoken  # noqa: E402

PHRASES = [
    "Na busca, digito 215 no campo Código e clico em Filtrar.",
    "A consulta 48217 passa a usar a tabela 214.",
    "O sistema calcula R$ 1.250,90 de desconto.",
    "O valor cai de R$ 380,00 para R$ 240,00.",
    "A lista traz 1.468 inscrições em 27 páginas.",
    "O desconto de 2,5% aparece no total.",
    "Escolho 20/05/2026 na data do exame.",
    "O turno vai das 22:00 às 06:00.",
    "Informo o CPF 123.456.789-09 e salvo.",
    "O protocolo 2026000457 fica registrado.",
    "Abro a nota fiscal nº 1045, da 2ª via.",
    "O caminhão roda 1.284 km com 350 kg.",
    "A meta é de R$ 2 milhões em 12 meses.",
    "O telefone (11) 99912-3456 aparece no cadastro.",
    "O pedido 501 vira 1 pedido com 21 itens.",
    "A temperatura fica em 36,7 graus.",
    "O CNPJ 12.345.678/0001-95 é validado.",
    "Cada parcela é de R$ 0,75 em 10x.",
    "O plano muda da versão 3.10 para a 4.2.",
    "Restam 200 vagas e 116 inscritos.",
    "As 2 filiais usam a tabela 2 em 1 consulta.",
    "A linha 1 da lista mostra 22 empresas e 1 aviso.",
    "O sistema envia o aviso para ana.souza2@exemplo.com.br em 5 minutos.",
    "A parcela 3/12 vence em 10/12/2026.",
    "O saldo fica em -R$ 50,00 depois do estorno.",
    "O período 01/2026 do contrato 45/2026 fica fechado.",
    "O boleto vence em 30/60/90 dias, ou em 48h.",
    "O câmbio de US$ 100,00 aparece na versão 2.3.1.",
    "A lista mostra 1-20 de 340 registros.",
    "O Anexo IV pede 80 m² e 22 °C.",
    "Preencho o Valor com 1.250,00 e o Desconto com 320,50.",
    "A receita passa de R$ 1,2 mi para R$ 3,4 mi no painel.",
    "O boleto vence em 30 de dez. de 2026, às 15:45.",
    "O relatório vai de jan/26 a dez/26 e soma 12,5 mil acessos.",
    "O litro custa R$ 5,789 na tabela de março.",
    "O total passa para $1,250.90, com 2.5% de desconto.",
    "O plano de $12,500 vence em Dec 30, 2026.",
    "O job termina em 12/30/2026, às 3:45 PM.",
    "O filtro de preço vai de R$ 100-200, no fuso UTC-3.",
    "A cotação de 30.12.2026 é de USD 1,250.90.",
    "A lista mostra 1-10 de 234 pedidos do biênio 2025-2026.",
]
VOICES = ["pt-BR-AntonioNeural", "pt-BR-FranciscaNeural"]
what, folder = sys.argv[1], Path(sys.argv[2]).resolve()

if what == "falar":
    from generate_tts import speak_all_edge

    folder.mkdir(parents=True, exist_ok=True)

    async def speak() -> None:
        await asyncio.gather(*(speak_all_edge([{"text": t, "say": spoken(t), "dst": str(folder / f"{v}{i}.mp3")} for i, t in enumerate(PHRASES)], v) for v in VOICES))

    asyncio.run(speak())
    sys.exit(0)

import numpy as np  # noqa: E402
import voice_clone as voice  # noqa: E402

bad = 0
for v in VOICES:
    window, spans, t = [], [], 0.0
    for i, text in enumerate(PHRASES):
        y = voice.read_wav(folder / f"{v}{i}.mp3", 16000)
        spans.append((text, t, t + len(y) / 16000))
        window += [y, np.zeros(12800, dtype=np.float32)]
        t += len(y) / 16000 + 0.8
    sound = np.concatenate(window)
    words = voice.transcribe(sound, 16000, words=True)
    split = voice.number_pause(sound, 16000, words)
    print(f"[numeros] {v}: a maior pausa no meio de um número tem {split:.2f}s")
    bad += split > 0.15
    for text, a, b in spans:
        heard = "".join(w.word for w in words if a - 0.4 <= (w.start + w.end) / 2 < b + 0.4).strip()
        if errors(text, heard) > 99:
            bad += 1
            print(f"  ! {v}\n      escrito: {text}\n      falado:  {spoken(text)}\n      ouvido:  {heard}")
print(f"[numeros] {len(PHRASES) * len(VOICES)} frases com número, {bad} com defeito")
sys.exit(1 if bad else 0)
