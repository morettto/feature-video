"""O serviço gratuito de voz do Edge cai e emudece às vezes. Aqui ele é um servidor de mentira que faz isso de propósito."""
import asyncio, json, sys, tempfile, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "skills" / "feature-video" / "studio" / "scripts"))
import edge_tts.communicate as lib
import generate_tts as tts
from aiohttp import web

FALA = "Critério 1 pronto."
queue: list[str] = []  # o que fazer com cada conexão, em ordem; vazia, responde certo


async def service(request: web.Request) -> web.WebSocketResponse:
    what = queue.pop(0) if queue else "fala"
    if what.isdigit():
        return web.Response(status=int(what))
    ws = web.WebSocketResponse()
    await ws.prepare(request)
    await ws.receive()
    ssml = (await ws.receive()).data
    if what == "muda":
        await asyncio.sleep(30)
    if what == "fala":
        words = [w for w in ssml.split(">")[-4].split("<")[0].split()]
        await ws.send_str("Path:turn.start\r\n\r\n{}")
        for i, w in enumerate(words):
            data = {"Metadata": [{"Type": "WordBoundary", "Data": {"Offset": i * 4_000_000, "Duration": 3_000_000, "text": {"Text": w}}}]}
            await ws.send_str("Path:audio.metadata\r\n\r\n" + json.dumps(data))
        head = b"Path:audio\r\nContent-Type:audio/mpeg\r\n"
        await ws.send_bytes(len(head).to_bytes(2, "big") + head + b"\xff" * 600)
        await ws.send_str("Path:turn.end\r\n\r\n{}")
    await ws.close()
    return ws


async def main() -> int:
    app = web.Application()
    app.router.add_get("/voz", service)
    runner = web.AppRunner(app, shutdown_timeout=0.1)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]
    tts.ATTEMPTS = tuple((pause / 50, 1) for pause, _ in tts.ATTEMPTS)
    bad = 0
    with tempfile.TemporaryDirectory() as tmp:
        for name, events, url, expect in [
            ("responde de primeira", [], port, None),
            ("cai antes do áudio 7 vezes seguidas", ["cai"] * 7, port, None),
            ("fica mudo duas vezes", ["muda"] * 2, port, None),
            ("responde 503 quatro vezes", ["503"] * 4, port, None),
            ("não volta mais", ["cai"] * 99, port, "instável"),
            ("recusa com 403", ["403"] * 99, port, "(403)"),
            ("ninguém atende", [], "9/403", "sem acesso"),
        ]:
            queue[:] = events
            lib.WSS_URL = f"ws://127.0.0.1:{url}/voz?a=403"
            dst, t, error = Path(tmp) / f"{name}.mp3", time.time(), None
            try:
                await tts.speak_all_edge([{"say": FALA, "text": FALA, "dst": str(dst)}], "pt-BR-AntonioNeural")
            except tts.Fail as exc:
                error = str(exc)
            ok = (expect in error) if expect and error else (not expect and not error and dst.stat().st_size == 600)
            bad += not ok
            print(f"{'ok    ' if ok else 'FALHOU'}  voz: {name} ({time.time() - t:.1f}s) {error or ''}")
    await runner.cleanup()
    return 1 if bad else 0


sys.exit(asyncio.run(main()))
