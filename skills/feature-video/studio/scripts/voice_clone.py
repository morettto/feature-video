#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
voice_clone.py - voz clonada local, gratuita e sem login para o /feature-video.

Dois motores, escolhidos pelo hardware (fv.mjs decide; FV_VOICE_ENGINE força):
  omni    OmniVoice: GPU NVIDIA ou CPU forte. Voz praticamente igual à real.
  pocket  Pocket TTS ONNX int8: qualquer notebook (2,3 GB de memória enquanto fala). Timbre parecido.
Nos dois, cada frase é conferida pelo Whisper e os cliques do vídeo usam os tempos medidos na fala final.

Motor omni: OmniVoice (k2-fsa, Apache-2.0, 0,6B). No benchmark Higgs-Multilingual (protocolo
Seed-TTS-Eval) é o modelo aberto com maior similaridade de voz no conjunto geral e erro de
palavras mais baixo em português. Medido aqui contra a voz real do usuário (verificador
WavLM-large do Seed-TTS-Eval): 95% do teto real x real, 0% de palavras erradas.

Garantias:
  - mesma voz em todo vídeo: referência (5 a 10 s de fala, com a transcrição exata) fixada
    UMA vez em voices/<nome>/prompt.*; semente fixa;
  - fala conferida frase a frase: o Whisper large-v3-turbo transcreve, os números são comparados pelo valor e as
    palavras letra a letra. Só a frase reprovada e refeita. Se nenhuma tentativa sair certa, o comando FALHA:
    fala errada nunca vai para o vídeo (as pausas são acertadas depois, em sync.ts, para todas as vozes);
  - nunca troca de motor nem de voz.

  python voice_clone.py check
  python voice_clone.py fetch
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
import threading
import time
import warnings
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Iterator

sys.path.insert(0, str(Path(__file__).resolve().parent))
from speech_text import align, errors, fold  # noqa: E402

if sys.platform == "win32":  # WMI lenta em alguns Windows trava platform.machine() (e o import do torch) por ~80s
    import platform as _platform

    def _no_wmi(*_a: Any) -> Any:
        raise OSError("WMI desligada")

    _platform._wmi_query = _no_wmi  # type: ignore[attr-defined]

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass

warnings.filterwarnings("ignore")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

FV_HOME = Path(os.environ.get("FV_HOME") or Path.home() / ".feature-video")
VOICES_DIR = FV_HOME / "voices"
MODELS = FV_HOME / "models"
def engine() -> str:
    e = (os.environ.get("FV_VOICE_ENGINE") or "").lower()
    if e not in {"omni", "pocket"}:
        try:
            e = json.loads((FV_HOME / "voice-ready.json").read_text(encoding="utf-8")).get("engine", "")
        except Exception:
            e = ""
    return e if e in {"omni", "pocket"} else "pocket"


ENGINE = engine()
TTS_REPO, TTS_REV = "k2-fsa/OmniVoice", "3fc979d1cd72492cd679c5ac2611e0d7ac047ba1"
ASR_REPO, ASR_REV = "dropbox-dash/faster-whisper-large-v3-turbo", "0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf"
TTS_DIR = MODELS / f"omnivoice-{TTS_REV[:8]}"
POCKET_REPO, POCKET_REV = "KevinAHM/pocket-tts-onnx", "58a6d00cf13d239b6748cb0769f35c580a8f606c"
POCKET_DIR = MODELS / f"pocket-onnx-portuguese-{POCKET_REV[:8]}"
POCKET_FILES = {
    "bundle.json": "389ab9d942f044a6a71d04e86ba89b100dee21ed91ca9d099b19ac45b122d242",
    "tokenizer.model": "3aa51309c55f114771c156aaeb86f6fc325991364aa3c38af74aecf1cbd0fade",
    "bos_before_voice.npy": "9396378d581d63554cc30f2861e5d5b825650ff3dd3594a9ddc73d18df0973f1",
    "mimi_encoder.onnx": "189d737f150a3d72be0818235c2b42f921cb1ad39107d11bb2e7f605fbdc7bc5",
    "text_conditioner.onnx": "693523a9b8e8853a7130676fd0e8189939255411700f0207664715226a26c409",
    "flow_lm_main_int8.onnx": "119e5ce926cadc273508565143c86a7a9cd86450fa99cad6a37a79ba50f9db02",
    "flow_lm_flow_int8.onnx": "53c50fc75f892687920c316513715bfbefbdb3b7642786e287c7971df53edb26",
    "mimi_decoder_int8.onnx": "691f89f074585c828914cecd5396e30e0e2a14dbfa4890bd1b5806d303daeb4e",
}
ASR_DIR = MODELS / f"whisper-turbo-{ASR_REV[:8]}"
SR = 24000
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
MIN_REF_SEC = 8.0
GOOD_REF_SEC = 20.0
SEED = 20260101
# Passos por tentativa: começa mais rápido (10) e sobe se a conferência reprovar.
# A conferência por Whisper garante o mesmo texto; 10 passos já passa na maioria dos trechos.
STEP_SCHEDULE = (10, 14, 16)
TRIES = 4
UNIT_CHARS = 190  # frases faladas juntas (~13 s): gerar 13 s custa quase o mesmo que gerar 3 s
# O motor leve só aproveita um núcleo por frase: rende mais falar algumas ao mesmo tempo do que dar mais núcleos a uma.
# Com 4 threads, falar 2 por vez foi de 7% a 28% mais rápido do que 1 em oito máquinas diferentes.
SPEAKERS = max(1, min(3, (os.cpu_count() or 4) // 2))
SPEED = 0.95  # um pouco mais calmo que a gravação de referência: quem assiste acompanha a tela junto


def log(msg: str) -> None:
    print(f"[voz] {msg}", flush=True)


def leave(code: int) -> None:
    """Termina o processo na hora. No encerramento normal, e às vezes também no os._exit, o Windows chama a limpeza das
    bibliotecas da placa de vídeo, e elas caem (0xc0000409) com tudo já pronto: o comando parecia ter falhado."""
    sys.stdout.flush()
    sys.stderr.flush()
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.kernel32.TerminateProcess(ctypes.c_void_p(-1), code)  # -1: este processo
    os._exit(code)


def fail(msg: str, code: int = 1) -> None:
    print(f"[voz] ERRO: {msg}", file=sys.stderr, flush=True)
    leave(code)


def low_priority() -> None:
    """Roda com prioridade baixa: usa a CPU livre sem travar o computador."""
    try:
        if sys.platform == "win32":
            import ctypes

            ctypes.windll.kernel32.SetPriorityClass(ctypes.c_void_p(-1), 0x4000)  # -1: este processo; BELOW_NORMAL
        else:
            os.nice(10)
    except Exception:
        pass


def device() -> str:
    want = (os.environ.get("FV_VOICE_DEVICE") or "").lower()
    if want in {"cpu", "cuda"}:
        return want
    import torch

    if torch.cuda.is_available():
        return "cuda"
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


# --------------------------------------------------------------------------- #
# modelos                                                                     #
# --------------------------------------------------------------------------- #

def ready() -> bool:
    tts_ok = (TTS_DIR / ".ok").is_file() if ENGINE == "omni" else (POCKET_DIR / ".ok").is_file()
    return tts_ok and (ASR_DIR / ".ok").is_file()


def sha256(path: Path) -> str:
    import hashlib

    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def fetch_pocket(endpoint: str) -> None:
    import urllib.request

    if (POCKET_DIR / ".ok").is_file():
        return
    POCKET_DIR.mkdir(parents=True, exist_ok=True)
    log("baixando o modelo de voz leve (Pocket TTS, ~165 MB), só na primeira vez, sem login...")
    for name, digest in POCKET_FILES.items():
        dest = POCKET_DIR / name
        if dest.is_file() and sha256(dest) == digest:
            continue
        url = f"{endpoint}/{POCKET_REPO}/resolve/{POCKET_REV}/onnx/portuguese/{name}"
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
            fail(f"não consegui baixar {name} ({err}). Sem acesso ao huggingface.co? Defina HF_ENDPOINT para um espelho.")
    (POCKET_DIR / ".ok").write_text(POCKET_REV, encoding="utf-8")


def cmd_fetch() -> int:
    from huggingface_hub import snapshot_download

    endpoint = os.environ.get("HF_ENDPOINT") or None
    if ENGINE == "pocket":
        fetch_pocket((endpoint or "https://huggingface.co").rstrip("/"))
    todo = [(ASR_REPO, ASR_REV, ASR_DIR, "conferência da fala (Whisper turbo, ~1,6 GB)")]
    if ENGINE == "omni":
        todo.insert(0, (TTS_REPO, TTS_REV, TTS_DIR, "voz (OmniVoice, ~3,3 GB)"))
    for repo, rev, dest, label in todo:
        if (dest / ".ok").is_file():
            continue
        log(f"baixando o modelo de {label}, só na primeira vez, sem login...")
        err: Exception | None = None
        for attempt in range(3):
            try:
                # local_dir: cópia real (no Windows o cache com links simbólicos exige admin); revisão fixa
                snapshot_download(repo, revision=rev, local_dir=str(dest), endpoint=endpoint)
                err = None
                break
            except Exception as exc:
                err = exc
                time.sleep(3 * (attempt + 1))
        if err is not None:
            fail(f"não consegui baixar {repo} ({err}). Sem acesso ao huggingface.co? Defina HF_ENDPOINT para um espelho.")
        (dest / ".ok").write_text(rev, encoding="utf-8")
    log("modelos de voz prontos")
    return 0


def _generate_iterative_unpadded(self: Any, task: Any, gen_config: Any) -> list:
    """Mesmo laço do OmniVoice 0.2.1 (_generate_iterative), sem o acolchoamento do CFG.

    O original junta, num lote só, a passagem condicionada (texto + referência + alvo, ~420 tokens)
    e a sem condição (só o alvo, ~150 tokens) ACOLCHOADA até o tamanho da primeira: ~2/3 dessa
    metade era conta jogada fora a cada passo. Aqui cada uma roda no próprio tamanho. As posições,
    as máscaras e a ordem de sorteio são as mesmas, então o resultado é o mesmo com menos conta."""
    import math

    import torch
    from omnivoice.models.omnivoice import _get_time_steps, _gumbel_sample

    C, mask_id = self.config.num_audio_codebook, self.config.audio_mask_id
    steps = gen_config.num_step
    ts = _get_time_steps(t_start=0.0, t_end=1.0, num_step=steps, t_shift=gen_config.t_shift).tolist()
    layer_ids = torch.arange(C, device=self.device).view(1, -1, 1)
    guided = gen_config.guidance_scale != 0
    out = []
    for i in range(task.batch_size):
        inp = self._prepare_inference_inputs(task.texts[i], task.target_lens[i], task.ref_texts[i], task.ref_audio_tokens[i], task.langs[i], task.instructs[i], gen_config.denoise)
        c_ids, c_amask = inp["input_ids"].clone(), inp["audio_mask"]
        c_len, t_len = c_ids.size(2), task.target_lens[i]
        u_ids, u_amask = c_ids[..., -t_len:].clone(), c_amask[..., -t_len:]
        c_att = torch.ones((1, 1, c_len, c_len), dtype=torch.bool, device=self.device)
        u_att = torch.ones((1, 1, t_len, t_len), dtype=torch.bool, device=self.device)
        tokens = torch.full((1, C, t_len), mask_id, dtype=torch.long, device=self.device)
        total = rem = t_len * C
        sched = []
        for step in range(steps):
            num = rem if step == steps - 1 else min(math.ceil(total * (ts[step + 1] - ts[step])), rem)
            sched.append(int(num))
            rem -= int(num)
        for step in range(steps):
            k = sched[step]
            if k <= 0:
                continue
            c_logits = self(input_ids=c_ids, audio_mask=c_amask, attention_mask=c_att).logits.to(torch.float32)[:, :, c_len - t_len : c_len, :]
            u_logits = self(input_ids=u_ids, audio_mask=u_amask, attention_mask=u_att).logits.to(torch.float32) if guided else c_logits
            pred, scores = self._predict_tokens_with_scoring(c_logits, u_logits, gen_config)
            scores = scores - (layer_ids * gen_config.layer_penalty_factor)
            if gen_config.position_temperature > 0.0:
                scores = _gumbel_sample(scores, gen_config.position_temperature)
            scores.masked_fill_(tokens != mask_id, -float("inf"))
            _, idx = torch.topk(scores.flatten(), k)
            flat = tokens.flatten()
            flat[idx] = pred.flatten()[idx]
            tokens = flat.view_as(tokens)
            c_ids[:, :, c_len - t_len : c_len] = tokens
            u_ids[:, :, :t_len] = tokens
        out.append(tokens[0])
    return out


_tts = None
_asr = None


def offline() -> None:
    """Modelos já estão no disco: nada de rede depois do download. Precisa valer ANTES de importar as bibliotecas de voz:
    na importação elas consultam o huggingface.co (~18 s a mais por vídeo, e erro em rede que bloqueia o site)."""
    import logging

    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    os.environ["TQDM_DISABLE"] = "1"  # nada para baixar: as barras só sujam a saída
    logging.getLogger("kernels").setLevel(logging.ERROR)


def tts() -> Any:
    global _tts
    if _tts is None and ENGINE == "pocket":
        from pocket_onnx import PocketOnnx

        if not ready():
            fail("modelos de voz não baixados. Rode: node <skill>/scripts/fv.mjs voice setup", 3)
        _tts = PocketOnnx(POCKET_DIR)
    if _tts is None:
        import torch
        from omnivoice import OmniVoice

        if not ready():
            fail("modelos de voz não baixados. Rode: node <skill>/scripts/fv.mjs voice setup", 3)
        dev = device()
        if dev == "cpu":
            torch.set_num_threads(max(2, (os.cpu_count() or 4) // 2))  # ~núcleos físicos
        # use_kernels=False: sem baixar "kernels" (código remoto) do Hub em tempo de execução
        dtype = torch.float32
        if dev == "mps":
            dtype = torch.float16
        elif dev == "cuda" and torch.cuda.get_device_properties(0).total_memory < 5.5 * 1024**3:
            dtype = torch.float16  # placa pequena: fp16 para caber (fp32 usa ~4 GB)
        # fp32 na GPU de propósito: nas GTX 16xx o fp16 foi 5,6x MAIS LENTO (medido: 30 s x 5,4 s por cena)
        _tts = OmniVoice.from_pretrained(str(TTS_DIR), device_map=dev, dtype=dtype, use_kernels=False)
        # mesmo áudio do laço original (medido: idêntico com a mesma semente), 1,6x mais rápido na CPU
        from omnivoice.models.omnivoice import OmniVoice as _OV

        _OV._generate_iterative = _generate_iterative_unpadded
    return _tts


def _enable_nvidia_dlls() -> None:
    """No Windows, as DLLs do CUDA vêm dos pacotes nvidia-* e precisam entrar no caminho de busca."""
    try:
        import importlib.util

        spec = importlib.util.find_spec("nvidia")
        if not spec or not spec.submodule_search_locations:
            return
        root = Path(next(iter(spec.submodule_search_locations)))
        for sub in ("cublas", "cudnn"):
            for d in (root / sub / "bin", root / sub / "lib"):
                if d.is_dir():
                    os.environ["PATH"] = str(d) + os.pathsep + os.environ.get("PATH", "")
                    if sys.platform == "win32" and hasattr(os, "add_dll_directory"):
                        os.add_dll_directory(str(d))
    except Exception:
        pass


def slim(model: Path) -> None:
    """Guarda o Whisper em int8, que é como ele roda na CPU. O arquivo publicado é float16, e a biblioteca refazia esta mesma
    conta a cada abertura: 4 s e 1,9 GB de memória, contra 1 s e 1,1 GB. Se algo falhar (disco cheio, arquivo em uso por
    outra geração), fica o original, que também serve. Formato: `ctranslate2/specs/model_spec.py`, versão 6."""
    import struct

    import numpy as np

    if model.stat().st_size < 1.2e9:
        return
    part = model.with_name("model.bin.part")
    try:
        part.unlink(missing_ok=True)
        with open(model, "rb") as src, open(part, "xb") as dst:

            def read(kind: str) -> tuple:
                return struct.unpack(f"<{kind}", src.read(struct.calcsize(f"<{kind}")))

            def name() -> bytes:
                return src.read(*read("H"))

            def put(*names: bytes) -> None:
                dst.write(b"".join(struct.pack("<H", len(n)) + n for n in names))

            def tensor(n: bytes, dims: tuple, kind: int, data: bytes) -> None:
                put(n)
                dst.write(struct.pack(f"<B{len(dims)}IBI", len(dims), *dims, kind, len(data)) + data)

            version, spec, (revision, count) = *read("I"), name(), read("II")
            if version != 6:
                return
            dst.write(struct.pack("<I", version))
            put(spec)
            dst.write(struct.pack("<I", revision))
            total_at = dst.tell()
            dst.write(struct.pack("<I", 0))
            scales = {}
            for _ in range(count):
                n, dims, (kind, size) = name(), read(f"{read('B')[0]}I"), read("BI")
                data = src.read(size)
                if kind == 4 and len(dims) == 2 and n.endswith(b"/weight\0"):
                    w = np.frombuffer(data, np.float16).reshape(dims).astype(np.float32)
                    top = np.abs(w).max(axis=1)
                    scale = (127 / np.where(top == 0, 127, top)).astype(np.float32)
                    kind, data = 1, np.rint(w * scale[:, None]).astype(np.int8).tobytes()
                    scales[n] = n[:-1] + b"_scale\0"
                    tensor(scales[n], dims[:1], 0, scale.tobytes())
                tensor(n, dims, kind, data)
            aliases = [(name(), name()) for _ in range(*read("I"))]
            aliases += [(alias[:-1] + b"_scale\0", scales[n]) for alias, n in aliases if n in scales]
            dst.write(struct.pack("<I", len(aliases)))
            for pair in aliases:
                put(*pair)
            dst.seek(total_at)
            dst.write(struct.pack("<I", count + len(scales)))
        part.replace(model)
    except OSError:
        pass
    finally:
        try:
            part.unlink(missing_ok=True)
        except OSError:
            pass


def asr() -> Any:
    global _asr
    if _asr is None:
        from faster_whisper import WhisperModel

        # GPU (se houver e as bibliotecas CUDA do faster-whisper estiverem presentes): ~3x mais rápido no int8.
        if ENGINE == "omni" and os.environ.get("FV_WHISPER_DEVICE", "auto") != "cpu":
            try:
                if device() == "cuda":
                    _enable_nvidia_dlls()
                    _asr = WhisperModel(str(ASR_DIR), device="cuda", compute_type="int8_float16", cpu_threads=12)
            except Exception as exc:
                log(f"Whisper na GPU indisponível ({type(exc).__name__}); usando CPU")
                _asr = None
        if _asr is None:
            from ctranslate2 import get_supported_compute_types

            kind = "int8" if "int8" in get_supported_compute_types("cpu") else "auto"  # o Windows em ARM não tem int8
            if kind == "int8":
                slim(ASR_DIR / "model.bin")
            _asr = WhisperModel(str(ASR_DIR), device="cpu", compute_type=kind, cpu_threads=max(2, (os.cpu_count() or 4) // 2))
    return _asr


# --------------------------------------------------------------------------- #
# áudio e texto                                                               #
# --------------------------------------------------------------------------- #

def read_wav(path: Path, sr: int = SR) -> Any:
    import numpy as np
    import soundfile as sf

    a, s = sf.read(str(path), dtype="float32", always_2d=True)
    a = a.mean(axis=1)
    if s != sr:
        from scipy.signal import resample_poly

        g = np.gcd(int(s), sr)
        a = resample_poly(a, sr // g, int(s) // g).astype(np.float32)
    return a


def resample(a: Any, src: int, dst: int) -> Any:
    import numpy as np
    from scipy.signal import resample_poly

    g = np.gcd(src, dst)
    return resample_poly(a, dst // g, src // g).astype(np.float32)


def speech_bounds(a: Any, sr: int) -> tuple[float, float]:
    import numpy as np

    hop = int(0.02 * sr)
    n = len(a) // hop
    if n == 0:
        return 0.0, len(a) / sr
    db = 20 * np.log10(np.sqrt((a[: n * hop].reshape(n, hop) ** 2).mean(axis=1)) + 1e-9)
    idx = np.flatnonzero(db > db.max() - 35)
    if not len(idx):
        return 0.0, len(a) / sr
    return idx[0] * hop / sr, (idx[-1] + 1) * hop / sr


def number_pause(a: Any, sr: int, heard: list[Any]) -> float:
    """A maior pausa, em segundos, no meio de um número. O reconhecedor escreve "468" até quando a voz diz "quatrocentos e
    sessenta... e oito": quem mostra a quebra é o som. Código lido em grupos (CPF, protocolo) tem pausa de propósito."""
    import numpy as np

    tokens: list[list[Any]] = []  # "48" e ".217," são o mesmo número
    for w in heard:
        if tokens and not w.word.startswith(" "):
            tokens[-1] = [tokens[-1][0] + w.word, tokens[-1][1], w.end]
        else:
            tokens.append([w.word, w.start, w.end])
    hop = sr // 100
    env = np.sqrt((a[: len(a) // hop * hop].reshape(-1, hop) ** 2).mean(axis=1))
    worst = 0
    for word, start, end in tokens:
        digits = re.sub(r"\D", "", word)
        if not 3 <= len(digits) <= 6 or digits[0] == "0" or re.search(r"\d[-/:]\d", word):
            continue
        loud = np.flatnonzero(env[max(0, int(start * 100)) : int(end * 100)] > env.max() * 0.02)
        gaps = np.diff(loud)[12:-12]  # com som dos dois lados: a vírgula depois do número não é quebra
        worst = max(worst, int(gaps.max()) - 1 if len(gaps) else 0)
    return worst / 100


def transcribe(a: Any, sr: int, words: bool = False) -> Any:
    """Texto (words=False) ou lista de palavras com inicio/fim em segundos (words=True)."""
    a16 = resample(a, sr, 16000)
    segs, _ = asr().transcribe(a16, language="pt", beam_size=5, condition_on_previous_text=False, word_timestamps=words)
    segs = list(segs)
    if words:
        return [w for s in segs for w in (s.words or [])]
    return " ".join(s.text.strip() for s in segs).strip()


def hear(takes: Iterable[tuple[Any, Any]]) -> Iterator[tuple[Any, Any, list[Any]]]:
    """(etiqueta, áudio) -> (etiqueta, áudio, palavras ouvidas, com o tempo contado do começo do áudio). Vários áudios por
    passada do Whisper: ele sempre processa 30 s, e conferir 5 s custa o mesmo que 28 s."""
    import numpy as np

    pause, window, t = np.zeros(int(0.5 * SR), dtype=np.float32), [], 0.0

    def listen() -> Iterator[tuple[Any, Any, list[Any]]]:
        words = transcribe(np.concatenate([x for _, y, _ in window for x in (y, pause)]), SR, words=True)
        for tag, y, a in window:
            yield tag, y, [replace(w, start=w.start - a, end=w.end - a) for w in words if a - 0.3 <= (w.start + w.end) / 2 <= a + len(y) / SR + 0.3]

    for tag, y in takes:
        if window and t + len(y) / SR > 28.0:
            yield from listen()
            window, t = [], 0.0
        window.append((tag, y, t))
        t += (len(y) + len(pause)) / SR
    if window:
        yield from listen()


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


def pick_prompt(a: Any, sr: int) -> tuple[Any, str, float]:
    """Melhor trecho de referência: frases inteiras com 5 a 10 s de fala, transcrição exata do que
    foi dito (Whisper), terminando numa pausa. Devolve (áudio, texto, segundos)."""
    import numpy as np

    words = transcribe(a, sr, words=True)
    if not words:
        fail("não consegui entender a gravação. Grave de novo, perto do microfone, num lugar silencioso.")
    best = None
    for i in range(len(words)):
        if i > 0 and words[i].start - words[i - 1].end < 0.25 and not words[i - 1].word.strip().endswith((".", "!", "?", ",")):
            continue  # começa só no início de frase ou depois de pausa
        for j in range(i, len(words)):
            dur = words[j].end - words[i].start
            if dur > 10.5:
                break
            gap_after = (words[j + 1].start - words[j].end) if j + 1 < len(words) else 1.0
            ends = words[j].word.strip().endswith((".", "!", "?")) or gap_after > 0.35
            if dur >= 5.0 and ends:
                probs = [getattr(w, "probability", 1.0) for w in words[i : j + 1]]
                score = float(np.mean(probs)) + 0.02 * min(dur, 9.0)  # confiante e perto de 9 s
                if best is None or score > best[0]:
                    best = (score, i, j)
    if best is None:  # fala corrida sem pausas: usa os primeiros ~9 s
        j = max(k for k in range(len(words)) if words[k].end - words[0].start <= 10.5)
        best = (0, 0, j)
    _, i, j = best
    s0, s1 = max(0.0, words[i].start - 0.08), words[j].end + 0.12
    text = "".join(w.word for w in words[i : j + 1]).strip()
    return a[int(s0 * sr) : int(s1 * sr)].copy(), text, s1 - s0


def voice_prompt(name: str) -> Any:
    """Prompt de clonagem, calculado uma vez e reaproveitado (omni: tokens + transcrição; pocket: impressão + frase-guia)."""
    if ENGINE == "pocket":
        return pocket_prompt(name)
    import torch
    from omnivoice.models.omnivoice import VoiceClonePrompt

    d = voice_dir(name)
    cache = d / f"prompt-omni-{TTS_REV[:8]}.pt"
    model = tts()
    if cache.is_file():
        data = torch.load(cache, map_location="cpu", weights_only=True)
        return VoiceClonePrompt(ref_audio_tokens=data["tokens"].to(model.device), ref_text=data["text"], ref_rms=float(data["rms"]))
    ref = d / "reference.wav"
    if not ref.is_file():
        fail(f"a voz '{name}' não existe. Vozes: {', '.join(v['name'] for v in list_voices()) or 'nenhuma'}", 4)
    clip, text, sec = pick_prompt(read_wav(ref), SR)
    import soundfile as sf

    sf.write(str(d / "prompt.wav"), clip, SR, subtype="PCM_16")
    (d / "prompt.txt").write_text(text, encoding="utf-8")
    log(f"trecho de referência: {sec:.1f}s - \"{text}\"")
    p = model.create_voice_clone_prompt((torch.from_numpy(clip), SR), ref_text=text)
    torch.save({"tokens": p.ref_audio_tokens.cpu(), "text": p.ref_text, "rms": float(getattr(p, "ref_rms", 0.1) or 0.1)}, cache)
    return p


def pocket_prompt(name: str) -> Any:
    import numpy as np

    d = voice_dir(name)
    model = tts()
    cache = d / f"prompt-pocket-{POCKET_REV[:8]}-2.npz"
    if cache.is_file():
        data = np.load(cache)
        return model.voice_state(data["emb"]), data["lead"] if data["lead"].size else None
    ref = d / "reference.wav"
    if not ref.is_file():
        fail(f"a voz '{name}' não existe. Vozes: {', '.join(v['name'] for v in list_voices()) or 'nenhuma'}", 4)
    a = read_wav(ref)
    s0, _ = speech_bounds(a, SR)
    a = a[max(0, int((s0 - 0.1) * SR)) :][: 30 * SR]
    emb = model.encode_voice((a * (0.9 / max(float(abs(a).max()), 1e-6))).astype("float32"))
    state = model.voice_state(emb)
    # todas as frases continuam a frase-guia: ela precisa ter saído inteira
    with ThreadPoolExecutor(SPEAKERS) as pool:
        leads = hear(pool.map(lambda i: model.lead(state, SEED + i), range(10)))
        lead = next((x for x, _, heard in leads if errors(model.LEAD, "".join(w.word for w in heard)) == 0), None)
    np.savez(cache, emb=emb, lead=np.zeros(0) if lead is None else lead)
    return state, lead


def synth(text: str, prompt: Any, attempt: int) -> Any:
    import numpy as np

    model, seed = tts(), SEED + 1000 * attempt
    if ENGINE == "pocket":  # repetir com o sorteio contido repete o erro: a segunda tentativa em diante varia mais
        return model.generate(text, prompt, seed, 0.3 if attempt == 0 else 0.6)
    import torch

    torch.manual_seed(seed)
    steps = STEP_SCHEDULE[min(attempt, len(STEP_SCHEDULE) - 1)]
    return np.asarray(model.generate(text=text, language="pt", voice_clone_prompt=prompt, num_step=steps, speed=SPEED)[0], dtype=np.float32).reshape(-1)


# --------------------------------------------------------------------------- #
# comandos                                                                    #
# --------------------------------------------------------------------------- #

def cmd_check() -> int:
    info: dict[str, Any] = {"python": sys.version.split()[0], "fvHome": str(FV_HOME), "engine": ENGINE}
    try:
        import faster_whisper  # noqa: F401

        if ENGINE == "omni":
            import omnivoice  # noqa: F401
            import torch

            info["device"] = "cuda" if torch.cuda.is_available() else "cpu"
        else:
            import onnxruntime  # noqa: F401

            info["device"] = "cpu"
        info["deps"] = True
    except Exception as exc:
        info["deps"] = False
        info["depsError"] = f"{type(exc).__name__}: {exc}"
    info["model"] = ready()
    info["voices"] = list_voices()
    print(json.dumps(info, ensure_ascii=False))
    return 0


def cmd_create(name: str, audio_paths: list[str], consent: str, source: str) -> int:
    import numpy as np
    import soundfile as sf

    if not NAME_RE.match(name):
        fail("nome inválido: use letras minúsculas, números, - ou _ (ex.: maria)")
    if not consent.strip():
        fail("falta o consentimento: a voz precisa ser sua ou de alguém que autorizou o uso.")
    if not ready():
        fail("modelos de voz não baixados. Rode: node <skill>/scripts/fv.mjs voice setup", 3)
    low_priority()
    full = np.concatenate([read_wav(Path(p)) for p in audio_paths])
    if float(np.max(np.abs(full)) if len(full) else 0) < 0.02:
        fail("a gravação está muda ou baixa demais. Confira o microfone e grave de novo.")
    s0, s1 = speech_bounds(full, SR)
    if s1 - s0 < MIN_REF_SEC:
        fail(f"só há {s1 - s0:.1f}s de fala; grave de 15 a 30 segundos falando normalmente.")
    d = voice_dir(name)
    d.mkdir(parents=True, exist_ok=True)
    for old in d.iterdir():
        if old.name != "profile.json" and old.suffix in {".npy", ".npz", ".pt", ".safetensors", ".mp3", ".txt"} or old.name == "prompt.wav":
            old.unlink(missing_ok=True)
    sf.write(str(d / "reference.wav"), full, SR, subtype="PCM_16")
    t0 = time.time()
    voice_prompt(name)
    speech = s1 - s0
    profile = {
        "name": name,
        "engine": ENGINE,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "speechSeconds": round(speech, 1),
        "quality": "ótima" if speech >= GOOD_REF_SEC else "boa",
        "source": source,
        "consent": consent.strip(),
    }
    (d / "profile.json").write_text(json.dumps(profile, ensure_ascii=False, indent=2), encoding="utf-8")
    log(f"voz '{name}' clonada em {time.time() - t0:.0f}s.")
    print(json.dumps(profile, ensure_ascii=False))
    return 0


def cmd_speak(name: str, jobs_file: str) -> int:
    """Fala cada frase com a voz da pessoa e confere. jobs: [{id, group, text, say, dst}], com `text` como aparece
    escrito e `say` por extenso. Cada frase aprovada vira <dst> (WAV) e <dst>.json (tempo das palavras) na hora:
    se o processo for interrompido, quem chamou refaz só o que falta."""
    import numpy as np
    import soundfile as sf

    low_priority()
    jobs = json.loads(Path(jobs_file).read_text(encoding="utf-8"))
    t0 = time.time()
    loader = threading.Thread(target=asr)  # as duas redes carregam ao mesmo tempo
    loader.start()
    tts()
    loader.join()
    prompt = voice_prompt(name)
    log(f"voz '{name}' carregada em {time.time() - t0:.0f}s (motor {ENGINE}, {device() if ENGINE == 'omni' else 'cpu'})")
    tries = 6 if ENGINE == "pocket" else TRIES
    best: dict[str, tuple[int, str, Any, list[dict[str, Any]]]] = {}
    broken = 50  # número dito com uma pausa no meio: pior que letra trocada, melhor que número errado
    left = {j["id"]: j for j in jobs}  # ainda sem fala aprovada

    def speak(unit: list[dict[str, Any]], attempt: int) -> Any:
        y = synth(" ".join(j["say"] for j in unit), prompt, attempt)
        return y[: int((speech_bounds(y, SR)[1] + 0.12) * SR)]

    def cut(y: Any, a: float, b: float) -> float | None:
        """Meio do silêncio entre duas frases; None se elas saíram coladas."""
        hop = int(0.01 * SR)
        i0, i1 = max(0, int(a * SR) // hop - 6), int(b * SR) // hop + 6
        env = np.array([float(np.sqrt((y[i * hop : (i + 1) * hop] ** 2).mean() + 1e-12)) for i in range(i0, min(i1, len(y) // hop))])
        if not len(env):
            return None
        smooth = np.convolve(env, np.ones(5) / 5, mode="same")
        i = int(smooth.argmin())
        return (i0 + i + 0.5) * hop / SR if smooth[i] < float(np.abs(y).max()) * 0.03 else None

    def pieces(unit: list[dict[str, Any]], y: Any, heard: list[Any]) -> Iterator[tuple[dict[str, Any], Any, list[Any], float]]:
        """(frase, áudio dela, palavras dela, onde ela começa), para as frases faladas juntas. Frase colada na vizinha fica
        de fora: é falada de novo, sozinha."""
        if len(unit) == 1:
            yield unit[0], y, heard, 0.0
            return
        raw = [{"word": w.word.strip(), "startMs": w.start * 1000, "endMs": w.end * 1000} for w in heard]
        timed = align(" ".join(j["text"] for j in unit), raw)
        edges, k = [0.0], 0
        for j in unit[:-1]:
            k += len([w for w in j["text"].split() if fold(w)])
            c = cut(y, timed[k - 1]["endMs"] / 1000, timed[k]["startMs"] / 1000) if k < len(timed) else None
            edges.append(c if c is not None else -1.0)
        edges.append(len(y) / SR)
        for j, a, b in zip(unit, edges, edges[1:]):
            if a >= 0 and b - a >= 0.3:
                yield j, y[int(a * SR) : int(b * SR)], [w for w in heard if a <= (w.start + w.end) / 2 <= b], a

    def save(job: dict[str, Any]) -> None:
        bad, _, y, words = best[job["id"]]
        dst = Path(job["dst"])
        dst.parent.mkdir(parents=True, exist_ok=True)
        y = y * min(1.0, 0.95 / (float(np.max(np.abs(y))) or 1.0))
        sf.write(str(dst), y, SR, subtype="PCM_16")
        meta = Path(f"{dst}.json")
        meta.with_suffix(".part").write_text(json.dumps({"words": words, "letras": bad}, ensure_ascii=False), encoding="utf-8")
        os.replace(meta.with_suffix(".part"), meta)
        del left[job["id"]]
        if len(left) % 10 == 0:
            log(f"{len(jobs) - len(left)} de {len(jobs)} frases faladas e conferidas")

    def check(takes: Iterable[tuple[list[dict[str, Any]], Any]], attempt: int) -> list[tuple[list[dict[str, Any]], Any]]:
        """Confere, grava as frases aprovadas e devolve as falas em dúvida."""
        doubt = []
        for unit, y, heard in hear(takes):
            for j, part, words, at in pieces(unit, y, heard):
                said = "".join(w.word for w in words).strip()
                split = number_pause(part, SR, [replace(w, start=w.start - at, end=w.end - at) for w in words]) > 0.15
                bad = errors(j["text"], said) + (broken if split else 0)
                if j["id"] not in best or bad < best[j["id"]][0]:
                    timed = align(j["text"], [{"word": w.word.strip(), "startMs": (w.start - at) * 1000, "endMs": (w.end - at) * 1000} for w in words])
                    if timed:  # o Whisper erra a ponta da frase em até 0,8 s, e o clique espera a última palavra: quem manda é o som
                        a, b = (x * 1000 for x in speech_bounds(part, SR))
                        timed[0].update(startMs=a, endMs=max(a, timed[0]["endMs"]))
                        timed[-1].update(startMs=min(b, timed[-1]["startMs"]), endMs=b)
                    best[j["id"]] = (bad, f'ouvi "{said}"' + (", com uma pausa no meio do número" if split else ""), part, timed)
                # diferença pequena que continua na segunda vez que a frase é falada é do reconhecedor, não da fala
                if j["id"] in left and best[j["id"]][0] <= (1 if attempt == 0 else max(2, int(0.04 * len(j["text"])))):
                    save(j)
            if any(j["id"] in left for j in unit):
                doubt.append((unit, y))
        return doubt

    units: list[list[dict[str, Any]]] = []
    for j in jobs:
        last = units[-1] if units else None
        if ENGINE == "omni" and last and last[-1]["group"] == j["group"] and sum(len(x["say"]) for x in last) + len(j["say"]) <= UNIT_CHARS:
            last.append(j)
        else:
            units.append([j])

    count = 0
    with ThreadPoolExecutor(SPEAKERS) as pool:
        # motor leve: fala as próximas enquanto confere as prontas; na placa de vídeo, uma coisa por vez, para caber na memória
        each = pool.map if ENGINE == "pocket" else map
        for attempt in range(tries):
            if attempt:
                units = [[j] for j in left.values()]
                for j in left.values():
                    log(f"refazendo \"{j['text']}\": {best[j['id']][1] if j['id'] in best else 'colada na frase vizinha'}")
            count += len(units)
            doubt = check(zip(units, each(lambda u: speak(u, attempt), units)), attempt)
            if len(units) > 1:  # o Whisper às vezes pula uma frase bem falada: ouve as duvidosas de novo, com outras vizinhas
                check(reversed(doubt), attempt)
            if not left:
                break
    log(f"{count} gerações, {time.time() - t0:.0f}s")
    if left:
        fail(
            "a voz não conseguiu falar direito estas frases, mesmo repetindo. Reescreva cada uma com outras palavras (ou ensine o nome em `pronounce`):\n  - "
            + "\n  - ".join(f"\"{j['text']}\" ({best[j['id']][1] if j['id'] in best else 'sem fala'})" for j in left.values()),
            5,
        )
    return 0


def cmd_remove(name: str) -> int:
    import shutil

    d = voice_dir(name)
    if not d.is_dir():
        fail(f"a voz '{name}' não existe")
    shutil.rmtree(d)
    log(f"voz '{name}' removida")
    return 0


def main() -> None:
    ap = argparse.ArgumentParser(description="Voz clonada local (OmniVoice / Pocket TTS) do /feature-video")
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
    if a.cmd != "fetch":
        offline()
    handlers = {
        "check": cmd_check,
        "fetch": cmd_fetch,
        "create": lambda: cmd_create(a.name, a.audio, a.consent, a.source),
        "speak": lambda: cmd_speak(a.name, a.jobs),
        "remove": lambda: cmd_remove(a.name),
    }
    leave(handlers[a.cmd]())


if __name__ == "__main__":
    main()
