"""Quatro jeitos de dividir o computador entre falar e conferir 20 frases com a voz clonada leve."""
import json, os, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI.parent / "skills/feature-video/studio/scripts"))
import voice_clone as vc
vc.offline(); vc.low_priority()
from speech_text import errors
frases = json.loads((AQUI / "frases.json").read_text(encoding="utf-8"))[:20]
voz = vc.voice_prompt("leve"); vc.asr()
def vizinho():
    try: c = [int(x) for x in open("/proc/stat").readline().split()[1:]]; return c[7], sum(c)
    except Exception: return 0, 1
def mede(nome, f):
    a, t = vizinho(), time.time(); erradas = f(); b = vizinho()
    print(f"PERFIL {nome}: {time.time() - t:.0f}s, {erradas} erradas, tomado por vizinhos {100 * (b[0] - a[0]) / max(1, b[1] - a[1]):.0f}%", flush=True)
def roda(falantes, juntos):
    def f():
        with ThreadPoolExecutor(falantes) as p:
            falas = p.map(lambda j: (j, vc.synth(j["say"], voz, 0)), frases)
            if not juntos: falas = list(falas)
            return sum(errors(j["text"], "".join(w.word for w in ws).strip()) > 1 for j, _, ws in vc.hear(iter(falas)))
    return f
for volta in range(2):
    mede("1 falando, conferindo junto (como está)", roda(1, True))
    mede("2 falando, conferindo junto", roda(2, True))
    mede("2 falando, conferindo depois", roda(2, False))
    mede("4 falando, conferindo depois", roda(4, False))
os._exit(0)
