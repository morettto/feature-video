#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
voice_clone.py - voz clonada local, gratuita e sem login para o /feature-video.

Dois motores, escolhidos pelo hardware (fv.mjs decide; FV_VOICE_ENGINE forca):
  omni    OmniVoice: GPU NVIDIA ou CPU forte. Voz praticamente igual a real.
  pocket  Pocket TTS ONNX int8: qualquer notebook (2 nucleos, 0,5 GB de RAM). Timbre parecido.
Nos dois, cada cena e conferida pelo Whisper e as legendas usam os tempos medidos na fala final.

Motor omni: OmniVoice (k2-fsa, Apache-2.0, 0,6B). No benchmark Higgs-Multilingual (protocolo
Seed-TTS-Eval) e o modelo aberto com maior similaridade de voz no conjunto geral e erro de
palavras mais baixo em portugues. Medido aqui contra a voz real do usuario (verificador
WavLM-large do Seed-TTS-Eval): 95% do teto real x real, 0% de palavras erradas.

Garantias:
  - mesma voz em todo video: referencia (5 a 10 s de fala, com a transcricao exata) fixada
    UMA vez em voices/<nome>/prompt.*; semente fixa por cena;
  - fala conferida: cada cena e transcrita pelo Whisper large-v3-turbo e comparada letra a
    letra (com acentos) com o roteiro; se divergir, a cena e refeita com outra semente;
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
import time
import unicodedata
import warnings
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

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
NUM_STEP = 16  # teto de passos (fidelidade de referencia)
# Passos por tentativa: comeca mais rapido (10) e sobe se a conferencia reprovar.
# A conferencia por Whisper garante o mesmo texto; 10 passos ja passa na maioria dos trechos.
STEP_SCHEDULE = (10, 14, 16)
MAX_CER = 0.04  # tolerancia da conferencia (com acentos); acima disso a cena e refeita
TRIES = 3
SPEED = 0.95  # um pouco mais calmo que a gravacao de referencia: quem assiste acompanha a tela junto


def log(msg: str) -> None:
    print(f"[voz] {msg}", flush=True)


def fail(msg: str, code: int = 1) -> None:
    print(f"[voz] ERRO: {msg}", file=sys.stderr, flush=True)
    sys.exit(code)


def low_priority() -> None:
    """Roda com prioridade baixa: usa a CPU livre sem travar o computador."""
    try:
        if sys.platform == "win32":
            import ctypes

            ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)  # BELOW_NORMAL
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
    log("baixando o modelo de voz leve (Pocket TTS, ~165 MB), so na primeira vez, sem login...")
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
            fail(f"nao consegui baixar {name} ({err}). Sem acesso ao huggingface.co? Defina HF_ENDPOINT para um espelho.")
    (POCKET_DIR / ".ok").write_text(POCKET_REV, encoding="utf-8")


def cmd_fetch() -> int:
    from huggingface_hub import snapshot_download

    endpoint = os.environ.get("HF_ENDPOINT") or None
    if ENGINE == "pocket":
        fetch_pocket((endpoint or "https://huggingface.co").rstrip("/"))
    todo = [(ASR_REPO, ASR_REV, ASR_DIR, "conferencia da fala (Whisper turbo, ~1,6 GB)")]
    if ENGINE == "omni":
        todo.insert(0, (TTS_REPO, TTS_REV, TTS_DIR, "voz (OmniVoice, ~3,3 GB)"))
    for repo, rev, dest, label in todo:
        if (dest / ".ok").is_file():
            continue
        log(f"baixando o modelo de {label}, so na primeira vez, sem login...")
        err: Exception | None = None
        for attempt in range(3):
            try:
                # local_dir: copia real (no Windows o cache com links simbolicos exige admin); revisao fixa
                snapshot_download(repo, revision=rev, local_dir=str(dest), endpoint=endpoint)
                err = None
                break
            except Exception as exc:
                err = exc
                time.sleep(3 * (attempt + 1))
        if err is not None:
            fail(f"nao consegui baixar {repo} ({err}). Sem acesso ao huggingface.co? Defina HF_ENDPOINT para um espelho.")
        (dest / ".ok").write_text(rev, encoding="utf-8")
    log("modelos de voz prontos")
    return 0


def _generate_iterative_unpadded(self: Any, task: Any, gen_config: Any) -> list:
    """Mesmo laco do OmniVoice 0.2.1 (_generate_iterative), sem o acolchoamento do CFG.

    O original junta, num lote so, a passagem condicionada (texto + referencia + alvo, ~420 tokens)
    e a sem condicao (so o alvo, ~150 tokens) ACOLCHOADA ate o tamanho da primeira: ~2/3 dessa
    metade era conta jogada fora a cada passo. Aqui cada uma roda no proprio tamanho. As posicoes,
    as mascaras e a ordem de sorteio sao as mesmas, entao o resultado e o mesmo com menos conta."""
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
    """Modelos ja estao no disco: nada de rede depois do download (privacidade e robustez)."""
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"


def tts() -> Any:
    global _tts
    if _tts is None and ENGINE == "pocket":
        from pocket_onnx import PocketOnnx

        if not ready():
            fail("modelos de voz nao baixados. Rode: node <skill>/scripts/fv.mjs voice setup", 3)
        _tts = PocketOnnx(POCKET_DIR, temperature=0.3, threads=max(2, min(4, (os.cpu_count() or 4) // 2)))
    if _tts is None:
        import torch
        from omnivoice import OmniVoice

        if not ready():
            fail("modelos de voz nao baixados. Rode: node <skill>/scripts/fv.mjs voice setup", 3)
        offline()
        dev = device()
        if dev == "cpu":
            torch.set_num_threads(max(2, (os.cpu_count() or 4) // 2))  # ~nucleos fisicos
        # use_kernels=False: sem baixar "kernels" (codigo remoto) do Hub em tempo de execucao
        dtype = torch.float32
        if dev == "mps":
            dtype = torch.float16
        elif dev == "cuda" and torch.cuda.get_device_properties(0).total_memory < 5.5 * 1024**3:
            dtype = torch.float16  # placa pequena: fp16 para caber (fp32 usa ~4 GB)
        # fp32 na GPU de proposito: nas GTX 16xx o fp16 foi 5,6x MAIS LENTO (medido: 30 s x 5,4 s por cena)
        _tts = OmniVoice.from_pretrained(str(TTS_DIR), device_map=dev, dtype=dtype, use_kernels=False)
        # mesmo audio do laco original (medido: identico com a mesma semente), 1,6x mais rapido na CPU
        from omnivoice.models.omnivoice import OmniVoice as _OV

        _OV._generate_iterative = _generate_iterative_unpadded
    return _tts


def _enable_nvidia_dlls() -> None:
    """No Windows, as DLLs do CUDA vem dos pacotes nvidia-* e precisam entrar no caminho de busca."""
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


def asr() -> Any:
    global _asr
    if _asr is None:
        from faster_whisper import WhisperModel

        offline()
        # GPU (se houver e as bibliotecas CUDA do faster-whisper estiverem presentes) e ~3x mais rapido no int8.
        if ENGINE == "omni" and os.environ.get("FV_WHISPER_DEVICE", "auto") != "cpu":
            try:
                if device() == "cuda":
                    _enable_nvidia_dlls()
                    _asr = WhisperModel(str(ASR_DIR), device="cuda", compute_type="int8_float16", cpu_threads=12)
            except Exception as exc:
                log(f"Whisper na GPU indisponivel ({type(exc).__name__}); usando CPU")
                _asr = None
        if _asr is None:
            _asr = WhisperModel(str(ASR_DIR), device="cpu", compute_type="int8", cpu_threads=max(2, (os.cpu_count() or 4) // 2))
    return _asr


# --------------------------------------------------------------------------- #
# audio e texto                                                               #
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


_UN = "zero um dois três quatro cinco seis sete oito nove dez onze doze treze catorze quinze dezesseis dezessete dezoito dezenove".split()
_DEZ = "_ _ vinte trinta quarenta cinquenta sessenta setenta oitenta noventa".split()
_CEM = "_ cento duzentos trezentos quatrocentos quinhentos seiscentos setecentos oitocentos novecentos".split()
_MES = "_ janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro".split()
_ORD = "_ primeiro segundo terceiro quarto quinto sexto sétimo oitavo nono décimo".split()


def num_pt(n: int, fem: bool = False) -> str:
    """Numero por extenso (0 a 999 999 999)."""
    if n >= 1_000_000:
        head = "um milhão" if n // 1_000_000 == 1 else num_pt(n // 1_000_000) + " milhões"
        rest = n % 1_000_000
        return head + ("" if not rest else (" e " if rest <= 100 or rest % 100 == 0 else " ") + num_pt(rest, fem))
    if n >= 1000:
        head = "mil" if n // 1000 == 1 else num_pt(n // 1000, fem) + " mil"
        rest = n % 1000
        return head + ("" if not rest else (" e " if rest <= 100 or rest % 100 == 0 else " ") + num_pt(rest, fem))
    if n >= 100:
        head = "cem" if n == 100 else _CEM[n // 100]
        if fem and n >= 200:
            head = head[:-2] + "as"
        return head + ("" if n % 100 == 0 else " e " + num_pt(n % 100, fem))
    if n >= 20:
        return _DEZ[n // 10] + ("" if n % 10 == 0 else " e " + num_pt(n % 10, fem))
    return {1: "uma", 2: "duas"}.get(n, _UN[n]) if fem else _UN[n]


def digits_pt(t: str) -> str:
    """Codigo lido algarismo por algarismo, com pausa onde havia separador (CPF, telefone, protocolo)."""
    return ", ".join(" ".join(_UN[int(c)] for c in part) for part in re.findall(r"\d+", t))


_FEM = re.compile(r"(?:a|as|ção|ções|são|sões|dade|dades|gem|gens)$")
_MASC = re.compile(r"(?:dias?|mapas?|[eao]mas?)$")


def spoken(t: str) -> str:
    """Texto como deve ser FALADO: todo numero por extenso. O modelo de voz le algarismos de forma instavel
    ("1368" saiu "10368"); por extenso ele so precisa pronunciar palavras."""
    integer = lambda x: int(x.replace(".", ""))
    num = r"\d{1,3}(?:\.\d{3})+(?!\d)|\d+"

    def money(m: re.Match) -> str:
        n, cents, scale = integer(m[1]), int((m[2] or "0").ljust(2, "0")), m[3]
        if scale:
            frac = f" vírgula {plain(m[2])}" if m[2] else ""
            return f"{num_pt(n)}{frac} {scale} " + ("reais" if scale == "mil" else "de reais")
        out = [f"{num_pt(n)} " + ("real" if n == 1 else "reais")] if n or not cents else []
        return " e ".join(out + ([f"{num_pt(cents)} centavo" + ("" if cents == 1 else "s")] if cents else []))

    def plain(x: str) -> str:  # zero a esquerda ou comprido demais = codigo
        return digits_pt(x) if (len(x) > 1 and x[0] == "0") or len(x) > 6 else num_pt(int(x))

    def date(m: re.Match) -> str:
        d, mo = int(m[1]), int(m[2])
        if not (1 <= d <= 31 and 1 <= mo <= 12):
            return m[0]
        return ("primeiro" if d == 1 else num_pt(d)) + f" de {_MES[mo]}" + (f" de {num_pt(int(m[3]))}" if m[3] else "")

    def clock(m: re.Match) -> str:
        h, mi = int(m[1]), int(m[2] or 0)
        return f"{num_pt(h, True)} hora{'' if h == 1 else 's'}" + (f" e {num_pt(mi)} minuto{'' if mi == 1 else 's'}" if mi else "")

    def ordinal(m: re.Match) -> str:
        n = int(m[1])
        if not 1 <= n <= 10:
            return num_pt(n)
        return _ORD[n] if m[2] in "ºo°" else _ORD[n][:-1] + "a"

    def integer_word(m: re.Match) -> str:
        raw, after = m[1], (m[2] or "")
        if "." not in raw and ((len(raw) > 1 and raw[0] == "0") or len(raw) > 6):
            return digits_pt(raw) + after
        word = after.strip().lower()
        return num_pt(integer(raw), bool(_FEM.search(word)) and not _MASC.search(word)) + after

    t = re.sub(rf"R\$\s*({num})(?:,(\d{{1,2}}))?(?:\s+(mil|milhão|milhões|bilhão|bilhões)\b)?", money, t)
    t = re.sub(r"\b(\d{1,2})/(\d{2})(?:/(\d{4}))?\b(?!/)", date, t)
    t = re.sub(r"\b([01]?\d|2[0-3])(?::|h)([0-5]\d)(?!\d)(?:h\b)?", clock, t)
    t = re.sub(r"\b([01]?\d|2[0-3])()h\b", clock, t)
    # CPF, CNPJ, CEP, telefone, processo: grupos de algarismos ligados por separador
    t = re.sub(r"\(\d{2}\)\s*\d{4,5}-?\d{4}|\d+(?:[.\-/]\d+)*(?:-|/)\d+(?:[.\-/]\d+)*", lambda m: digits_pt(m[0]), t)
    t = re.sub(r"\b(\d+)\s?([ºª°])", ordinal, t)
    t = re.sub(r"(\d)\s*%", r"\1 por cento", t)
    t = re.sub(r"(\d)x\b", r"\1 vezes", t)
    t = re.sub(rf"({num}),(\d+)", lambda m: f"{num_pt(integer(m[1]))} vírgula {plain(m[2])}", t)
    t = re.sub(r"\b(\d+)\.(\d{1,2})\b(?!\.?\d)", lambda m: f"{plain(m[1])} ponto {plain(m[2])}", t)
    t = re.sub(r"(?<=[A-Za-zÀ-ÿ])-?(?=\d)|(?<=\d)(?=[A-Za-zÀ-ÿ])", " ", t)
    return re.sub(rf"({num})(\s+[A-Za-zÀ-ÿ]+)?", integer_word, t)


def norm(t: str, accents: bool = True) -> str:
    t = spoken(t).lower()
    if not accents:
        t = "".join(c for c in unicodedata.normalize("NFKD", t) if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^\w\s]", " ", t).split())


_NUM_WORDS = set(_UN + _DEZ + _CEM + ["cem", "mil", "milhão", "milhões"]) - {"_"}


def number_words(t: str) -> list[str]:
    """So os numeros da frase, em ordem ("um" sozinho e artigo, nao conta)."""
    fold = {"uma": "um", "duas": "dois", "quatorze": "catorze", "milhão": "milhões"}
    words = [fold.get(w, re.sub(r"entas$", "entos", w)) for w in norm(t).split()]
    words = [w for w in words if w != "e"]
    is_num = [w in _NUM_WORDS for w in words]
    near = lambda i: (i > 0 and is_num[i - 1]) or (i + 1 < len(words) and is_num[i + 1])
    return [w for i, w in enumerate(words) if is_num[i] and (w != "um" or near(i))]


def mismatch(ref: str, hyp: str) -> float:
    """Erro da fala: diferenca de texto + 1 se algum numero saiu diferente. Um numero trocado muda so 2 ou 3
    letras da frase e passava na tolerancia."""
    return cer(ref, hyp) + (number_words(ref) != number_words(hyp))


def cer(ref: str, hyp: str) -> float:
    a, b = norm(ref), norm(hyp)
    if not a:
        return 0.0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1] / len(a)


def transcribe(a: Any, sr: int, words: bool = False) -> Any:
    """Texto (words=False) ou lista de palavras com inicio/fim em segundos (words=True)."""
    a16 = resample(a, sr, 16000)
    segs, _ = asr().transcribe(a16, language="pt", beam_size=5, condition_on_previous_text=False, word_timestamps=words)
    segs = list(segs)
    if words:
        return [w for s in segs for w in (s.words or [])]
    return " ".join(s.text.strip() for s in segs).strip()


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
    """Melhor trecho de referencia: frases inteiras com 5 a 10 s de fala, transcricao exata do que
    foi dito (Whisper), terminando numa pausa. Devolve (audio, texto, segundos)."""
    import numpy as np

    words = transcribe(a, sr, words=True)
    if not words:
        fail("nao consegui entender a gravacao. Grave de novo, perto do microfone, num lugar silencioso.")
    best = None
    for i in range(len(words)):
        if i > 0 and words[i].start - words[i - 1].end < 0.25 and not words[i - 1].word.strip().endswith((".", "!", "?", ",")):
            continue  # comeca so no inicio de frase ou depois de pausa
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
    """Prompt de clonagem, calculado uma vez e reaproveitado (omni: tokens + transcricao; pocket: impressao)."""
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
        fail(f"a voz '{name}' nao existe. Vozes: {', '.join(v['name'] for v in list_voices()) or 'nenhuma'}", 4)
    clip, text, sec = pick_prompt(read_wav(ref), SR)
    import soundfile as sf

    sf.write(str(d / "prompt.wav"), clip, SR, subtype="PCM_16")
    (d / "prompt.txt").write_text(text, encoding="utf-8")
    log(f"trecho de referencia: {sec:.1f}s - \"{text}\"")
    p = model.create_voice_clone_prompt((torch.from_numpy(clip), SR), ref_text=text)
    torch.save({"tokens": p.ref_audio_tokens.cpu(), "text": p.ref_text, "rms": float(getattr(p, "ref_rms", 0.1) or 0.1)}, cache)
    return p


def pocket_prompt(name: str) -> Any:
    import numpy as np

    d = voice_dir(name)
    model = tts()
    cache = d / f"prompt-pocket-{POCKET_REV[:8]}.npy"
    if cache.is_file():
        return model.voice_state(np.load(cache))
    ref = d / "reference.wav"
    if not ref.is_file():
        fail(f"a voz '{name}' nao existe. Vozes: {', '.join(v['name'] for v in list_voices()) or 'nenhuma'}", 4)
    a = read_wav(ref)
    s0, _ = speech_bounds(a, SR)
    a = a[max(0, int((s0 - 0.1) * SR)) :][: 30 * SR]
    a = (a * (0.9 / max(float(abs(a).max()), 1e-6))).astype("float32")
    emb = model.encode_voice(a)
    np.save(cache, emb)
    return model.voice_state(emb)


def synth(text: str, prompt: Any, seed: int, steps: int = NUM_STEP) -> Any:
    import numpy as np

    model = tts()
    if ENGINE == "pocket":
        return model.generate(text, prompt, seed=seed)
    import torch

    torch.manual_seed(seed)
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
        fail("nome invalido: use letras minusculas, numeros, - ou _ (ex.: moretto)")
    if not consent.strip():
        fail("falta o consentimento: a voz precisa ser sua ou de alguem que autorizou o uso.")
    if not ready():
        fail("modelos de voz nao baixados. Rode: node <skill>/scripts/fv.mjs voice setup", 3)
    low_priority()
    full = np.concatenate([read_wav(Path(p)) for p in audio_paths])
    if float(np.max(np.abs(full)) if len(full) else 0) < 0.02:
        fail("a gravacao esta muda ou baixa demais. Confira o microfone e grave de novo.")
    s0, s1 = speech_bounds(full, SR)
    if s1 - s0 < MIN_REF_SEC:
        fail(f"so ha {s1 - s0:.1f}s de fala; grave de 15 a 30 segundos falando normalmente.")
    d = voice_dir(name)
    d.mkdir(parents=True, exist_ok=True)
    for old in d.iterdir():
        if old.name != "profile.json" and old.suffix in {".npy", ".pt", ".safetensors", ".mp3", ".txt"} or old.name == "prompt.wav":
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
        "quality": "otima" if speech >= GOOD_REF_SEC else "boa",
        "source": source,
        "consent": consent.strip(),
    }
    (d / "profile.json").write_text(json.dumps(profile, ensure_ascii=False, indent=2), encoding="utf-8")
    log(f"voz '{name}' clonada em {time.time() - t0:.0f}s.")
    print(json.dumps(profile, ensure_ascii=False))
    return 0


# Cenas por lote: ~28 s de fala, o que o Whisper confere de uma vez. E tambem o maximo que uma interrupcao perde.
LOT = 5


def cmd_speak(name: str, jobs_file: str) -> int:
    """Fala cada texto com a voz da pessoa e confere a fala. jobs: [{id, text, expectSec, dst, key?}].
    Escreve <jobs>.result.json com {id: {ok, text, key, speechStart, speechEnd, duration, cer, heard}}, atualizado a
    cada lote: se o processo for interrompido, quem chamou retoma so o que falta."""
    import numpy as np
    import soundfile as sf

    low_priority()
    jobs = json.loads(Path(jobs_file).read_text(encoding="utf-8"))
    t0 = time.time()
    tts()
    prompt = voice_prompt(name)
    check = not os.environ.get("FV_VOICE_NO_CHECK")
    if check:
        asr()  # carrega antes, para o tempo de carga nao entrar na conferencia
    t_load = time.time() - t0
    log(f"voz '{name}' carregada em {t_load:.0f}s (motor {ENGINE}, {device() if ENGINE == 'omni' else 'cpu'})")
    result_file = Path(jobs_file + ".result.json")
    results: dict[str, Any] = json.loads(result_file.read_text(encoding="utf-8")) if result_file.exists() else {}
    clock = {"gerar": 0.0, "conferir": 0.0, "geracoes": 0, "conferencias": 0}

    tries = 5 if ENGINE == "pocket" else TRIES

    def steps_for(attempt: int) -> int:
        return STEP_SCHEDULE[min(attempt, len(STEP_SCHEDULE) - 1)]

    def generate(u: dict[str, Any]) -> Any:
        tg = time.time()
        y = synth(u["text"], prompt, SEED + 1000 * u["attempt"] + 37 * u["k"], steps_for(u["attempt"]))
        clock["gerar"] += time.time() - tg
        clock["geracoes"] += 1
        _, s1 = speech_bounds(y, SR)
        return y[: int((s1 + 0.12) * SR)]

    def verify(batch: list[dict[str, Any]]) -> None:
        """Confere varias unidades com UMA passada do Whisper por janela de ate ~28 s.
        (O Whisper sempre processa 30 s: conferir 5 s sozinho custa o mesmo que 28 s.)"""
        gap = int(0.8 * SR)
        i = 0
        while i < len(batch):
            window, spans, t = [], [], 0.0
            while i < len(batch) and (not spans or t + len(batch[i]["y"]) / SR <= 28.0):
                dur = len(batch[i]["y"]) / SR
                window += [batch[i]["y"], np.zeros(gap, dtype=np.float32)]
                spans.append((batch[i], t, t + dur))
                t += dur + gap / SR
                i += 1
            tq = time.time()
            ws = transcribe(np.concatenate(window), SR, words=True)
            clock["conferir"] += time.time() - tq
            clock["conferencias"] += 1
            for u, t0u, t1u in spans:
                mine = [w for w in ws if t0u - 0.3 <= (w.start + w.end) / 2 <= t1u + 0.3]
                u["heard"] = "".join(w.word for w in mine).strip()
                u["words"] = [{"word": w.word.strip(), "start": max(0.0, w.start - t0u), "end": max(0.0, w.end - t0u)} for w in mine if w.word.strip()]
                u["err"] = mismatch(u["text"], u["heard"])

    for at in range(0, len(jobs), LOT):
        lot = jobs[at : at + LOT]
        # Unidade = o que e gerado e conferido de uma vez (pocket: cada frase; omni: a cena inteira).
        units: list[dict[str, Any]] = []
        for job in lot:
            text = spoken(" ".join(str(job["text"]).split()))
            parts = tts().split(text) if ENGINE == "pocket" else [text]
            for k, part in enumerate(parts):
                units.append({"job": str(job["id"]), "k": k, "text": part, "attempt": 0, "best": None})
        pending = units
        while pending:
            for u in pending:
                u["y"] = generate(u)
            if check:
                verify(pending)
            else:
                for u in pending:
                    u.update(heard=u["text"], words=[], err=0.0)
            retry = []
            for u in pending:
                if u["best"] is None or u["err"] < u["best"]["err"]:
                    u["best"] = {k: u[k] for k in ("y", "heard", "words", "err")}
                if u["best"]["err"] > MAX_CER and u["attempt"] + 1 < tries:
                    log(f"{u['job']}: ouvi \"{u['heard']}\" - refazendo")
                    u["attempt"] += 1
                    retry.append(u)
            pending = retry

        for job in lot:
            jid = str(job["id"])
            mine = [u for u in units if u["job"] == jid]
            audio, words, errs, offset = [], [], [], 0.0
            for n, u in enumerate(mine):
                b = u["best"]
                if audio:
                    gap = 0.38 if mine[n - 1]["text"].rstrip()[-1:] in ".!?" else 0.22
                    audio.append(np.zeros(int(gap * SR), dtype=np.float32))
                    offset += gap
                audio.append(b["y"])
                words += [{"word": w["word"], "startMs": round((offset + w["start"]) * 1000, 1), "endMs": round((offset + w["end"]) * 1000, 1)} for w in b["words"]]
                offset += len(b["y"]) / SR
                errs.append(b["err"] * max(1, len(u["text"])))
            y = np.concatenate(audio)
            s0, s1 = speech_bounds(y, SR)
            err = sum(errs) / max(1, sum(max(1, len(u["text"])) for u in mine))
            heard = " ".join(u["best"]["heard"] for u in mine)
            log(f"{jid}: {s1 - s0:.1f}s de fala" + (f", conferencia {100 * max(0.0, 1 - err):.0f}%" if check else ""))
            y = np.concatenate([y, np.zeros(int(0.35 * SR), dtype=np.float32)])
            y = y * min(1.0, 0.95 / (float(np.max(np.abs(y))) or 1.0))
            Path(job["dst"]).parent.mkdir(parents=True, exist_ok=True)
            sf.write(job["dst"], y, SR, subtype="PCM_16")
            # tempos de cada palavra MEDIDOS na fala final: legenda colada na voz
            results[jid] = {"ok": True, "text": str(job["text"]), "key": job.get("key"), "speechStart": round(s0, 3), "speechEnd": round(s1, 3), "duration": round(len(y) / SR, 3), "cer": round(err, 4), "heard": heard, "words": words}
            if err > MAX_CER:
                log(f"{jid}: AVISO - mesmo refeita, a fala nao bateu com o roteiro; reescreva esse trecho com outras palavras (ouvi \"{heard}\")")
        part = result_file.with_suffix(".part")
        part.write_text(json.dumps(results, ensure_ascii=False), encoding="utf-8")
        os.replace(part, result_file)
    clock["carregar"] = t_load
    log(f"tempos: carregar {t_load:.0f}s | gerar {clock['gerar']:.0f}s ({clock['geracoes']} geracoes) | conferir {clock['conferir']:.0f}s ({clock['conferencias']} chamadas)")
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
