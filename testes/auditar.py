#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
auditar.py - assiste ao MP4 pronto e confere som e imagem, sem confiar em nada que o motor disse.

  voz       cada frase do roteiro foi dita, com os números certos (transcrição do som do próprio MP4)
  ritmo     nenhum silêncio longo, nem dentro da frase nem entre elas, e nenhum número quebrado por uma pausa
  volume    todas as frases na mesma altura, sem estourar
  imagem    30 quadros por segundo, som e imagem do mesmo tamanho, nenhuma piscada

Uso (com o Python da voz clonada, que tem o Whisper):
  ~/.feature-video/voice-v3/Scripts/python.exe testes/auditar.py <pasta .feature-video-studio>
"""
import difflib
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "skills" / "feature-video" / "studio" / "scripts"))
sys.stdout.reconfigure(encoding="utf-8")
import voice_clone as voice  # noqa: E402
from speech_text import canonical, errors, fold, spoken  # noqa: E402

HZ, FPS, W, H = 16000, 30, 160, 90
studio = Path(sys.argv[1]).resolve()
manifest = json.loads((studio / "tmp" / "manifest.json").read_text(encoding="utf-8"))
script = json.loads((studio / "tmp" / "falas.json").read_text(encoding="utf-8"))
names = [*script.get("names", []), *script.get("pronounce", {})]
text = {x["id"]: canonical(x["text"], script.get("locale") or "pt-BR") for x in script["lines"]}
mp4 = studio / manifest["out"] / f"{Path(manifest['out']).name}.mp4"
ffmpeg = next((studio / ".venv").rglob("ffmpeg-*"))
problems: list[str] = []


def decode(*args: str) -> bytes:
    return subprocess.run([str(ffmpeg), "-v", "error", "-i", str(mp4), *args, "pipe:1"], stdout=subprocess.PIPE, check=True).stdout


clock = lambda s: f"{int(s // 60)}:{s % 60:04.1f}"
sound = np.frombuffer(decode("-ac", "1", "-ar", str(HZ), "-f", "f32le"), dtype=np.float32)
spans, base = [], 0
for c in manifest["chapters"]:
    spans += [(s["line"], (base + s["at"]) / FPS) for s in c["speech"]]
    base += c["frames"]

# ---- ritmo e volume
hop = HZ // 100
rms = np.sqrt(np.mean(sound[: len(sound) // hop * hop].reshape(-1, hop) ** 2, axis=1) + 1e-12)
loud = 20 * np.log10(rms) > -45
edges = np.flatnonzero(np.diff(np.concatenate([[0], loud.view(np.int8), [0]])))
talk = list(zip(edges[::2] / 100, edges[1::2] / 100))
starts = np.array([t for _, t in spans])
gaps = [(a[1], b[0]) for a, b in zip(talk, talk[1:])]
between = [g for g in gaps if np.any((starts > g[0] - 0.05) & (starts < g[1] + 0.05))]
inside = [g for g in gaps if g not in between]
for name, found, limit in (("entre frases", between, 2.0), ("dentro da frase", inside, 0.55)):
    worst = max(found, key=lambda g: g[1] - g[0])
    print(f"[ritmo] {name}: {len(found)} pausas, a maior com {worst[1] - worst[0]:.2f}s em {clock(worst[0])}")
    problems += [f"silêncio de {b - a:.2f}s {name} em {clock(a)}" for a, b in found if b - a > limit]
said = json.loads((studio / "tmp" / "audio" / "falas.json").read_text(encoding="utf-8"))["lines"]
ends = [t for _, t in spans[1:]] + [len(sound) / HZ]
pace = [said[line]["letters"] / (max(b for a, b in talk if t - 0.05 <= a < end - 0.05) - t) for (line, t), end in zip(spans, ends)]
print(f"[ritmo] a voz fala entre {min(pace):.0f} e {max(pace):.0f} letras por segundo")
problems += [f"{line}: fala corrida, {x:.0f} letras por segundo" for (line, _), x in zip(spans, pace) if x > 21]
level = [20 * np.log10(np.sqrt(np.mean(np.square(x[np.abs(x) > 0.01]))) + 1e-9) for _, t in spans if len(x := sound[int(t * HZ) : int((t + 1.2) * HZ)])]
print(f"[volume] frases entre {min(level):.1f} e {max(level):.1f} dB, pico {np.abs(sound).max():.2f}")
if max(level) - min(level) > 6 or np.abs(sound).max() > 0.99:
    problems.append("volume desigual ou estourado")

# ---- imagem
raw = np.frombuffer(decode("-vf", f"scale={W}:{H}:flags=area,format=gray", "-f", "rawvideo"), dtype=np.uint8).reshape(-1, H, W)
if len(raw) != base or abs(len(sound) / HZ - base / FPS) > 0.05:
    problems.append(f"tamanhos: {len(raw)} quadros e {len(sound) / HZ:.2f}s de som, esperado {base} e {base / FPS:.2f}s")
app = raw[:, : H * 5 // 6, : W * 5 // 6].astype(np.int16)  # só o app: na faixa e no canhoto a troca de texto é esperada
apart = lambda a, b: float(np.mean(np.abs(app[a] - app[b]) > 12))
step = np.array([0.0] + [apart(i - 1, i) for i in range(1, len(app))])
for i in np.flatnonzero(step > 0.08):
    for k in range(1, 6):
        if i + k < len(app) and step[i + k] > 0.08 and apart(i - 1, i + k) < 0.01:
            problems.append(f"piscada em {clock(i / FPS)}")
            break
print(f"[imagem] {len(raw)} quadros, {int(np.sum(step > 0.08))} trocas de tela")

# ---- voz
from faster_whisper import BatchedInferencePipeline  # noqa: E402

segments, _ = BatchedInferencePipeline(model=voice.asr()).transcribe(sound, language="pt", beam_size=5, word_timestamps=True, batch_size=4)
timed = [w for s in segments for w in s.words or []]
split = voice.number_pause(sound, HZ, timed)
print(f"[ritmo] no meio de um número: a maior pausa tem {split:.2f}s")
if split > 0.15:
    problems.append(f"número quebrado por uma pausa de {split:.2f}s")
heard_words: list[str] = []
for w in (w.word for w in timed):
    if fold(w) or not heard_words:
        heard_words.append(w)
    else:
        heard_words[-1] += w  # "$" e pontuação que vêm soltos
# de que frase é cada palavra ouvida: pelo texto, porque o tempo que o Whisper dá para a primeira palavra adianta
ref = [(i, fold(w)) for i, (line, _) in enumerate(spans) for w in text[line].split() if fold(w)]
said = [""] * len(spans)
for _, i1, i2, j1, j2 in difflib.SequenceMatcher(None, [w for _, w in ref], [fold(w) for w in heard_words], autojunk=False).get_opcodes():
    for j in range(j1, j2):
        said[ref[i1 + (j - j1) * (i2 - i1) // (j2 - j1) if i2 > i1 else max(0, i1 - 1)][0]] += heard_words[j]
wrong = 0
for (line, t), end, heard in zip(spans, ends, map(str.strip, said)):
    n = errors(text[line], heard, names)
    if n > 1:  # no meio do vídeo o reconhecedor escreve "40 e 8217" para um "48217" bem falado: ouve a frase de novo, sozinha
        alone = "".join(w.word for w in voice.transcribe(sound[int(max(0, t - 0.1) * HZ) : int((end - 0.1) * HZ)], HZ, words=True)).strip()
        n, heard = min((n, heard), (errors(text[line], alone, names), alone))
    if n > 1:
        wrong += 1
        print(f"  {'NÚMERO' if n > 99 else f'{n} letras':>9}  {line}\n             roteiro: {text[line]}\n             ouvido:  {heard}")
    if n > 99:
        problems.append(f"número errado na fala de {line}: {heard}")
    elif n > max(6, len(re.sub(r'\W', '', spoken(text[line]))) * 0.15):
        problems.append(f"fala diferente do roteiro em {line}: {heard}")
print(f"[voz] {len(spans)} frases transcritas do MP4, {wrong} com alguma diferença de letra")

print("\n".join(f"  ! {p}" for p in problems) or "[auditar] nenhum problema")
sys.exit(1 if problems else 0)
