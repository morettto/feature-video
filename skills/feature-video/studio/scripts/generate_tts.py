#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
generate_tts.py - uma gravação por frase, com o tempo de cada palavra.

Lê tmp/falas.json (as frases do roteiro) e escreve tmp/audio/falas.json: para cada frase, o áudio e as palavras com
o instante em que são ditas. Frase que não mudou não é falada de novo.

Vozes: as neurais gratuitas do Edge (edge-tts, precisa de internet) ou a voz clonada do usuário (voice_clone.py, tudo
no computador). A escolha é de quem instalou e fica em ~/.feature-video/config.json.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import signal
import subprocess
import sys
from pathlib import Path
from typing import Any

if sys.platform == "win32":  # WMI lenta em alguns Windows trava platform.machine() por ~80s
    import platform as _platform

    def _no_wmi(*_a: Any) -> Any:
        raise OSError("WMI desligada")

    _platform._wmi_query = _no_wmi  # type: ignore[attr-defined]

for _stream in (sys.stdout, sys.stderr):
    try:  # consoles do Windows (cp1252) quebram com acentos sem isso
        _stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass

sys.path.insert(0, str(Path(__file__).resolve().parent))
from speech_text import align, canonical, spoken  # noqa: E402

STUDIO = Path(__file__).resolve().parent.parent
AUDIO = STUDIO / "tmp" / "audio"
FV_HOME = Path(os.environ.get("FV_HOME") or Path.home() / ".feature-video")
RATE = "-4%"  # um pouco mais calmo que o padrão: quem assiste acompanha a tela junto
PARALLEL = 6
# (espera depois da falha, paciência com o silêncio), em segundos. O áudio começa a chegar em 1 s; a frase que passa disso às
# vezes leva 17 s, e pedir de novo é mais rápido. O serviço é gratuito e oscila: já derrubou 7 de 24 frases num minuto.
ATTEMPTS = ((2, 6), (5, 10), (10, 20), (20, 20), (0, 30))


class Fail(Exception):
    pass


def chosen_voice() -> tuple[str | None, str]:
    """(voz clonada ou None, voz neural)."""
    try:
        cfg = json.loads((FV_HOME / "config.json").read_text(encoding="utf-8"))
    except Exception:
        cfg = {}
    clone = str(cfg.get("voiceClone") or os.environ.get("FV_VOICE_CLONE") or "").strip().lower()
    voice = str(cfg.get("voice") or "pt-BR-AntonioNeural")
    return (clone if clone not in {"", "off", "none"} else None), voice


# --------------------------------------------------------------------------- #
# Voz neural                                                                  #
# --------------------------------------------------------------------------- #

def unreachable(exc: BaseException) -> bool:
    """O serviço nem atendeu: sem internet, ou com um proxy no caminho. Insistir não resolve, ao contrário de uma queda."""
    import aiohttp

    return isinstance(exc, aiohttp.ClientError) and getattr(exc, "status", 0) < 429


def network_hint(exc: BaseException) -> str:
    text = f"{type(exc).__name__} {exc}".lower()
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if getattr(exc, "status", 0) == 403 or "skew" in text:  # pelo código, e não pelo texto: o endereço traz letras e números sorteados
        if proxy:
            return "o proxy de HTTPS_PROXY recusou a conexão com speech.platform.bing.com (WebSocket). Peça a liberação do endereço ou use a voz clonada, que não usa internet"
        return "o serviço do Edge recusou a conexão (403). Rode o setup de novo: ele atualiza o edge-tts"
    if not unreachable(exc):
        return "O serviço de voz do Edge está instável. Rode de novo daqui a pouco: só as frases que faltam são pedidas. A voz clonada não depende dele"
    if any(k in text for k in ("connect", "dns", "name or service", "timeout", "ssl", "websocket", "proxy")):
        return "sem acesso a speech.platform.bing.com (WebSocket). Confira internet, proxy ou VPN, ou use a voz clonada, que não usa internet"
    return ""


async def speak_edge(line: dict[str, Any], voice: str) -> None:
    import edge_tts

    dst = Path(line["dst"])
    last: BaseException | None = None
    for n, (pause, patience) in enumerate(ATTEMPTS):
        audio, heard = bytearray(), []
        try:
            stream = edge_tts.Communicate(
                line["say"], voice, rate=RATE, boundary="WordBoundary", connect_timeout=patience, receive_timeout=patience,
                proxy=os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy"),
            )
            async for chunk in stream.stream():
                if chunk["type"] == "audio":
                    audio += chunk["data"]
                elif chunk["type"] == "WordBoundary":  # ticks de 100 ns
                    heard.append({"word": chunk["text"], "startMs": chunk["offset"] / 1e4, "endMs": (chunk["offset"] + chunk["duration"]) / 1e4})
            if not audio or not heard:
                raise RuntimeError("o serviço não devolveu áudio")
            dst.write_bytes(bytes(audio))
            Path(f"{dst}.json").write_text(json.dumps({"words": align(line["text"], heard)}, ensure_ascii=False), encoding="utf-8")
            return
        except Exception as exc:
            last = exc
            if n == 2 and unreachable(exc):
                break
            await asyncio.sleep(pause)
    assert last is not None
    raise last


async def speak_all_edge(todo: list[dict[str, Any]], voice: str) -> None:
    gate = asyncio.Semaphore(PARALLEL)

    async def one(line: dict[str, Any]) -> None:
        async with gate:
            await speak_edge(line, voice)

    results = await asyncio.gather(*(one(x) for x in todo), return_exceptions=True)
    errors = [r for r in results if isinstance(r, BaseException)]
    if errors:
        first = errors[0]
        what = str(first).split("?")[0][:160]  # sem os códigos sorteados do endereço
        raise Fail(f"{len(errors)} de {len(todo)} frases sem áudio: {type(first).__name__}: {what}. {network_hint(first)}")


# --------------------------------------------------------------------------- #
# Voz clonada                                                                 #
# --------------------------------------------------------------------------- #

def clone_id(name: str) -> str:
    try:
        profile = json.loads((FV_HOME / "voices" / name / "profile.json").read_text(encoding="utf-8"))
    except Exception:
        raise Fail(f"a voz clonada '{name}' não existe neste computador. Rode `node <skill>/scripts/fv.mjs voice` para gravar ou escolher outra")
    return f"{name}@{profile.get('createdAt', '')}#{os.environ.get('FV_VOICE_ENGINE') or 'pocket'}"


def ready(line: dict[str, Any]) -> bool:
    """A frase já foi falada e conferida? O .json só é gravado depois do áudio."""
    return Path(line["dst"]).exists() and Path(f"{line['dst']}.json").exists()


def speak_all_clone(todo: list[dict[str, Any]], name: str) -> None:
    py = os.environ.get("FV_VOICE_PYTHON")
    if not py or not Path(py).exists():
        raise Fail("o motor da voz clonada não está instalado neste computador. Rode: node <skill>/scripts/fv.mjs voice setup")
    jobs = AUDIO / "jobs.json"
    jobs.write_text(json.dumps(todo, ensure_ascii=False), encoding="utf-8")
    engine = subprocess.Popen([py, str(STUDIO / "scripts" / "voice_clone.py"), "speak", "--name", name, "--jobs", str(jobs)])
    signal.signal(signal.SIGTERM, lambda *_: (engine.terminate(), sys.exit(143)))  # interrompido: o motor não fica rodando sozinho
    engine.wait()
    if not all(ready(x) for x in todo):  # vale o que foi gravado, não como o motor terminou
        raise Fail(f"a voz clonada '{name}' não terminou (veja a mensagem acima). O vídeo NÃO sai com outra voz")


def main() -> int:
    data = json.loads((STUDIO / "tmp" / "falas.json").read_text(encoding="utf-8"))
    clone, voice = chosen_voice()
    who = clone_id(clone) if clone else f"{voice}{RATE}"
    AUDIO.mkdir(parents=True, exist_ok=True)
    lines, seen, locale = [], set(), data.get("locale") or "pt-BR"
    names = [*data.get("names", []), *data.get("pronounce", {})]
    for line in data["lines"]:
        text = " ".join(line["text"].split())
        say = spoken(text, data.get("pronounce"), locale)
        key = hashlib.sha1(json.dumps([text, say, who], ensure_ascii=False).encode("utf-8")).hexdigest()[:16]
        lines.append({**line, "text": text, "ref": canonical(text, locale), "names": names, "say": say, "dst": str(AUDIO / f"{key}.{'wav' if clone else 'mp3'}")})
    todo = []
    for x in lines:
        if x["dst"] not in seen and not ready(x):
            todo.append(x)
        seen.add(x["dst"])
    if "--faltam" in sys.argv:
        print(len(todo))
        return 0
    if todo:
        print(f"[voz] {len(todo)} de {len(lines)} frases para falar ({f'voz clonada {clone}' if clone else voice})", flush=True)
        if clone:
            speak_all_clone(todo, clone)
        else:
            asyncio.run(speak_all_edge(todo, voice))
    out = {x["id"]: {"file": f"tmp/audio/{Path(x['dst']).name}", "letters": len(x["say"]), "words": json.loads(Path(f"{x['dst']}.json").read_text(encoding="utf-8"))["words"]} for x in lines}
    (AUDIO / "falas.json").write_text(json.dumps({"voice": clone or voice, "clone": bool(clone), "lines": out}, ensure_ascii=False), encoding="utf-8")
    print(f"[voz] {len(lines)} frases prontas", flush=True)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Fail as exc:
        print(f"[voz] ERRO: {exc}", file=sys.stderr)
        sys.exit(1)
