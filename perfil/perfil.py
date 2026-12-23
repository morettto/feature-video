"""Onde vai o tempo da voz clonada leve neste computador: cada peça sozinha, as duas juntas e a fala de verdade."""
import collections, json, os, sys, threading, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI.parent / "skills/feature-video/studio/scripts"))
import voice_clone as vc, pocket_onnx as po
vc.offline()
import onnxruntime as ort
from faster_whisper import WhisperModel
frases = json.loads((AQUI / "frases.json").read_text(encoding="utf-8"))
print("threads", os.cpu_count(), "| falas ao mesmo tempo", vc.SPEAKERS, "| onnxruntime", ort.__version__, flush=True)
def marca(nome, f):
    t, c = time.time(), time.process_time(); r = f(); d = time.time() - t
    print(f"PERFIL {nome}: {d:.1f}s, {(time.process_time() - c) / d:.1f} núcleos", flush=True); return r
voz = marca("carregar a voz", lambda: vc.voice_prompt("leve"))
texto = [j["say"] for j in frases[1:9]]
falar = lambda: [vc.synth(t, voz, 0) for t in texto]
audio = marca("8 frases, sozinho", falar)
som = np.concatenate([x for y in audio for x in (y, np.zeros(12000, np.float32))])
print(f"  {len(som) / vc.SR:.0f}s de som", flush=True)
janela = som[: 28 * vc.SR]
for n in (1, 2, 4):
    vc._asr = WhisperModel(str(vc.ASR_DIR), device="cpu", compute_type="int8", cpu_threads=n)
    vc.transcribe(janela[: vc.SR], vc.SR)
    marca(f"Whisper com {n} threads, 28s de som", lambda: vc.transcribe(janela, vc.SR, words=True))
    marca(f"Whisper com {n} threads, 3s de som", lambda: vc.transcribe(janela[: 3 * vc.SR], vc.SR, words=True))
vc._asr = None; vc.asr(); vc.transcribe(janela[: vc.SR], vc.SR)
def juntos():
    with ThreadPoolExecutor(1) as p:
        f = p.submit(lambda: marca("8 frases, com o Whisper ao lado", falar))
        while not f.done(): marca("Whisper, com a voz ao lado", lambda: vc.transcribe(janela, vc.SR, words=True))
marca("os dois juntos", juntos)
gasto, vezes, trava = collections.Counter(), collections.Counter(), threading.Lock()
def medir(dono, nome):
    f = getattr(dono, nome)
    def novo(*a, **k):
        t = time.time(); r = f(*a, **k)
        with trava: gasto[nome] += time.time() - t; vezes[nome] += 1
        return r
    setattr(dono, nome, novo)
medir(po.PocketOnnx, "_latents"); medir(po.PocketOnnx, "_decode"); medir(vc, "transcribe")
jobs = [{**j, "dst": str(AQUI / f"fala-{i}.wav")} for i, j in enumerate(frases[1:21])]
(AQUI / "jobs.json").write_text(json.dumps(jobs, ensure_ascii=False), encoding="utf-8")
def fim(codigo): print("PERFIL 20 frases, como na skill:", {k: (round(gasto[k], 1), vezes[k]) for k in gasto}, "código", codigo, flush=True); os._exit(0)
vc.leave = fim
marca("20 frases, como na skill", lambda: vc.cmd_speak("leve", str(AQUI / "jobs.json"))); fim(0)
