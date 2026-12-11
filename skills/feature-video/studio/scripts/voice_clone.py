#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
voice_clone.py - voz clonada 100% local, leve, gratuita e SEM LOGIN para o /feature-video.

Motor: Pocket TTS (Kyutai, ~100M parametros) em ONNX int8 (exportacao KevinAHM/pocket-tts-onnx,
CC-BY-4.0), rodando com onnxruntime em 2 nucleos de CPU, mais rapido que o tempo real. Fala
portugues direto com a voz da pessoa (timbre, ritmo e entonacao) a partir de 15 a 30 s gravados.

Consistencia: a impressao da voz e calculada UMA vez (voices/<nome>/voice.npy); toda cena usa
a mesma, com semente fixa, uma frase por vez (fim de frase limpo). Nunca troca de motor.

  python voice_clone.py check                    estado em JSON
  python voice_clone.py fetch                    baixa o modelo pt (~165 MB, versao fixa, sha256 conferido)
  python voice_clone.py create --name eu --audio ref.wav --consent "texto"
  python voice_clone.py speak --name eu --jobs jobs.json
  python voice_clone.py remove --name eu
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

if sys.platform == "win32":  # WMI lenta em alguns Windows trava platform.machine() por ~80s
    import platform as _platform

    _platform._wmi = None  # type: ignore[attr-defined]

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

FV_HOME = Path(os.environ.get("FV_HOME") or Path.home() / ".feature-video")
VOICES_DIR = FV_HOME / "voices"
ENGINE = "pocket-onnx"
REPO = "KevinAHM/pocket-tts-onnx"
REVISION = "58a6d00cf13d239b6748cb0769f35c580a8f606c"  # versao fixa: o modelo nunca muda sozinho
BUNDLE = "portuguese"
MODEL_DIR = Path(os.environ.get("FV_POCKET_DIR") or FV_HOME / "models" / f"pocket-onnx-{BUNDLE}-{REVISION[:8]}")
FILES = {
    "bundle.json": "389ab9d942f044a6a71d04e86ba89b100dee21ed91ca9d099b19ac45b122d242",
    "tokenizer.model": "3aa51309c55f114771c156aaeb86f6fc325991364aa3c38af74aecf1cbd0fade",
    "bos_before_voice.npy": "9396378d581d63554cc30f2861e5d5b825650ff3dd3594a9ddc73d18df0973f1",
    "mimi_encoder.onnx": "189d737f150a3d72be0818235c2b42f921cb1ad39107d11bb2e7f605fbdc7bc5",
    "text_conditioner.onnx": "693523a9b8e8853a7130676fd0e8189939255411700f0207664715226a26c409",
    "flow_lm_main_int8.onnx": "119e5ce926cadc273508565143c86a7a9cd86450fa99cad6a37a79ba50f9db02",
    "flow_lm_flow_int8.onnx": "53c50fc75f892687920c316513715bfbefbdb3b7642786e287c7971df53edb26",
    "mimi_decoder_int8.onnx": "691f89f074585c828914cecd5396e30e0e2a14dbfa4890bd1b5806d303daeb4e",
}
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
MIN_REF_SEC = 8.0
GOOD_REF_SEC = 20.0
REF_MAX_SEC = 30.0
SEED = 20260101  # mesma semente em toda cena: mesma voz, mesmo jeito de falar
TEMPERATURE = 0.3  # padrao oficial do Pocket TTS


def log(msg: str) -> None:
    print(f"[voz] {msg}", flush=True)


def fail(msg: str, code: int = 1) -> None:
    print(f"[voz] ERRO: {msg}", file=sys.stderr, flush=True)
    sys.exit(code)


# --------------------------------------------------------------------------- #
# modelo                                                                      #
# --------------------------------------------------------------------------- #

def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def model_ready() -> bool:
    return (MODEL_DIR / ".ok").is_file() and all((MODEL_DIR / n).is_file() for n in FILES)


def cmd_fetch() -> int:
    if model_ready():
        log("modelo de voz ja baixado")
        return 0
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    endpoint = (os.environ.get("HF_ENDPOINT") or "https://huggingface.co").rstrip("/")
    log("baixando o modelo de voz em portugues (~165 MB, so na primeira vez, sem login)...")
    for name, digest in FILES.items():
        dest = MODEL_DIR / name
        if dest.is_file() and sha256(dest) == digest:
            continue
        url = f"{endpoint}/{REPO}/resolve/{REVISION}/onnx/{BUNDLE}/{name}"
        err: Exception | None = None
        for attempt in range(3):
            try:
                tmp = dest.with_suffix(dest.suffix + ".part")
                req = urllib.request.Request(url, headers={"User-Agent": "feature-video-skill"})
                with urllib.request.urlopen(req, timeout=60) as resp, open(tmp, "wb") as fh:
                    while chunk := resp.read(1 << 20):
                        fh.write(chunk)
                if sha256(tmp) != digest:
                    tmp.unlink(missing_ok=True)
                    raise ValueError("arquivo corrompido (sha256 diferente)")
                tmp.replace(dest)
                err = None
                break
            except Exception as exc:
                err = exc
                time.sleep(2 * (attempt + 1))
        if err is not None:
            fail(f"nao consegui baixar {name} ({err}). Sem acesso ao huggingface.co? Defina HF_ENDPOINT para um espelho.")
        log(f"  {name} ok")
    (MODEL_DIR / ".ok").write_text(REVISION, encoding="utf-8")
    log("modelo de voz pronto")
    return 0


def load_engine() -> Any:
    from pocket_onnx import PocketOnnx, default_threads

    if not model_ready():
        fail("modelo de voz nao baixado. Rode: node <skill>/scripts/fv.mjs voice setup", 3)
    return PocketOnnx(MODEL_DIR, temperature=TEMPERATURE, threads=default_threads())


# --------------------------------------------------------------------------- #
# audio (so numpy/scipy)                                                      #
# --------------------------------------------------------------------------- #

def speech_mask(a: Any, sr: int, top_db: float = 35.0) -> tuple[Any, int]:
    import numpy as np

    hop = max(1, int(0.02 * sr))
    n = len(a) // hop
    if n == 0:
        return np.zeros(0, dtype=bool), hop
    db = 20 * np.log10(np.sqrt(np.mean(a[: n * hop].reshape(n, hop) ** 2, axis=1)) + 1e-9)
    return db > db.max() - top_db, hop


def speech_bounds(a: Any, sr: int) -> tuple[float, float]:
    import numpy as np

    mask, hop = speech_mask(a, sr)
    idx = np.flatnonzero(mask)
    if not len(idx):
        return 0.0, len(a) / sr
    return idx[0] * hop / sr, (idx[-1] + 1) * hop / sr


# --------------------------------------------------------------------------- #
# vozes                                                                       #
# --------------------------------------------------------------------------- #

def voice_dir(name: str) -> Path:
    return VOICES_DIR / name


def list_voices() -> list[dict[str, Any]]:
    if not VOICES_DIR.is_dir():
        return []
    out = []
    for d in sorted(VOICES_DIR.iterdir()):
        prof = d / "profile.json"
        if d.is_dir() and prof.is_file() and (d / "reference.wav").is_file():
            try:
                out.append(json.loads(prof.read_text(encoding="utf-8")))
            except Exception:
                pass
    return out


def reference_audio(engine: Any, wav: Path) -> Any:
    """Referencia limpa: comeca na primeira palavra, ate 30 s, volume normalizado."""
    import numpy as np

    a = engine.load_wav(wav)
    mask, hop = speech_mask(a, engine.sample_rate)
    idx = np.flatnonzero(mask)
    if not len(idx):
        fail("a gravacao esta muda. Confira o microfone e grave de novo.")
    start = max(0, idx[0] * hop - int(0.1 * engine.sample_rate))
    a = a[start : start + int(REF_MAX_SEC * engine.sample_rate)]
    return (a * (0.9 / max(float(np.max(np.abs(a))), 1e-6))).astype(np.float32)


def voice_embedding(engine: Any, name: str) -> Any:
    """Impressao da voz: calculada uma vez a partir de reference.wav e guardada em voice.npy."""
    import numpy as np

    d = voice_dir(name)
    cached = d / f"voice-{REVISION[:8]}.npy"
    if cached.is_file():
        return np.load(cached)
    ref = d / "reference.wav"
    if not ref.is_file():
        fail(f"a voz '{name}' nao existe. Vozes: {', '.join(v['name'] for v in list_voices()) or 'nenhuma'}", 4)
    emb = engine.encode_voice(reference_audio(engine, ref))
    np.save(cached, emb)
    return emb


# --------------------------------------------------------------------------- #
# comandos                                                                    #
# --------------------------------------------------------------------------- #

def cmd_check() -> int:
    info: dict[str, Any] = {"python": sys.version.split()[0], "fvHome": str(FV_HOME), "engine": ENGINE}
    try:
        import numpy  # noqa: F401
        import onnxruntime  # noqa: F401
        import scipy  # noqa: F401
        import sentencepiece  # noqa: F401

        info["deps"] = True
    except Exception as exc:
        info["deps"] = False
        info["depsError"] = f"{type(exc).__name__}: {exc}"
    info["model"] = model_ready()
    info["voices"] = list_voices()
    print(json.dumps(info, ensure_ascii=False))
    return 0


def cmd_create(name: str, audio_paths: list[str], consent: str, source: str) -> int:
    import numpy as np
    from scipy.io import wavfile

    if not NAME_RE.match(name):
        fail("nome invalido: use letras minusculas, numeros, - ou _ (ex.: moretto)")
    if not consent.strip():
        fail("falta o consentimento: a voz precisa ser sua ou de alguem que autorizou o uso.")
    engine = load_engine()
    sr = engine.sample_rate
    full = np.concatenate([engine.load_wav(Path(p)) for p in audio_paths])
    if float(np.max(np.abs(full)) if len(full) else 0) < 0.02:
        fail("a gravacao esta muda ou baixa demais. Confira o microfone e grave de novo.")
    mask, hop = speech_mask(full, sr)
    speech = float(mask.sum()) * hop / sr
    if speech < MIN_REF_SEC:
        fail(f"so ha {speech:.1f}s de fala; grave de 15 a 30 segundos falando normalmente.")
    d = voice_dir(name)
    d.mkdir(parents=True, exist_ok=True)
    for old in d.iterdir():
        if old.name != "reference.wav" and old.suffix in {".npy", ".pt", ".safetensors", ".mp3"}:
            old.unlink(missing_ok=True)
    wavfile.write(str(d / "reference.wav"), sr, (np.clip(full, -1, 1) * 32767).astype(np.int16))
    t0 = time.time()
    voice_embedding(engine, name)
    quality = "otima" if speech >= GOOD_REF_SEC else "boa"
    profile = {
        "name": name,
        "engine": ENGINE,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "speechSeconds": round(speech, 1),
        "quality": quality,
        "source": source,
        "consent": consent.strip(),
    }
    (d / "profile.json").write_text(json.dumps(profile, ensure_ascii=False, indent=2), encoding="utf-8")
    log(f"voz '{name}' clonada com {speech:.1f}s de fala (qualidade {quality}) em {time.time() - t0:.0f}s.")
    print(json.dumps(profile, ensure_ascii=False))
    return 0


def cmd_speak(name: str, jobs_file: str) -> int:
    """Fala cada texto com a voz da pessoa. jobs: [{id, text, expectSec, dst}].
    Escreve <jobs>.result.json com {id: {ok, speechStart, speechEnd, duration}}."""
    import numpy as np
    from scipy.io import wavfile

    jobs = json.loads(Path(jobs_file).read_text(encoding="utf-8"))
    t0 = time.time()
    engine = load_engine()
    voice = engine.voice_state(voice_embedding(engine, name))
    sr = engine.sample_rate
    log(f"voz '{name}' carregada em {time.time() - t0:.0f}s")
    results: dict[str, Any] = {}
    for job in jobs:
        jid, text, expect = str(job["id"]), str(job["text"]), float(job.get("expectSec") or 0)
        best = None
        for attempt in range(3):
            t1 = time.time()
            y = engine.generate(text, voice, seed=SEED + 1000 * attempt)
            s0, s1 = speech_bounds(y, sr)
            speech = s1 - s0
            ok = bool(len(y)) and (not expect or 0.6 * expect <= speech <= 1.8 * expect)
            log(f"{jid}: {speech:.1f}s de fala em {time.time() - t1:.1f}s" + ("" if ok else " (duracao estranha, refazendo)"))
            if best is None or abs(speech - expect) < abs(best[2] - expect):
                best = (y, s0, speech)
            if ok:
                break
        y, s0, speech = best
        y = np.concatenate([y, np.zeros(int(0.35 * sr), dtype=np.float32)])
        y = y * min(1.0, 0.95 / (float(np.max(np.abs(y))) or 1.0))
        Path(job["dst"]).parent.mkdir(parents=True, exist_ok=True)
        wavfile.write(str(job["dst"]), sr, (y * 32767).astype(np.int16))
        results[jid] = {"ok": bool(len(y)), "speechStart": round(s0, 3), "speechEnd": round(s0 + speech, 3), "duration": round(len(y) / sr, 3)}
    Path(jobs_file + ".result.json").write_text(json.dumps(results, ensure_ascii=False), encoding="utf-8")
    return 0


def cmd_remove(name: str) -> int:
    import shutil

    d = voice_dir(name)
    if not d.is_dir():
        fail(f"a voz '{name}' nao existe")
    shutil.rmtree(d)
    log(f"voz '{name}' removida")
    return 0


def main() -> None:
    ap = argparse.ArgumentParser(description="Voz clonada local (Pocket TTS ONNX) do /feature-video")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check")
    sub.add_parser("fetch")
    c = sub.add_parser("create")
    c.add_argument("--name", required=True)
    c.add_argument("--audio", action="append", required=True)
    c.add_argument("--consent", required=True)
    c.add_argument("--source", default="arquivo")
    k = sub.add_parser("speak")
    k.add_argument("--name", required=True)
    k.add_argument("--jobs", required=True)
    r = sub.add_parser("remove")
    r.add_argument("--name", required=True)
    a = ap.parse_args()
    handlers = {
        "check": cmd_check,
        "fetch": cmd_fetch,
        "create": lambda: cmd_create(a.name, a.audio, a.consent, a.source),
        "speak": lambda: cmd_speak(a.name, a.jobs),
        "remove": lambda: cmd_remove(a.name),
    }
    sys.exit(handlers[a.cmd]())


if __name__ == "__main__":
    main()
