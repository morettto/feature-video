"""Checagem rapida do alinhamento legenda x voz (python scripts/test_align.py, sem dependencias)."""
import importlib.util
import sys
import types
from pathlib import Path

sys.modules.setdefault("edge_tts", types.SimpleNamespace(Communicate=object))
spec = importlib.util.spec_from_file_location("g", Path(__file__).with_name("generate_tts.py"))
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)

heard = [{"word": w, "startMs": i * 400.0, "endMs": i * 400 + 350.0}
         for i, w in enumerate(["Primeiro,", "com", "um", "email", "inválido,", "o", "envio", "é", "bloqueado."])]
out = g.align_measured(heard, "Primeiro, com um e-mail inválido, o envio é bloqueado e a mensagem aparece.")
assert [w["word"] for w in out][:5] == ["Primeiro,", "com", "um", "e-mail", "inválido,"], out  # texto do roteiro, com acento
assert out[3]["startMs"] == 1200.0  # "e-mail" pega o tempo medido de "email"
assert all(a["startMs"] <= b["startMs"] for a, b in zip(out, out[1:]))  # tempos crescentes
assert len(out) == 13  # nenhuma palavra do roteiro some da legenda

# numeros: o modelo de voz recebe por extenso e a conferencia nao aceita numero trocado
sys.path.insert(0, str(Path(__file__).parent))
import voice_clone as v  # noqa: E402

for raw, want in {
    "368 registros": "trezentos e sessenta e oito registros",
    "1368 inscrições": "mil trezentas e sessenta e oito inscrições",
    "60 ou 70 itens": "sessenta ou setenta itens",
    "1.250 dias": "mil duzentos e cinquenta dias",
    "R$ 1.250,90": "mil duzentos e cinquenta reais e noventa centavos",
    "R$ 2 milhões": "dois milhões de reais",
    "2,5%": "dois vírgula cinco por cento",
    "12/05/2026": "doze de maio de dois mil e vinte e seis",
    "às 14:30": "às catorze horas e trinta minutos",
    "123.456.789-09": "um dois três, quatro cinco seis, sete oito nove, zero nove",
    "2ª via": "segunda via",
    "CA-01": "CA zero um",
    "1 tela e 2 abas": "uma tela e duas abas",
    "sem número": "sem número",
}.items():
    assert v.spoken(raw) == want, (raw, v.spoken(raw))
assert v.mismatch("O total é 1368.", "O total é 1.368.") == 0
assert v.mismatch("Mostra 21 linhas em um aviso.", "Mostra vinte e uma linhas em 1 aviso.") < v.MAX_CER
long = "O sistema passa a mostrar corretamente o total de 368 inscrições ativas na listagem de contribuintes do município."
assert v.mismatch(long, long.replace("368", "308")) > v.MAX_CER
assert v.mismatch(long.replace("368", "60"), long.replace("368", "70")) > v.MAX_CER
print("ok")
