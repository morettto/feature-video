#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
generate_tts.py - narracao pt-BR 100% gratuita via edge-tts (vozes neurais da Microsoft).

Le tmp/storyboard.json e, para cada cena, gera:
  tmp/audio/<sceneId>.mp3   -> audio da narracao
  tmp/audio/<sceneId>.json  -> AudioSceneResult (duracao real via ffprobe + timestamps por palavra)

Uso (dentro de .feature-video-studio/):
  node scripts/fv.mjs run tts                  # todas as cenas (cache se texto/voz nao mudaram)
  node scripts/fv.mjs run tts --force          # regenera tudo
  node scripts/fv.mjs run tts --only ca-02     # so uma cena (pode repetir --only)

Nenhuma API paga e usada: apenas o servico gratuito de leitura em voz alta do Edge (edge-tts).
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import inspect
import json
import os
import re
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path
from typing import Any

if sys.platform == "win32":  # WMI lenta em alguns Windows trava platform.machine() (e o import do torch) por ~80s
    import platform as _platform

    _platform._wmi = None  # type: ignore[attr-defined]

for _stream in (sys.stdout, sys.stderr):
    try:  # consoles do Windows (cp1252) quebram com acentos/simbolos sem isso
        _stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass

try:
    import edge_tts
except ImportError:  # pragma: no cover - depende do ambiente
    print("[tts] ERRO: edge-tts nao esta instalado. Rode o setup da skill: node <pasta-da-skill>/scripts/fv.mjs setup", file=sys.stderr)
    sys.exit(2)

STUDIO_ROOT = Path(__file__).resolve().parent.parent
TMP_DIR = STUDIO_ROOT / "tmp"
AUDIO_DIR = TMP_DIR / "audio"
DEFAULT_STORYBOARD = TMP_DIR / "storyboard.json"
DEFAULT_VOICE = "pt-BR-AntonioNeural"
RECOMMENDED_VOICES = ("pt-BR-AntonioNeural", "pt-BR-FranciscaNeural")
SCENE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
MAX_ATTEMPTS = 3


# --------------------------------------------------------------------------- #
# edge-tts                                                                    #
# --------------------------------------------------------------------------- #

def _communicate_params() -> set[str]:
    try:
        return set(inspect.signature(edge_tts.Communicate.__init__).parameters)
    except (TypeError, ValueError):
        return set()


COMMUNICATE_PARAMS = _communicate_params()


def make_communicate(text: str, voice: str, rate: str | None) -> Any:
    """Cria o Communicate pedindo WordBoundary, com fallback seguro para versoes antigas."""
    optional: dict[str, Any] = {}
    if rate and "rate" in COMMUNICATE_PARAMS:
        optional["rate"] = rate
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if proxy and "proxy" in COMMUNICATE_PARAMS:
        optional["proxy"] = proxy
    try:
        return edge_tts.Communicate(text=text, voice=voice, boundary="WordBoundary", **optional)
    except TypeError:
        # Versoes antigas do edge-tts nao aceitam `boundary` (nelas o WordBoundary ja vem por padrao).
        return edge_tts.Communicate(text, voice, **optional)


async def synthesize(text: str, voice: str, rate: str | None, mp3_path: Path) -> list[dict[str, Any]]:
    """Faz o streaming do edge-tts gravando o MP3 e coletando os WordBoundary."""
    communicate = make_communicate(text, voice, rate)
    words: list[dict[str, Any]] = []
    partial = mp3_path.with_name(mp3_path.name + ".part")
    audio_bytes = 0
    try:
        with open(partial, "wb") as fh:
            async for chunk in communicate.stream():
                ctype = chunk.get("type")
                if ctype == "audio":
                    data = chunk.get("data") or b""
                    fh.write(data)
                    audio_bytes += len(data)
                elif ctype == "WordBoundary":
                    # offset/duration chegam em ticks de 100 nanossegundos -> milissegundos
                    start_ms = chunk["offset"] / 10000
                    end_ms = (chunk["offset"] + chunk["duration"]) / 10000
                    words.append({"word": chunk["text"], "startMs": round(start_ms, 1), "endMs": round(end_ms, 1)})
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    if audio_bytes == 0:
        partial.unlink(missing_ok=True)
        raise RuntimeError("o edge-tts nao retornou audio")
    os.replace(partial, mp3_path)
    return words


async def synthesize_with_retry(scene_id: str, text: str, voice: str, rate: str | None, mp3_path: Path) -> list[dict[str, Any]]:
    last_exc: Exception | None = None
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            return await synthesize(text, voice, rate, mp3_path)
        except Exception as exc:  # rede, 403, NoAudioReceived...
            last_exc = exc
            if attempt < MAX_ATTEMPTS:
                wait = 1.5 * attempt
                print(f"[tts] {scene_id}: tentativa {attempt} falhou ({short_error(exc)}); tentando de novo em {wait:.1f}s")
                await asyncio.sleep(wait)
    assert last_exc is not None
    raise last_exc


# --------------------------------------------------------------------------- #
# Utilitarios                                                                 #
# --------------------------------------------------------------------------- #

def short_error(exc: BaseException) -> str:
    msg = str(exc).strip().splitlines()[0] if str(exc).strip() else ""
    return f"{type(exc).__name__}: {msg}"[:220]


def ffprobe_binary() -> str | None:
    """FFprobe embutido no Remotion (passado pelo fv.mjs em FV_FFPROBE) ou o do PATH."""
    env = os.environ.get("FV_FFPROBE")
    if env and (Path(env).exists() or shutil.which(env)):
        return env
    return shutil.which("ffprobe")


def ffprobe_duration(path: Path) -> float:
    binary = ffprobe_binary()
    if binary:
        result = subprocess.run(
            [binary, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
            capture_output=True,
            text=True,
            check=True,
        )
        return float(result.stdout.strip())
    # Sem ffprobe: o edge-tts entrega MP3 CBR 48 kbps (audio-24khz-48kbitrate-mono-mp3).
    print("[tts] Aviso: ffprobe indisponivel; duracao estimada pelo tamanho do MP3 (rode via fv.mjs).")
    return path.stat().st_size * 8 / 48000


def norm(token: str) -> str:
    """Normaliza para comparacao: minusculas, sem acentos e sem pontuacao."""
    text = unicodedata.normalize("NFKD", token.lower())
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return re.sub(r"[\W_]+", "", text)


def align_with_narration(words: list[dict[str, Any]], narration: str) -> list[dict[str, Any]]:
    """
    O WordBoundary vem sem pontuacao ("validacao" em vez de "validacao:").
    Reaproveita os tokens originais da narracao para legendas mais naturais,
    juntando palavras que o TTS quebrou (ex.: "e-mail") sem nunca perder timestamps.
    """
    tokens = narration.split()
    if not words or not tokens:
        return words
    out: list[dict[str, Any]] = []
    i = j = 0
    while i < len(words):
        w = words[i]
        wn = norm(str(w["word"]))
        if not wn:
            i += 1
            continue
        while j < len(tokens) and not norm(tokens[j]):
            j += 1  # tokens so de pontuacao (ex.: "-")
        if j < len(tokens):
            tn = norm(tokens[j])
            if wn == tn:
                out.append({**w, "word": tokens[j]})
                i += 1
                j += 1
                continue
            if tn.startswith(wn):  # TTS quebrou um token em varias falas
                acc, k, end = wn, i + 1, w["endMs"]
                while k < len(words) and len(acc) < len(tn):
                    nxt = norm(str(words[k]["word"]))
                    if not nxt:
                        k += 1
                        continue
                    if not tn.startswith(acc + nxt):
                        break
                    acc += nxt
                    end = words[k]["endMs"]
                    k += 1
                if acc == tn:
                    out.append({"word": tokens[j], "startMs": w["startMs"], "endMs": end})
                    i = k
                    j += 1
                    continue
            if tn and wn.startswith(tn):  # uma fala cobre varios tokens (ex.: "R$" "10")
                acc, jj, shown = tn, j + 1, [tokens[j]]
                while jj < len(tokens) and len(acc) < len(wn):
                    nt = norm(tokens[jj])
                    if not wn.startswith(acc + nt):
                        break
                    acc += nt
                    shown.append(tokens[jj])
                    jj += 1
                if acc == wn:
                    out.append({**w, "word": " ".join(shown)})
                    i += 1
                    j = jj
                    continue
            ahead = next((jj for jj in range(j + 1, min(j + 4, len(tokens))) if norm(tokens[jj]) == wn), None)
            if ahead is not None:  # pula simbolos que nao foram falados
                j = ahead
                continue
        out.append(dict(w))
        i += 1
    return out


def fallback_words(narration: str, duration_sec: float) -> list[dict[str, Any]]:
    """Distribui as palavras proporcionalmente ao tamanho ao longo do audio (legendas nunca quebram)."""
    tokens = narration.split()
    if not tokens:
        return []
    total_ms = max(duration_sec * 1000.0, 1.0)
    lead = min(120.0, total_ms * 0.03)
    tail = min(250.0, total_ms * 0.05)
    span = max(total_ms - lead - tail, total_ms * 0.5)
    weights = [max(len(norm(t)), 1) + 1.5 for t in tokens]
    total_w = sum(weights)
    out: list[dict[str, Any]] = []
    cursor = lead
    for tok, wgt in zip(tokens, weights):
        dur = span * wgt / total_w
        out.append({"word": tok, "startMs": round(cursor, 1), "endMs": round(cursor + dur * 0.92, 1)})
        cursor += dur
    return out


def sanitize_timings(words: list[dict[str, Any]], duration_sec: float) -> list[dict[str, Any]]:
    """Garante tempos crescentes e dentro da duracao real do MP3."""
    limit = round(duration_sec * 1000.0, 1)
    clean: list[dict[str, Any]] = []
    last_start = 0.0
    for w in words:
        start = max(0.0, min(float(w["startMs"]), limit))
        start = max(start, last_start)
        end = max(start, min(float(w["endMs"]), limit))
        clean.append({"word": str(w["word"]), "startMs": round(start, 1), "endMs": round(end, 1)})
        last_start = start
    return clean


def text_hash(narration: str, voice: str, rate: str | None) -> str:
    payload = json.dumps({"n": narration, "v": voice, "r": rate or ""}, ensure_ascii=False, sort_keys=True)
    return hashlib.sha1(payload.encode("utf-8")).hexdigest()[:16]


# --------------------------------------------------------------------------- #
# Storyboard                                                                  #
# --------------------------------------------------------------------------- #

def load_storyboard(path: Path) -> dict[str, Any]:
    if not path.exists():
        raise SystemExit(f"[tts] ERRO: storyboard nao encontrado em {path}. Gere tmp/storyboard.json primeiro.")
    data = json.loads(path.read_text(encoding="utf-8"))
    scenes = data.get("scenes")
    if not isinstance(scenes, list) or not scenes:
        raise SystemExit("[tts] ERRO: storyboard sem cenas (campo 'scenes').")
    seen: set[str] = set()
    for scene in scenes:
        sid = str(scene.get("id", ""))
        if not SCENE_ID_RE.match(sid):
            raise SystemExit(f"[tts] ERRO: id de cena invalido '{sid}' (use letras, numeros, '.', '_' ou '-').")
        if sid in seen:
            raise SystemExit(f"[tts] ERRO: id de cena duplicado '{sid}'.")
        seen.add(sid)
        if not str(scene.get("narration", "")).strip():
            raise SystemExit(f"[tts] ERRO: a cena '{sid}' esta sem narracao.")
    voice = str(data.get("voice") or DEFAULT_VOICE)
    if not voice.startswith("pt-BR-"):
        raise SystemExit(f"[tts] ERRO: a voz '{voice}' nao e pt-BR. Use pt-BR-AntonioNeural ou pt-BR-FranciscaNeural.")
    if voice not in RECOMMENDED_VOICES:
        print(f"[tts] Aviso: voz '{voice}' fora das recomendadas {RECOMMENDED_VOICES}.")
    data["voice"] = voice
    return data


async def process_scene(scene: dict[str, Any], voice: str, rate: str | None, force: bool) -> dict[str, Any]:
    sid = str(scene["id"])
    narration = " ".join(str(scene["narration"]).split())
    mp3_path = AUDIO_DIR / f"{sid}.mp3"
    json_path = AUDIO_DIR / f"{sid}.json"
    digest = text_hash(narration, voice, rate)

    if not force and mp3_path.exists() and json_path.exists():
        try:
            cached = json.loads(json_path.read_text(encoding="utf-8"))
            if cached.get("textHash") == digest and cached.get("words"):
                print(f"[tts] {sid}: cache ok ({cached['durationSec']:.2f}s, {len(cached['words'])} palavras)")
                return cached
        except Exception:
            pass

    raw_words = await synthesize_with_retry(sid, narration, voice, rate, mp3_path)
    duration = ffprobe_duration(mp3_path)
    words = align_with_narration(raw_words, narration) if raw_words else []
    source = "edge-tts"
    if not words:
        words = fallback_words(narration, duration)
        source = "fallback"
    words = sanitize_timings(words, duration)

    result = {
        "sceneId": sid,
        "audioFile": f"tmp/audio/{sid}.mp3",
        "durationSec": round(duration, 3),
        "words": words,
        "wordsSource": source,
        "voice": voice,
        "textHash": digest,
    }
    json_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[tts] {sid}: {duration:.2f}s, {len(words)} palavras ({source})")
    return result



# --------------------------------------------------------------------------- #
# voz clonada (opcional, 100% local: OpenVoice V2 via scripts/voice_clone.py)  #
# --------------------------------------------------------------------------- #

FV_HOME = Path(os.environ.get("FV_HOME") or Path.home() / ".feature-video")
OFF_VALUES = {"", "off", "none", "nenhuma", "false", "0", "edge", "edge-tts"}


def resolve_clone(storyboard: dict[str, Any]) -> str | None:
    """Qual voz clonada usar: storyboard.voiceClone > FV_VOICE_CLONE > padrao salvo com `fv voice use`."""
    if "voiceClone" in storyboard:
        value = storyboard.get("voiceClone")
    elif os.environ.get("FV_VOICE_CLONE") is not None:
        value = os.environ.get("FV_VOICE_CLONE")
    else:
        try:
            value = json.loads((FV_HOME / "config.json").read_text(encoding="utf-8")).get("voiceClone")
        except Exception:
            value = None
    value = str(value or "").strip().lower()
    return None if value in OFF_VALUES else value


def fv_config() -> dict[str, Any]:
    try:
        return json.loads((FV_HOME / "config.json").read_text(encoding="utf-8"))
    except Exception:
        return {}


def resolve_voice(storyboard: dict[str, Any], clone: str | None) -> str:
    """Voz neural usada: com voz clonada, a base do perfil (tom parecido); senao a escolhida no seletor
    (`fv voice`), senao a do storyboard."""
    if clone:
        try:
            base = json.loads((FV_HOME / "voices" / clone / "profile.json").read_text(encoding="utf-8")).get("baseVoice")
        except Exception:
            base = None
        if base:
            return str(base)
    chosen = fv_config().get("voice")
    if isinstance(chosen, str) and chosen.startswith("pt-BR-"):
        return chosen
    return str(storyboard["voice"])


def ffmpeg_binary() -> str | None:
    env = os.environ.get("FV_FFMPEG")
    if env and (Path(env).exists() or shutil.which(env)):
        return env
    return shutil.which("ffmpeg")


def ffmpeg(args: list[str]) -> None:
    binary = ffmpeg_binary()
    if not binary:
        raise RuntimeError("FFmpeg indisponivel (rode via fv.mjs)")
    subprocess.run([binary, "-v", "error", "-y", *args], check=True)


def natural_wanted() -> bool:
    """Voz natural (Qwen3-TTS fala o texto com a voz da pessoa) quando instalada; FV_VOICE_ENGINE=rapida
    usa so a troca de timbre (OpenVoice), mais rapida em PC fraco."""
    engine = (os.environ.get("FV_VOICE_ENGINE") or fv_config().get("voiceEngine") or "natural").strip().lower()
    if engine in {"rapida", "rapido", "fast", "openvoice"}:
        return False
    return os.environ.get("FV_VOICE_NATURAL") == "1"


def map_words(words: list[dict[str, Any]], start: float, end: float) -> list[dict[str, Any]]:
    """Leva os tempos das palavras (medidos na fala do edge-tts) para a fala natural, proporcionalmente."""
    if not words:
        return words
    a, b = float(words[0]["startMs"]), float(words[-1]["endMs"])
    span = max(b - a, 1.0)
    s_ms, e_ms = start * 1000.0, end * 1000.0
    k = (e_ms - s_ms) / span
    return [{**w, "startMs": round(s_ms + (float(w["startMs"]) - a) * k, 1), "endMs": round(s_ms + (float(w["endMs"]) - a) * k, 1)} for w in words]


def speak_natural(todo: list[dict[str, Any]], name: str, key: str, texts: dict[str, str], py: str) -> list[dict[str, Any]]:
    """Gera as cenas com a voz natural. Devolve as que nao deram certo (ficam para a troca de timbre)."""
    work = AUDIO_DIR / "_natural"
    work.mkdir(parents=True, exist_ok=True)
    jobs = []
    for r in todo:
        sid = r["sceneId"]
        w = r.get("words") or []
        expect = (float(w[-1]["endMs"]) - float(w[0]["startMs"])) / 1000.0 if w else float(r["durationSec"])
        jobs.append({"id": sid, "text": texts.get(sid, ""), "expectSec": round(expect, 2), "dst": str(work / f"{sid}.wav")})
    jobs_file = work / "jobs.json"
    jobs_file.write_text(json.dumps(jobs, ensure_ascii=False), encoding="utf-8")
    print(f"[tts] falando {len(todo)} cena(s) com a voz natural '{name}' (local, sem internet; ~1 a 2 min por cena na CPU)...")
    code = subprocess.run([py, str(STUDIO_ROOT / "scripts" / "voice_clone.py"), "speak", "--name", name, "--jobs", str(jobs_file)]).returncode
    try:
        res = json.loads(Path(str(jobs_file) + ".result.json").read_text(encoding="utf-8")) if code == 0 else {}
    except Exception:
        res = {}
    left: list[dict[str, Any]] = []
    for r in todo:
        sid = r["sceneId"]
        info = res.get(sid) or {}
        wav = work / f"{sid}.wav"
        if not info.get("ok") or not wav.exists():
            left.append(r)
            continue
        mp3 = AUDIO_DIR / f"{sid}.mp3"
        ffmpeg(["-i", str(wav), "-ar", "44100", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "128k", str(mp3)])
        duration = ffprobe_duration(mp3)
        words = map_words(r.get("words") or [], float(info["speechStart"]), float(info["speechEnd"]))
        r.update({"durationSec": round(duration, 3), "words": sanitize_timings(words, duration), "cloneKey": key, "voiceClone": name})
        (AUDIO_DIR / f"{sid}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[tts] {sid}: {duration:.2f}s com a voz natural '{name}'")
    shutil.rmtree(work, ignore_errors=True)
    if left:
        print(f"[tts] {len(left)} cena(s) sem voz natural: usando a troca de timbre nelas.")
    return left


def clone_key(name: str) -> str:
    prof = FV_HOME / "voices" / name / "profile.json"
    try:
        created = json.loads(prof.read_text(encoding="utf-8")).get("createdAt", "")
    except Exception:
        raise SystemExit(
            f"[tts] ERRO: a voz clonada '{name}' nao existe neste computador. Crie com "
            f"`node <skill>/scripts/fv.mjs voice clone <arquivo> --name {name}` (ou `voice record`), "
            "ou tire o campo voiceClone do storyboard para usar a voz padrao."
        )
    return f"{name}@{created}"


def apply_clone(results: list[dict[str, Any]], name: str | None, texts: dict[str, str] | None = None) -> int:
    """Narra com a voz clonada: voz natural (Qwen3-TTS) quando instalada, senao troca o timbre (OpenVoice)."""
    natural = bool(name) and natural_wanted()
    key = (clone_key(name) + ("#natural" if natural else "")) if name else None
    todo: list[dict[str, Any]] = []
    for r in results:
        sid = r["sceneId"]
        mp3, edge = AUDIO_DIR / f"{sid}.mp3", AUDIO_DIR / f"{sid}.edge.mp3"
        if r.get("cloneKey") == key:
            continue
        if not r.get("cloneKey") or not edge.exists():
            shutil.copyfile(mp3, edge)  # o mp3 atual e a fala original do edge-tts
            r["edgeWords"] = r.get("words") or []
        r["words"] = list(r.get("edgeWords") or r.get("words") or [])  # tempos da fala original
        if key is None:
            shutil.copyfile(edge, mp3)
            r.pop("cloneKey", None)
            r.pop("voiceClone", None)
            r["durationSec"] = round(ffprobe_duration(mp3), 3)
            (AUDIO_DIR / f"{sid}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"[tts] {sid}: voz padrao do edge-tts restaurada")
            continue
        todo.append(r)
    if not todo:
        if key:
            print(f"[tts] voz clonada '{name}': cache ok")
        return 0

    py = os.environ.get("FV_VOICE_PYTHON")
    if not py or not Path(py).exists():
        print(
            "[tts] ERRO: a clonagem de voz ainda nao foi instalada neste computador. Rode uma vez: "
            "node <skill>/scripts/fv.mjs voice setup",
            file=sys.stderr,
        )
        return 3
    if natural:
        todo = speak_natural(todo, name, key, texts or {}, py)
        if not todo:
            return 0
        key = clone_key(name)
    work = AUDIO_DIR / "_clone"
    work.mkdir(parents=True, exist_ok=True)
    args: list[str] = []
    for r in todo:
        sid = r["sceneId"]
        src, dst = work / f"{sid}.src.wav", work / f"{sid}.out.wav"
        ffmpeg(["-i", str(AUDIO_DIR / f"{sid}.edge.mp3"), "-ac", "1", "-ar", "22050", str(src)])
        args += ["--src", str(src), "--dst", str(dst)]
    print(f"[tts] aplicando a voz clonada '{name}' em {len(todo)} cena(s) (local, sem internet)...")
    code = subprocess.run([py, str(STUDIO_ROOT / "scripts" / "voice_clone.py"), "convert", "--name", name, *args]).returncode
    if code != 0:
        print("[tts] ERRO: a conversao de voz falhou (veja a mensagem acima).", file=sys.stderr)
        return code
    for r in todo:
        sid = r["sceneId"]
        mp3 = AUDIO_DIR / f"{sid}.mp3"
        ffmpeg(["-i", str(work / f"{sid}.out.wav"), "-ar", "44100", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "128k", str(mp3)])
        duration = ffprobe_duration(mp3)
        r.update({"durationSec": round(duration, 3), "words": sanitize_timings(r["words"], duration), "cloneKey": key, "voiceClone": name})
        (AUDIO_DIR / f"{sid}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[tts] {sid}: {duration:.2f}s com a voz clonada '{name}'")
    shutil.rmtree(work, ignore_errors=True)
    return 0


def network_hint(exc: BaseException) -> str:
    text = f"{type(exc).__name__} {exc}".lower()
    via_proxy = bool(os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy"))
    if any(k in text for k in ("403", "forbidden", "skew")):
        if via_proxy:
            return ("Conexao recusada (403) passando pelo proxy definido em HTTPS_PROXY: o proxy/firewall "
                    "provavelmente bloqueia speech.platform.bing.com (WebSocket). Libere o host ou rode fora do proxy.")
        return ("O servico do Edge recusou a conexao (403). Atualize o edge-tts rodando o setup da skill "
                "(o servico muda o token de tempos em tempos) e tente de novo.")
    if any(k in text for k in ("connect", "dns", "name or service", "timeout", "ssl", "websocket", "proxy")):
        return ("Sem acesso ao servico de voz gratuito (speech.platform.bing.com via WebSocket). "
                "Verifique internet, proxy/firewall corporativo ou VPN.")
    return ""


async def run(args: argparse.Namespace) -> int:
    storyboard = load_storyboard(Path(args.storyboard))
    clone = resolve_clone(storyboard)
    voice = resolve_voice(storyboard, clone)
    rate = storyboard.get("voiceRate")
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    scenes = storyboard["scenes"]
    if args.only:
        wanted = set(args.only)
        unknown = wanted - {str(s["id"]) for s in scenes}
        if unknown:
            raise SystemExit(f"[tts] ERRO: cena(s) inexistente(s): {', '.join(sorted(unknown))}")
        scenes = [s for s in scenes if str(s["id"]) in wanted]

    print(f"[tts] voz: {voice}  |  edge-tts {getattr(edge_tts, '__version__', '?')}  |  cenas: {len(scenes)}")
    failures: list[tuple[str, BaseException]] = []
    results: list[dict[str, Any]] = []
    total = 0.0
    for scene in scenes:
        try:
            result = await process_scene(scene, voice, rate, args.force)
            results.append(result)
            total += float(result["durationSec"])
        except Exception as exc:
            failures.append((str(scene["id"]), exc))
            print(f"[tts] {scene['id']}: FALHOU - {short_error(exc)}", file=sys.stderr)

    if failures:
        hint = network_hint(failures[0][1])
        print(f"[tts] {len(failures)} cena(s) sem audio: {', '.join(sid for sid, _ in failures)}", file=sys.stderr)
        if hint:
            print(f"[tts] Dica: {hint}", file=sys.stderr)
        return 1
    texts = {str(sc["id"]): " ".join(str(sc["narration"]).split()) for sc in scenes}
    code = apply_clone(results, clone, texts)
    if code != 0:
        return code
    total = sum(float(r["durationSec"]) for r in results)
    who = f"voz clonada '{clone}'" if clone else voice
    print(f"[tts] OK - narracao total {total:.2f}s em {len(scenes)} cena(s) ({who}). Arquivos em tmp/audio/")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Gera a narracao pt-BR (edge-tts) + timestamps por palavra.")
    parser.add_argument("--storyboard", default=str(DEFAULT_STORYBOARD), help="caminho do storyboard.json")
    parser.add_argument("--only", action="append", help="gera so a cena indicada (pode repetir)")
    parser.add_argument("--force", action="store_true", help="ignora o cache e regenera o audio")
    args = parser.parse_args()
    sys.exit(asyncio.run(run(args)))


if __name__ == "__main__":
    main()
