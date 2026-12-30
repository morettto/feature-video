"""Lê em voz alta valores, datas e horas sorteados, no formato brasileiro e no americano, e converte o extenso de volta em
número por outra conta. O que volta tem de ser o que foi escrito. Uso: python testes/valores.py [quantos sorteios]"""
from __future__ import annotations

import random
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "skills/feature-video/studio/scripts"))
from speech_text import spoken  # noqa: E402

VALE = {w: i for i, w in enumerate("zero um dois três quatro cinco seis sete oito nove dez onze doze treze catorze quinze dezesseis dezessete dezoito dezenove".split())}
VALE.update({w: 10 * i for i, w in enumerate("vinte trinta quarenta cinquenta sessenta setenta oitenta noventa".split(), 2)})
VALE.update({w: 100 * i for i, w in enumerate("cento duzentos trezentos quatrocentos quinhentos seiscentos setecentos oitocentos novecentos".split(), 1)})
VALE.update({"uma": 1, "duas": 2, "cem": 100})
MES = "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro".split()
PT, EN = "jan fev mar abr mai jun jul ago set out nov dez".split(), "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


def valor(extenso: str) -> int:
    total = parte = 0
    for w in extenso.split():
        if w in ("mil", "milhão", "milhões"):
            total, parte = (total + (parte or 1) * 1000, 0) if w == "mil" else ((total + parte) * 10**6, 0)
        elif w not in ("e", "de"):
            parte += VALE[w]
    return total + parte


def main(vezes: int) -> None:
    r, n = random.Random(7), 0
    for _ in range(vezes):
        v, c = r.choice([r.randint(2, 99), r.randint(100, 9999), r.randint(10**4, 10**7), r.randint(2, 9 * 10**8)]), r.randint(2, 99)
        us = f"{v:,}"
        br = us.replace(",", ".")
        for texto, app, moeda in ((f"${us}.{c:02d}", "pt-BR", "dólares"), (f"${us}.{c:02d}", "en-US", "dólares"), (f"USD {us}.{c:02d}", "pt-BR", "dólares"), (f"€{us}.{c:02d}", "en-US", "euros"),
                                  (f"R$ {br},{c:02d}", "pt-BR", "reais"), (f"R$ {br},{c:02d}", "en-US", "reais"), (f"{br},{c:02d} EUR", "pt-BR", "euros")):
            inteiro, centavos = spoken(texto, None, app).split(f" {moeda} e ")
            assert (valor(inteiro), valor(centavos.replace(" centavos", ""))) == (v, c), (texto, app, inteiro, centavos)
        assert valor(spoken(us, None, "en-US")) == valor(spoken(br)) == v, v

        d, m, y = r.randint(2, 28), r.randint(1, 12), r.randint(1990, 2039)
        for texto, app in ((f"{m:02d}/{d:02d}/{y}", "en-US"), (f"{m}/{d}/{y}", "en-US"), (f"{EN[m - 1]} {d}, {y}", "pt-BR"), (f"{d} {EN[m - 1]} {y}", "en-US"), (f"{y}-{m:02d}-{d:02d}", "en-US"),
                           (f"{d:02d}/{m:02d}/{y}", "pt-BR"), (f"{d} de {PT[m - 1]}. de {y}", "pt-BR"), (f"{d}/{PT[m - 1]}/{y}", "pt-BR"), (f"{d:02d}.{m:02d}.{y}", "pt-BR"), (f"{d} de {MES[m - 1]} de {y}", "pt-BR")):
            dia, mes, ano = spoken(texto, None, app).split(" de ", 2)
            assert (valor(dia), mes, valor(ano)) == (d, MES[m - 1], y), (texto, app, dia, mes, ano)

        h, mi = r.randint(0, 23), r.randint(2, 59)
        for texto, app in ((f"{h % 12 or 12}:{mi:02d} {'AM' if h < 12 else 'PM'}", "en-US"), (f"{h:02d}:{mi:02d}", "pt-BR"), (f"{h}h{mi:02d}", "pt-BR")):
            hora, minuto = re.split(r" horas? e ", spoken(texto, None, app))
            assert (valor(hora), valor(minuto.replace(" minutos", ""))) == (h, mi), (texto, app, hora, minuto)
        n += 22
    print(f"[valores] {n} leituras conferidas, 0 erradas")


main(int(sys.argv[1]) if len(sys.argv) > 1 else 3000)
