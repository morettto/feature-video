#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
voice_clone.py - clonagem de voz 100% local e gratuita para o /feature-video.

Como funciona: o edge-tts fala o roteiro em pt-BR (com o tempo exato de cada palavra) e o
conversor de timbre do OpenVoice V2 (MyShell, licenca MIT) troca o timbre pelo da voz clonada.
A duracao do audio nao muda, entao legendas e sincronia continuam perfeitas.

Roda no ambiente Python de voz compartilhado (~/.feature-video/voice-venv), criado por
`node <skill>/scripts/fv.mjs voice setup`. Normalmente voce nao chama este arquivo direto:
use os comandos `fv voice ...`.

  python voice_clone.py check                                  estado em JSON
  python voice_clone.py fetch-model [--force]                  baixa os pesos do conversor (~130 MB)
  python voice_clone.py create --name eu --audio ref.wav --consent "texto"
  python voice_clone.py convert --name eu --src a.wav --dst a.out.wav [--src ... --dst ...] [--tau 0.3]
  python voice_clone.py remove --name eu

Pastas: FV_HOME (padrao ~/.feature-video)/models/openvoice-v2 e FV_HOME/voices/<nome>.
Pesos: HF_ENDPOINT (padrao https://huggingface.co) ou FV_OPENVOICE_DIR com config.json + checkpoint.pth.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.request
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

warnings.filterwarnings("ignore", category=FutureWarning)
warnings.filterwarnings("ignore", category=UserWarning)
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

FV_HOME = Path(os.environ.get("FV_HOME") or Path.home() / ".feature-video")
MODEL_DIR = Path(os.environ.get("FV_OPENVOICE_DIR") or FV_HOME / "models" / "openvoice-v2")
VOICES_DIR = FV_HOME / "voices"
HF_REPO = "myshell-ai/OpenVoiceV2"
MODEL_FILES = {"config.json": 200, "checkpoint.pth": 100_000_000}  # tamanho minimo esperado (bytes)
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
SR = 22050
MIN_REF_SEC = 8.0
GOOD_REF_SEC = 25.0


def log(msg: str) -> None:
    print(f"[voz] {msg}", flush=True)


def fail(msg: str, code: int = 1) -> None:
    print(f"[voz] ERRO: {msg}", file=sys.stderr, flush=True)
    sys.exit(code)


# --------------------------------------------------------------------------- #
# modelo                                                                      #
# --------------------------------------------------------------------------- #

def model_ready() -> bool:
    return all((MODEL_DIR / n).is_file() and (MODEL_DIR / n).stat().st_size >= size for n, size in MODEL_FILES.items())


def download(url: str, dest: Path) -> None:
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "feature-video-skill"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        total = int(resp.headers.get("Content-Length") or 0)
        done = 0
        last = 0.0
        with open(tmp, "wb") as fh:
            while True:
                chunk = resp.read(1 << 20)
                if not chunk:
                    break
                fh.write(chunk)
                done += len(chunk)
                if total and time.time() - last > 2:
                    last = time.time()
                    log(f"  {dest.name}: {done * 100 // total}% de {total // 1_000_000} MB")
    tmp.replace(dest)


def fetch_model(force: bool) -> int:
    if model_ready() and not force:
        log(f"modelo ja baixado em {MODEL_DIR}")
        return 0
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    endpoint = (os.environ.get("HF_ENDPOINT") or "https://huggingface.co").rstrip("/")
    for name in MODEL_FILES:
        url = f"{endpoint}/{HF_REPO}/resolve/main/converter/{name}"
        log(f"baixando {name} de {endpoint} ...")
        last_err: Exception | None = None
        for attempt in range(3):
            try:
                download(url, MODEL_DIR / name)
                last_err = None
                break
            except Exception as exc:  # rede instavel: tenta de novo
                last_err = exc
                time.sleep(2 * (attempt + 1))
        if last_err is not None:
            fail(
                f"nao consegui baixar {url} ({last_err}). Sem acesso ao huggingface.co? Defina HF_ENDPOINT para um "
                f"espelho ou baixe converter/config.json e converter/checkpoint.pth de {HF_REPO} para {MODEL_DIR}."
            )
    if not model_ready():
        fail(f"os arquivos do modelo em {MODEL_DIR} parecem incompletos; rode de novo com --force.")
    log("modelo do conversor pronto")
    return 0


class Converter:
    """Equivalente ao ToneColorConverter do OpenVoice, sem marca d'agua e sem dependencias de texto."""

    def __init__(self) -> None:
        import torch
        from openvoice import utils
        from openvoice.models import SynthesizerTrn

        if not model_ready():
            fail("modelo do conversor nao encontrado. Rode: node <skill>/scripts/fv.mjs voice setup", 3)
        self.torch = torch
        self.device = "cuda:0" if torch.cuda.is_available() else "cpu"
        if self.device == "cpu":
            torch.set_num_threads(max(1, os.cpu_count() or 1))  # usa todos os nucleos: rapido ate em CPU fraca
        self.hps = utils.get_hparams_from_file(str(MODEL_DIR / "config.json"))
        model = SynthesizerTrn(
            len(getattr(self.hps, "symbols", [])),
            self.hps.data.filter_length // 2 + 1,
            n_speakers=self.hps.data.n_speakers,
            **self.hps.model,
        ).to(self.device)
        model.eval()
        try:
            ckpt = torch.load(MODEL_DIR / "checkpoint.pth", map_location=self.device, weights_only=True)
        except Exception:
            ckpt = torch.load(MODEL_DIR / "checkpoint.pth", map_location=self.device, weights_only=False)
        missing, _unexpected = model.load_state_dict(ckpt["model"], strict=False)
        if missing:
            log(f"aviso: {len(missing)} pesos ausentes no checkpoint")
        self.model = model

    def spec(self, audio: Any) -> Any:
        from openvoice.mel_processing import spectrogram_torch

        h = self.hps.data
        y = self.torch.FloatTensor(audio).to(self.device).unsqueeze(0)
        return spectrogram_torch(y, h.filter_length, h.sampling_rate, h.hop_length, h.win_length, center=False).to(self.device)

    def embed(self, segments: list[Any]) -> Any:
        """Media da 'impressao digital' do timbre sobre varios trechos de fala."""
        gs = []
        with self.torch.no_grad():
            for seg in segments:
                g = self.model.ref_enc(self.spec(seg).transpose(1, 2)).unsqueeze(-1)
                gs.append(g.detach())
        return self.torch.stack(gs).mean(0)

    def convert(self, audio: Any, src_se: Any, tgt_se: Any, tau: float) -> Any:
        with self.torch.no_grad():
            spec = self.spec(audio)
            lengths = self.torch.LongTensor([spec.size(-1)]).to(self.device)
            out = self.model.voice_conversion(spec, lengths, sid_src=src_se, sid_tgt=tgt_se, tau=tau)[0]
            return out[0, 0].data.cpu().float().numpy()


# --------------------------------------------------------------------------- #
# audio                                                                       #
# --------------------------------------------------------------------------- #

def load_audio(path: Path) -> Any:
    import librosa

    audio, _ = librosa.load(str(path), sr=SR, mono=True)
    return audio


def speech_segments(audio: Any, max_sec: float = 10.0, min_sec: float = 1.5) -> list[Any]:
    """Remove silencios e corta a fala em trechos de ate ~10s (como o se_extractor do OpenVoice)."""
    import librosa
    import numpy as np

    intervals = librosa.effects.split(audio, top_db=35, frame_length=1024, hop_length=256)
    speech = np.concatenate([audio[a:b] for a, b in intervals]) if len(intervals) else audio
    step = int(max_sec * SR)
    segs = [speech[i : i + step] for i in range(0, len(speech), step)]
    segs = [s for s in segs if len(s) >= int(min_sec * SR)]
    return segs or [speech]


def pick_base_voice(audio: Any) -> str:
    """Escolhe a voz base do edge-tts pelo tom da pessoa: voz grave -> Antonio, aguda -> Francisca.
    O conversor troca o timbre; a melodia da fala vem da voz base, entao o tom parecido soa mais natural."""
    try:
        import librosa
        import numpy as np

        f0 = librosa.yin(audio[: SR * 30], fmin=65, fmax=400, sr=SR, frame_length=2048)
        voiced = f0[(f0 > 70) & (f0 < 380)]
        median = float(np.median(voiced)) if len(voiced) else 150.0
    except Exception:
        median = 150.0
    return "pt-BR-FranciscaNeural" if median >= 165 else "pt-BR-AntonioNeural"


def voice_dir(name: str) -> Path:
    return VOICES_DIR / name


def list_voices() -> list[dict[str, Any]]:
    if not VOICES_DIR.is_dir():
        return []
    voices = []
    for d in sorted(VOICES_DIR.iterdir()):
        prof = d / "profile.json"
        if d.is_dir() and prof.is_file() and (d / "se.pt").is_file():
            try:
                voices.append(json.loads(prof.read_text(encoding="utf-8")))
            except Exception:
                pass
    return voices


# --------------------------------------------------------------------------- #
# comandos                                                                    #
# --------------------------------------------------------------------------- #

def cmd_check() -> int:
    info: dict[str, Any] = {"python": sys.version.split()[0], "fvHome": str(FV_HOME), "modelDir": str(MODEL_DIR)}
    try:
        import torch  # noqa: F401
        import librosa  # noqa: F401
        import soundfile  # noqa: F401

        info["torch"] = torch.__version__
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
    import soundfile as sf

    if not NAME_RE.match(name):
        fail("nome invalido: use letras minusculas, numeros, - ou _ (ex.: moretto, voz-narrador)")
    if not consent.strip():
        fail("falta o consentimento: a voz precisa ser sua ou de alguem que autorizou o uso.")
    audios = [load_audio(Path(p)) for p in audio_paths]
    full = np.concatenate(audios)
    segs = speech_segments(full)
    speech_sec = sum(len(s) for s in segs) / SR
    if speech_sec < MIN_REF_SEC:
        fail(f"so ha {speech_sec:.1f}s de fala na gravacao; grave pelo menos 15 a 30 segundos falando normalmente.")
    peak = float(np.max(np.abs(full))) if len(full) else 0.0
    if peak < 0.02:
        fail("a gravacao esta muda ou baixa demais. Confira o microfone e grave de novo.")
    conv = Converter()
    se = conv.embed(segs)
    d = voice_dir(name)
    d.mkdir(parents=True, exist_ok=True)
    conv.torch.save(se.cpu(), d / "se.pt")
    sf.write(str(d / "reference.wav"), full, SR)
    quality = "otima" if speech_sec >= GOOD_REF_SEC else "boa"
    base_voice = pick_base_voice(full)
    profile = {
        "name": name,
        "engine": "openvoice-v2-tone-color",
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "speechSeconds": round(speech_sec, 1),
        "quality": quality,
        "baseVoice": base_voice,
        "source": source,
        "consent": consent.strip(),
    }
    (d / "profile.json").write_text(json.dumps(profile, ensure_ascii=False, indent=2), encoding="utf-8")
    log(f"voz '{name}' clonada com {speech_sec:.1f}s de fala (qualidade {quality}).")
    if quality != "otima":
        log(f"dica: com {GOOD_REF_SEC:.0f}s ou mais de fala o timbre fica ainda mais fiel.")
    print(json.dumps(profile, ensure_ascii=False))
    return 0


def cmd_convert(name: str, srcs: list[str], dsts: list[str], tau: float) -> int:
    import numpy as np
    import soundfile as sf

    d = voice_dir(name)
    if not (d / "se.pt").is_file():
        fail(f"a voz '{name}' nao existe. Vozes disponiveis: {', '.join(v['name'] for v in list_voices()) or 'nenhuma'}", 4)
    if len(srcs) != len(dsts):
        fail("cada --src precisa de um --dst correspondente")
    items = [(Path(a), Path(b)) for a, b in zip(srcs, dsts)]
    conv = Converter()
    tgt = conv.torch.load(d / "se.pt", map_location=conv.device)
    audios = [load_audio(src) for src, _ in items]
    # O timbre de origem (voz do edge-tts) e medido em TODA a narracao: mais estavel que cena a cena.
    src_se = conv.embed(speech_segments(np.concatenate(audios)))
    for (src, dst), audio in zip(items, audios):
        t0 = time.time()
        converted = conv.convert(audio, src_se, tgt, tau)
        # Mesmo numero de amostras da entrada: a duracao (e as legendas) nao mudam.
        if len(converted) < len(audio):
            converted = np.pad(converted, (0, len(audio) - len(converted)))
        converted = converted[: len(audio)]
        peak = float(np.max(np.abs(converted))) or 1.0
        if peak > 0.98:
            converted = converted * (0.98 / peak)
        dst.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(dst), converted, SR)
        log(f"{src.stem}: convertido em {time.time() - t0:.1f}s")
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
    ap = argparse.ArgumentParser(description="Clonagem de voz local (OpenVoice V2) do /feature-video")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check")
    f = sub.add_parser("fetch-model")
    f.add_argument("--force", action="store_true")
    c = sub.add_parser("create")
    c.add_argument("--name", required=True)
    c.add_argument("--audio", action="append", required=True)
    c.add_argument("--consent", required=True)
    c.add_argument("--source", default="arquivo")
    v = sub.add_parser("convert")
    v.add_argument("--name", required=True)
    v.add_argument("--src", action="append", required=True)
    v.add_argument("--dst", action="append", required=True)
    v.add_argument("--tau", type=float, default=0.3)
    r = sub.add_parser("remove")
    r.add_argument("--name", required=True)
    a = ap.parse_args()
    if a.cmd == "check":
        sys.exit(cmd_check())
    if a.cmd == "fetch-model":
        sys.exit(fetch_model(a.force))
    if a.cmd == "create":
        sys.exit(cmd_create(a.name, a.audio, a.consent, a.source))
    if a.cmd == "convert":
        sys.exit(cmd_convert(a.name, a.src, a.dst, a.tau))
    if a.cmd == "remove":
        sys.exit(cmd_remove(a.name))


if __name__ == "__main__":
    main()
