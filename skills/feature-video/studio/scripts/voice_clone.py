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

# Voz natural: o Qwen3-TTS (Apache-2.0) fala o texto direto com a voz da pessoa (ritmo e entonacao dela).
QWEN_REPO = "Qwen/Qwen3-TTS-12Hz-0.6B-Base"
QWEN_DIR = Path(os.environ.get("FV_QWEN_DIR") or FV_HOME / "models" / "Qwen3-TTS-12Hz-0.6B-Base")
# Texto que o seletor de voz pede para ler (igual ao de voice_studio.html): e a transcricao da gravacao.
READ_SCRIPT = (
    "Olá! Esta é a minha voz para os vídeos de demonstração. "
    "Hoje vou mostrar, passo a passo, como a nova funcionalidade foi construída e testada. "
    "Primeiro, conferimos as validações: campos obrigatórios, mensagens de erro e alertas. "
    "Depois, seguimos o caminho feliz, com carregamento, confirmação e sucesso na tela. "
    "Cada critério de aceite aparece comprovado, de verdade, na aplicação rodando. "
    "Simples, rápido e sem complicação. Vamos começar?"
)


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


def qwen_ready() -> bool:
    return (QWEN_DIR / "config.json").is_file() and any(QWEN_DIR.glob("*.safetensors"))


def fetch_qwen(force: bool) -> int:
    if qwen_ready() and not force:
        log(f"modelo de voz natural ja baixado em {QWEN_DIR}")
        return 0
    try:
        from huggingface_hub import snapshot_download
    except Exception as exc:
        fail(f"falta o pacote qwen-tts/huggingface_hub ({exc}). Rode: node <skill>/scripts/fv.mjs voice setup")
    endpoint = os.environ.get("HF_ENDPOINT") or None
    QWEN_DIR.mkdir(parents=True, exist_ok=True)
    log(f"baixando o modelo de voz natural ({QWEN_REPO}, ~2 GB, so na primeira vez)...")
    last: Exception | None = None
    for attempt in range(3):
        try:
            # local_dir: copia real dos arquivos (no Windows o cache com links simbolicos exige admin)
            snapshot_download(QWEN_REPO, local_dir=str(QWEN_DIR), endpoint=endpoint)
            last = None
            break
        except Exception as exc:
            last = exc
            time.sleep(3 * (attempt + 1))
    if last is not None or not qwen_ready():
        fail(f"nao consegui baixar {QWEN_REPO} ({last}). Sem acesso ao huggingface.co? Defina HF_ENDPOINT para um espelho.")
    log("modelo de voz natural pronto")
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
    try:
        import qwen_tts  # noqa: F401

        info["naturalDeps"] = True
    except Exception as exc:
        info["naturalDeps"] = False
        info["naturalError"] = f"{type(exc).__name__}: {exc}"
    info["naturalModel"] = qwen_ready()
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
    if "navegador" in source:  # gravada no seletor: a pessoa leu o texto da tela
        profile["refText"] = READ_SCRIPT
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


def trim_speech(w: Any, sr: int) -> tuple[Any, float, float]:
    """Fica so com a fala: tira ruido antes/depois e qualquer som solto apos uma pausa longa no fim.
    Devolve (audio limpo, inicio da fala, fim da fala) em segundos."""
    import librosa
    import numpy as np

    iv = librosa.effects.split(w, top_db=35, frame_length=1024, hop_length=256)
    if len(iv) == 0:
        return w, 0.0, len(w) / sr
    clusters: list[list[tuple[int, int]]] = [[tuple(iv[0])]]
    for a, b in iv[1:]:
        if a - clusters[-1][-1][1] > int(0.9 * sr):
            clusters.append([])
        clusters[-1].append((int(a), int(b)))
    main = max(clusters, key=lambda c: sum(b - a for a, b in c))
    s0, e0 = main[0][0], main[-1][1]
    strong = librosa.effects.split(w[s0:e0], top_db=26, frame_length=1024, hop_length=256)
    if len(strong):
        s0 += int(strong[0][0])  # ruido fraco antes da primeira palavra
    lead, tail, pad = int(0.06 * sr), int(0.14 * sr), int(0.35 * sr)
    s = max(0, s0 - lead)
    e = min(len(w), e0 + tail)
    y = np.asarray(w[s:e], dtype=np.float32).copy()
    f = min(int(0.09 * sr), len(y))
    if f:
        y[-f:] *= np.linspace(1, 0, f, dtype=np.float32) ** 2
    fi = min(int(0.01 * sr), len(y))
    if fi:
        y[:fi] *= np.linspace(0, 1, fi, dtype=np.float32)
    y = np.concatenate([y, np.zeros(pad, dtype=np.float32)])
    return y, (s0 - s) / sr, (e0 - s) / sr


def cmd_speak(name: str, jobs_file: str) -> int:
    """Fala cada texto com a voz da pessoa (Qwen3-TTS). jobs: [{id, text, expectSec, dst}].
    Escreve <jobs>.result.json com {id: {ok, speechStart, speechEnd, duration}}."""
    import numpy as np
    import soundfile as sf
    import torch

    d = voice_dir(name)
    prof_path = d / "profile.json"
    ref = d / "reference.wav"
    if not prof_path.is_file() or not ref.is_file():
        fail(f"a voz '{name}' nao existe ou nao tem a gravacao de referencia", 4)
    if not qwen_ready():
        fail("o modelo de voz natural nao esta instalado. Rode: node <skill>/scripts/fv.mjs voice setup", 3)
    from qwen_tts import Qwen3TTSModel

    profile = json.loads(prof_path.read_text(encoding="utf-8"))
    ref_text = profile.get("refText") or (READ_SCRIPT if "navegador" in str(profile.get("source", "")) else None)
    jobs = json.loads(Path(jobs_file).read_text(encoding="utf-8"))
    t0 = time.time()
    model = Qwen3TTSModel.from_pretrained(str(QWEN_DIR), device_map="cpu" if not torch.cuda.is_available() else "cuda:0",
                                          dtype=torch.float32 if not torch.cuda.is_available() else torch.bfloat16)
    if ref_text:
        prompt = model.create_voice_clone_prompt(ref_audio=str(ref), ref_text=ref_text)
    else:  # audio enviado sem transcricao: usa so a "impressao" da voz
        prompt = model.create_voice_clone_prompt(ref_audio=str(ref), x_vector_only_mode=True)
    log(f"modelo de voz natural carregado em {time.time() - t0:.0f}s")
    results: dict[str, Any] = {}
    for job in jobs:
        jid, text, expect = str(job["id"]), str(job["text"]), float(job.get("expectSec") or 0)
        best = None
        for attempt in range(3):
            t1 = time.time()
            kw = {}
            if expect:
                kw["max_new_tokens"] = int(expect * 12 * 2.4) + 48  # 12 tokens/s: corta fala que dispara
            wavs, sr = model.generate_voice_clone(text=text, language="Portuguese", voice_clone_prompt=prompt, **kw)
            y, s0, s1 = trim_speech(np.asarray(wavs[0], dtype=np.float32), sr)
            speech = s1 - s0
            ok = bool(not expect or 0.5 * expect <= speech <= 2.0 * expect)
            log(f"{jid}: {speech:.1f}s de fala em {time.time() - t1:.0f}s" + ("" if ok else " (fora do esperado, refazendo)"))
            if best is None or abs(speech - expect) < abs(best[3] - expect):
                best = (y, sr, s0, speech)
            if ok:
                break
        y, sr, s0, speech = best
        good = bool(not expect or 0.5 * expect <= speech <= 2.0 * expect)
        if good:
            Path(job["dst"]).parent.mkdir(parents=True, exist_ok=True)
            sf.write(str(job["dst"]), y, sr)
        results[jid] = {"ok": good, "speechStart": round(float(s0), 3), "speechEnd": round(float(s0 + speech), 3), "duration": round(len(y) / sr, 3)}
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
    q = sub.add_parser("fetch-natural")
    q.add_argument("--force", action="store_true")
    k = sub.add_parser("speak")
    k.add_argument("--name", required=True)
    k.add_argument("--jobs", required=True)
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
    if a.cmd == "fetch-natural":
        sys.exit(fetch_qwen(a.force))
    if a.cmd == "speak":
        sys.exit(cmd_speak(a.name, a.jobs))
    if a.cmd == "remove":
        sys.exit(cmd_remove(a.name))


if __name__ == "__main__":
    main()
