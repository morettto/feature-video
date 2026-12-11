#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
voice_clone.py - voz clonada 100% local, leve e gratuita para o /feature-video.

Motor: Pocket TTS (Kyutai, codigo MIT, pesos CC-BY-4.0). Modelo de ~100M parametros que roda
mais rapido que o tempo real em 1 ou 2 nucleos de CPU e fala portugues direto com a voz da pessoa
(timbre, ritmo e entonacao), a partir de uma gravacao de 15 a 30 s.

Consistencia: a "impressao" da voz e calculada UMA vez (voices/<nome>/voice.safetensors) e todas
as cenas usam a mesma, com semente fixa. Nunca ha troca silenciosa de motor.

Roda no ambiente de voz compartilhado (~/.feature-video/voice-pocket), criado por
`node <skill>/scripts/fv.mjs voice setup`. Normalmente voce usa os comandos `fv voice ...`.

  python voice_clone.py check                    estado em JSON
  python voice_clone.py fetch                    baixa o modelo pt (sai com 10 se faltar liberar o acesso)
  python voice_clone.py login                    le um token do Hugging Face no stdin, salva e baixa
  python voice_clone.py create --name eu --audio ref.wav --consent "texto"
  python voice_clone.py speak --name eu --jobs jobs.json
  python voice_clone.py remove --name eu
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import warnings
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

if sys.platform == "win32":  # WMI lenta em alguns Windows trava platform.machine() (e o import do torch) por ~80s
    import platform as _platform

    _platform._wmi = None  # type: ignore[attr-defined]

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass

warnings.filterwarnings("ignore")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

FV_HOME = Path(os.environ.get("FV_HOME") or Path.home() / ".feature-video")
VOICES_DIR = FV_HOME / "voices"
LANGUAGE = "portuguese"
ENGINE = "pocket-tts"
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
MIN_REF_SEC = 8.0
GOOD_REF_SEC = 20.0
SEED = 20260101  # mesma semente em toda cena: mesma voz, mesmo jeito de falar
MODEL_PAGE = "https://huggingface.co/kyutai/pocket-tts"
NO_ACCESS = 10  # codigo de saida: falta liberar o modelo de clonagem no Hugging Face


def log(msg: str) -> None:
    print(f"[voz] {msg}", flush=True)


def fail(msg: str, code: int = 1) -> None:
    print(f"[voz] ERRO: {msg}", file=sys.stderr, flush=True)
    sys.exit(code)


def threads() -> int:
    # Leve de proposito: 2 nucleos bastam (mais rapido que o tempo real) e o PC continua livre.
    return max(1, min(int(os.environ.get("FV_VOICE_THREADS") or 2), os.cpu_count() or 1))


def load_model() -> Any:
    import torch
    from pocket_tts import TTSModel

    torch.set_num_threads(threads())
    return TTSModel.load_model(language=LANGUAGE)


# --------------------------------------------------------------------------- #
# audio (so numpy/scipy: sem librosa)                                         #
# --------------------------------------------------------------------------- #

def read_wav(path: Path) -> tuple[Any, int]:
    import numpy as np
    from scipy.io import wavfile

    sr, a = wavfile.read(str(path))
    a = np.asarray(a)
    if a.dtype.kind == "i":
        a = a.astype(np.float32) / float(np.iinfo(a.dtype).max)
    elif a.dtype.kind == "u":
        a = (a.astype(np.float32) - 128.0) / 128.0
    a = a.astype(np.float32)
    if a.ndim > 1:
        a = a.mean(axis=1)
    return a, int(sr)


def speech_frames(a: Any, sr: int, top_db: float = 35.0) -> Any:
    """Mascara de quadros de 20 ms com fala (energia ate top_db abaixo do pico)."""
    import numpy as np

    hop = max(1, int(0.02 * sr))
    n = len(a) // hop
    if n == 0:
        return np.zeros(0, dtype=bool), hop
    rms = np.sqrt(np.mean(a[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    db = 20 * np.log10(rms)
    return db > db.max() - top_db, hop


def trim_speech(a: Any, sr: int) -> tuple[Any, float, float]:
    """Fica so com a fala principal (descarta ruido solto depois de pausa longa no fim).
    Devolve (audio, inicio da fala, fim da fala) em segundos."""
    import numpy as np

    mask, hop = speech_frames(a, sr)
    idx = np.flatnonzero(mask)
    if len(idx) == 0:
        return a, 0.0, len(a) / sr
    gap = int(0.9 / 0.02)
    groups = np.split(idx, np.flatnonzero(np.diff(idx) > gap) + 1)
    main = max(groups, key=len)
    s0, e0 = int(main[0]) * hop, min(len(a), (int(main[-1]) + 1) * hop)
    s, e = max(0, s0 - int(0.06 * sr)), min(len(a), e0 + int(0.14 * sr))
    y = np.asarray(a[s:e], dtype=np.float32).copy()
    f = min(int(0.09 * sr), len(y))
    if f:
        y[-f:] *= np.linspace(1, 0, f, dtype=np.float32) ** 2
    fi = min(int(0.01 * sr), len(y))
    if fi:
        y[:fi] *= np.linspace(0, 1, fi, dtype=np.float32)
    y = np.concatenate([y, np.zeros(int(0.35 * sr), dtype=np.float32)])
    return y, (s0 - s) / sr, (e0 - s) / sr


def speech_seconds(a: Any, sr: int) -> float:
    mask, hop = speech_frames(a, sr)
    return float(mask.sum()) * hop / sr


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


def voice_state(model: Any, name: str) -> Any:
    """Impressao da voz: calculada uma vez a partir de reference.wav e guardada em voice.safetensors."""
    from pocket_tts import export_model_state

    d = voice_dir(name)
    st = d / "voice.safetensors"
    if st.is_file():
        return model.get_state_for_audio_prompt(str(st))
    ref = d / "reference.wav"
    if not ref.is_file():
        fail(f"a voz '{name}' nao existe. Vozes: {', '.join(v['name'] for v in list_voices()) or 'nenhuma'}", 4)
    state = model.get_state_for_audio_prompt(ref, truncate=True)
    export_model_state(state, str(st))
    return state


# --------------------------------------------------------------------------- #
# comandos                                                                    #
# --------------------------------------------------------------------------- #

def cmd_check() -> int:
    info: dict[str, Any] = {"python": sys.version.split()[0], "fvHome": str(FV_HOME), "engine": ENGINE}
    try:
        import pocket_tts  # noqa: F401
        import torch

        info["deps"] = True
        info["torch"] = torch.__version__
    except Exception as exc:
        info["deps"] = False
        info["depsError"] = f"{type(exc).__name__}: {exc}"
    info["voices"] = list_voices()
    print(json.dumps(info, ensure_ascii=False))
    return 0


def cmd_fetch() -> int:
    log("baixando o modelo de voz em portugues (~250 MB, so na primeira vez)...")
    t0 = time.time()
    model = load_model()
    if not model.has_voice_cloning:
        log("falta liberar o modelo de clonagem (gratis, uma vez por computador):")
        log(f"  1) entre em {MODEL_PAGE} com uma conta gratuita e aceite os termos;")
        log("  2) crie um token de leitura em https://huggingface.co/settings/tokens e cole no seletor de voz.")
        return NO_ACCESS
    log(f"modelo de voz pronto em {time.time() - t0:.0f}s")
    return 0


def cmd_login() -> int:
    token = sys.stdin.readline().strip()
    if not re.fullmatch(r"hf_[A-Za-z0-9]{20,}", token):
        fail("token invalido: ele comeca com hf_ (copie de https://huggingface.co/settings/tokens)")
    from huggingface_hub import login

    login(token=token, add_to_git_credential=False)
    log("token salvo neste computador")
    return cmd_fetch()


def cmd_create(name: str, audio_paths: list[str], consent: str, source: str) -> int:
    import numpy as np
    from scipy.io import wavfile

    if not NAME_RE.match(name):
        fail("nome invalido: use letras minusculas, numeros, - ou _ (ex.: moretto)")
    if not consent.strip():
        fail("falta o consentimento: a voz precisa ser sua ou de alguem que autorizou o uso.")
    parts, sr = [], 0
    for p in audio_paths:
        a, s = read_wav(Path(p))
        if sr and s != sr:
            fail("as gravacoes tem taxas diferentes; envie uma so")
        sr = s
        parts.append(a)
    full = np.concatenate(parts)
    if float(np.max(np.abs(full)) if len(full) else 0) < 0.02:
        fail("a gravacao esta muda ou baixa demais. Confira o microfone e grave de novo.")
    speech = speech_seconds(full, sr)
    if speech < MIN_REF_SEC:
        fail(f"so ha {speech:.1f}s de fala; grave de 15 a 30 segundos falando normalmente.")
    t0 = time.time()
    model = load_model()
    if not model.has_voice_cloning:
        fail("o modelo de clonagem ainda nao foi liberado. Abra o seletor de voz (fv voice) e siga o passo 'Liberar'.", NO_ACCESS)
    # Referencia: ate 30 s de audio, sem silencio no comeco, volume normalizado.
    mask, hop = speech_frames(full, sr)
    first = int(np.flatnonzero(mask)[0]) * hop
    ref = full[max(0, first - int(0.1 * sr)) : max(0, first - int(0.1 * sr)) + 30 * sr]
    ref = ref * (0.9 / max(float(np.max(np.abs(ref))), 1e-6))
    d = voice_dir(name)
    d.mkdir(parents=True, exist_ok=True)
    for old in ("voice.safetensors", "se.pt", "preview.mp3", "preview-natural.mp3"):
        (d / old).unlink(missing_ok=True)
    wavfile.write(str(d / "reference.wav"), sr, (ref * 32767).astype(np.int16))
    voice_state(model, name)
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
    import torch
    from scipy.io import wavfile

    jobs = json.loads(Path(jobs_file).read_text(encoding="utf-8"))
    t0 = time.time()
    model = load_model()
    if not model.has_voice_cloning and not (voice_dir(name) / "voice.safetensors").is_file():
        fail("o modelo de clonagem ainda nao foi liberado. Rode: node <skill>/scripts/fv.mjs voice", NO_ACCESS)
    state = voice_state(model, name)
    sr = model.sample_rate
    log(f"voz '{name}' carregada em {time.time() - t0:.0f}s ({threads()} nucleo(s))")
    results: dict[str, Any] = {}
    for job in jobs:
        jid, text, expect = str(job["id"]), str(job["text"]), float(job.get("expectSec") or 0)
        best = None
        for attempt in range(3):
            t1 = time.time()
            torch.manual_seed(SEED + attempt)
            audio = model.generate_audio(state, text).numpy().astype(np.float32)
            y, s0, s1 = trim_speech(audio, sr)
            speech = s1 - s0
            ok = not expect or 0.6 * expect <= speech <= 1.8 * expect
            log(f"{jid}: {speech:.1f}s de fala em {time.time() - t1:.1f}s" + ("" if ok else " (duracao estranha, refazendo)"))
            if best is None or abs(speech - expect) < abs(best[3] - expect):
                best = (y, s0, s1, speech)
            if ok:
                break
        y, s0, s1, speech = best
        peak = float(np.max(np.abs(y))) or 1.0
        y = y * min(1.0, 0.95 / peak)
        Path(job["dst"]).parent.mkdir(parents=True, exist_ok=True)
        wavfile.write(str(job["dst"]), sr, (y * 32767).astype(np.int16))
        results[jid] = {"ok": True, "speechStart": round(s0, 3), "speechEnd": round(s1, 3), "duration": round(len(y) / sr, 3)}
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
    ap = argparse.ArgumentParser(description="Voz clonada local (Pocket TTS) do /feature-video")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check")
    sub.add_parser("fetch")
    sub.add_parser("login")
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
    if a.cmd == "check":
        sys.exit(cmd_check())
    if a.cmd == "fetch":
        sys.exit(cmd_fetch())
    if a.cmd == "login":
        sys.exit(cmd_login())
    if a.cmd == "create":
        sys.exit(cmd_create(a.name, a.audio, a.consent, a.source))
    if a.cmd == "speak":
        sys.exit(cmd_speak(a.name, a.jobs))
    if a.cmd == "remove":
        sys.exit(cmd_remove(a.name))


if __name__ == "__main__":
    main()
