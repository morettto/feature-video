"""
leve.py <voz>: o motor leve fala frases difíceis, e a conferência da própria skill precisa aprovar todas sem insistir.

Começo com palavra fraca, dois-pontos, aspas, parênteses e número: era o que o motor engolia ou trocava. Partindo do zero
ele refazia 15 de cada 40 frases, e um vídeo inteiro podia parar por causa de uma.
"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "skills" / "feature-video" / "studio" / "scripts"
sys.path.insert(0, str(SCRIPTS))
import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
from ctranslate2 import get_supported_compute_types  # noqa: E402
from faster_whisper.transcribe import Word  # noqa: E402
from speech_text import canonical, spoken  # noqa: E402
from voice_clone import ASR_DIR, number_pause  # noqa: E402

FRASES = [
    "Critério 3: Vincular uma operadora pela tela da tabela.",
    "Critério 5: O CPF é obrigatório no cadastro de paciente.",
    "Antes: toda consulta era cobrada pela tabela particular da clínica.",
    "Objetivo: cobrar o valor certo de cada operadora, sem ajuste manual.",
    "Preencho o nome completo, deixo o CPF vazio e clico em Salvar paciente.",
    "No menu Operação, eu abro Cálculo de cobrança.",
    "Os 5 critérios de aceite foram comprovados no sistema em execução.",
    "Abro o menu Ações, escolho Calcular cobrança e confirmo em Calcular.",
    "Clico em OK, e a consulta passa a mostrar a Tabela 215, com o valor de R$ 240,00.",
    "O sistema mostra o aviso “Reembolso enviado” e fecha a janela (sem recarregar a página).",
    "Digito 215 no campo Código e clico em Filtrar.",
    "Em Situação, escolho Recusado, e a lista fica com 2 reembolsos.",
]

# "468" dito "quatrocentos... e sessenta e oito": o reconhecedor escreve certo, e só o som mostra a quebra
tone, hole = np.sin(np.arange(12000) / 9), np.zeros(7200)  # meio segundo de som, 0,3 s de silêncio
half = lambda word, start, end: Word(start=start, end=end, word=word, probability=1.0)
assert abs(number_pause(np.concatenate([tone, hole, tone]), 24000, [half(" 468,", 0, 1.3)]) - 0.3) < 0.03
assert abs(number_pause(np.concatenate([tone, hole, tone]), 24000, [half(" 48", 0, 0.5), half(".217,", 0.8, 1.3)]) - 0.3) < 0.03
assert number_pause(np.concatenate([tone, hole, tone]), 24000, [half(" 468,", 0, 0.82), half(" e", 0.82, 1.3)]) == 0  # vírgula
assert number_pause(np.concatenate([tone, hole, tone]), 24000, [half(" 2026-001", 0, 1.3)]) == 0  # código em grupos

out = Path(os.environ["FV_HOME"]) / "frases"
out.mkdir(parents=True, exist_ok=True)
for old in out.iterdir():
    old.unlink()
jobs = [{"id": str(i), "group": "g", "text": t, "ref": canonical(t), "say": spoken(t), "dst": str(out / f"{i}.wav")} for i, t in enumerate(FRASES)]
(out / "jobs.json").write_text(json.dumps(jobs, ensure_ascii=False), encoding="utf-8")
r = subprocess.run([sys.executable, str(SCRIPTS / "voice_clone.py"), "speak", "--name", sys.argv[1], "--jobs", str(out / "jobs.json")], capture_output=True, encoding="utf-8")
log = r.stdout + r.stderr
print("\n".join(x for x in log.splitlines() if x.startswith("[voz]")))

errors = []
if r.returncode:
    errors.append("a skill não aprovou todas as frases")
else:
    count = int(re.search(r"(\d+) gerações", log)[1])
    if count > len(FRASES) + 4:
        errors.append(f"{count} gerações para {len(FRASES)} frases: o motor voltou a errar o começo das frases")
    for j in jobs:
        words = json.loads(Path(f"{j['dst']}.json").read_text(encoding="utf-8"))["words"]
        edges = [x for w in words for x in (w["startMs"], w["endMs"])]
        if edges != sorted(edges) or edges[0] < 0 or edges[-1] > sf.info(j["dst"]).duration * 1000 + 1:
            errors.append(f"tempo das palavras fora de ordem ou fora do áudio: {j['text']}")
if "int8" in get_supported_compute_types("cpu"):
    sizes = {f.name: f.stat().st_size >> 20 for f in ASR_DIR.glob("model.bin*")}
    if list(sizes) != ["model.bin"] or sizes["model.bin"] > 1000:
        errors.append(f"o Whisper devia estar guardado em int8, com metade do tamanho: {sizes} MB")
for e in errors:
    print(f"FALHOU: {e}")
sys.exit(1 if errors else 0)
