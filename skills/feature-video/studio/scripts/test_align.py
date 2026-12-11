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
print("ok")
