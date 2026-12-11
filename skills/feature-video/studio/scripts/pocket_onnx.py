# -*- coding: utf-8 -*-
"""
pocket_onnx.py - inferencia ONNX do Pocket TTS (voz clonada leve, so CPU, sem torch e sem login).

Adaptado de pocket_tts_onnx.py (KevinAHM/pocket-tts-onnx, CC-BY-4.0), exportacao ONNX do
Pocket TTS da Kyutai (codigo MIT, pesos CC-BY-4.0). Mudancas: sem acesso a rede, sem vozes
de catalogo, sem streaming; gerador aleatorio com semente fixa (mesma voz em toda cena).

Dependencias: numpy, onnxruntime, sentencepiece, scipy.
"""
from __future__ import annotations

import json
import os
import wave
from pathlib import Path

import numpy as np
import onnxruntime as ort
import sentencepiece as spm


class PocketOnnx:
    TOKENS_PER_SECOND_ESTIMATE = 3.0
    GEN_SECONDS_PADDING = 2.0
    EOS_THRESHOLD = -4.0

    def __init__(self, bundle_dir: str | Path, temperature: float = 0.3, lsd_steps: int = 1, threads: int = 2):
        self.bundle_dir = Path(bundle_dir)
        meta = json.loads((self.bundle_dir / "bundle.json").read_text(encoding="utf-8"))
        self.sample_rate = int(meta["sample_rate"])
        self.frame_rate = float(meta["frame_rate"])
        self.latent_dim = int(meta["latent_dim"])
        self.conditioning_dim = int(meta["conditioning_dim"])
        self.pad_short = bool(meta.get("pad_with_spaces_for_short_inputs", False))
        self.remove_semicolons = bool(meta.get("remove_semicolons", False))
        self.recommended_after_eos = meta.get("model_recommended_frames_after_eos")
        self.max_token_per_chunk = int(meta.get("max_token_per_chunk", 50))
        self.flow_manifest = meta["flow_lm_state_manifest"]
        self.mimi_manifest = meta["mimi_state_manifest"]
        self.temperature = temperature
        self.lsd_steps = lsd_steps
        self.tokenizer = spm.SentencePieceProcessor()
        self.tokenizer.Load(str(self.bundle_dir / meta["tokenizer_file"]))
        self.bos_before_voice = None
        if meta.get("insert_bos_before_voice") and meta.get("bos_before_voice_file"):
            self.bos_before_voice = np.load(self.bundle_dir / meta["bos_before_voice_file"]).astype(np.float32)

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = max(1, threads)
        opts.inter_op_num_threads = 1
        cpu = ["CPUExecutionProvider"]

        def sess(stem: str, prefer_int8: bool = True) -> ort.InferenceSession:
            q = self.bundle_dir / f"{stem}_int8.onnx"
            f = q if prefer_int8 and q.exists() else self.bundle_dir / f"{stem}.onnx"
            return ort.InferenceSession(str(f), sess_options=opts, providers=cpu)

        self.mimi_encoder = sess("mimi_encoder", prefer_int8=False)
        self.text_conditioner = sess("text_conditioner", prefer_int8=False)
        self.flow_lm_main = sess("flow_lm_main")
        self.flow_lm_flow = sess("flow_lm_flow")
        self.mimi_decoder = sess("mimi_decoder")
        dt = 1.0 / lsd_steps
        self._st = [(np.array([[j * dt]], dtype=np.float32), np.array([[j * dt + dt]], dtype=np.float32)) for j in range(lsd_steps)]

    # ------------------------------------------------------------------ estado

    @staticmethod
    def _dtype(name: str):
        return {"float32": np.float32, "float16": np.float16, "int64": np.int64, "bool": np.bool_}[name]

    def _init_state(self, manifest: list[dict]) -> dict[str, np.ndarray]:
        state = {}
        for e in manifest:
            dt = self._dtype(e["dtype"])
            fill = e["fill"]
            state[e["input_name"]] = np.full(e["shape"], np.nan, dtype=dt) if fill == "nan" else (np.ones(e["shape"], dtype=dt) if fill == "ones" else np.zeros(e["shape"], dtype=dt))
        return state

    @staticmethod
    def _update(state: dict, result: list, manifest: list[dict], offset: int) -> None:
        for e in manifest:
            state[e["input_name"]] = result[offset + e["index"]]

    # ------------------------------------------------------------------ voz

    def load_wav(self, path: str | Path) -> np.ndarray:
        """WAV PCM 16 bits mono/estereo -> float32 na taxa do modelo."""
        with wave.open(str(path), "rb") as w:
            sr, ch, width = w.getframerate(), w.getnchannels(), w.getsampwidth()
            raw = w.readframes(w.getnframes())
        if width != 2:
            raise ValueError("o WAV de referencia precisa ser PCM 16 bits")
        audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        if ch > 1:
            audio = audio.reshape(-1, ch).mean(axis=1)
        if sr != self.sample_rate:
            from scipy.signal import resample_poly

            g = np.gcd(int(sr), self.sample_rate)
            audio = resample_poly(audio, self.sample_rate // g, int(sr) // g).astype(np.float32)
        return audio

    def encode_voice(self, audio: np.ndarray) -> np.ndarray:
        """Impressao da voz (embeddings do Mimi) a partir do audio de referencia."""
        emb = self.mimi_encoder.run(None, {"audio": audio.reshape(1, 1, -1).astype(np.float32)})[0]
        while emb.ndim > 3:
            emb = emb.squeeze(0)
        if emb.ndim < 3:
            emb = emb[None]
        return emb.astype(np.float32)

    def voice_state(self, emb: np.ndarray) -> dict[str, np.ndarray]:
        emb = np.asarray(emb, dtype=np.float32)
        if self.bos_before_voice is not None:
            emb = np.concatenate([self.bos_before_voice, emb], axis=1)
        state = self._init_state(self.flow_manifest)
        empty = np.zeros((1, 0, self.latent_dim), dtype=np.float32)
        result = self.flow_lm_main.run(None, {"sequence": empty, "text_embeddings": emb, **state})
        self._update(state, result, self.flow_manifest, 2)
        return state

    # ------------------------------------------------------------------ texto

    def _prepare(self, text: str) -> tuple[str, int]:
        text = " ".join(text.split())
        if not text:
            raise ValueError("texto vazio")
        if self.remove_semicolons:
            text = text.replace(";", ",")
        guess = 3 if len(text.split()) <= 4 else 1
        text = text[0].upper() + text[1:]
        if text[-1].isalnum():
            text += "."
        if self.pad_short and len(text.split()) < 5:
            text = " " * 8 + text
        return text, guess

    @staticmethod
    def _boundaries(tokens: list[int], marks: set[int]) -> list[int]:
        idx, prev = [0], False
        for i, t in enumerate(tokens):
            if t in marks:
                prev = True
            else:
                if prev:
                    idx.append(i)
                prev = False
        idx.append(len(tokens))
        return idx

    def _segments(self, tokens: list[int], idx: list[int]) -> list[tuple[int, str]]:
        return [(idx[i + 1] - idx[i], self.tokenizer.Decode(tokens[idx[i] : idx[i + 1]])) for i in range(len(idx) - 1)]

    def split(self, text: str) -> list[str]:
        """Uma frase por vez (frase longa demais e cortada nas virgulas)."""
        prepared, _ = self._prepare(text)
        tokens = self.tokenizer.Encode(prepared.strip())
        segs = self._segments(tokens, self._boundaries(tokens, set(self.tokenizer.Encode(".!...?")[1:])))
        commas = set(self.tokenizer.Encode(",;:")[1:])
        refined: list[tuple[int, str]] = []
        for n, s in segs:
            if n <= self.max_token_per_chunk:
                refined.append((n, s))
                continue
            sub = self.tokenizer.Encode(s.strip())
            parts = self._segments(sub, self._boundaries(sub, commas))
            refined.extend(parts if len(parts) > 1 else [(n, s)])
        # Uma frase por vez: juntar frases faz o modelo pausar demais ou nao parar no fim.
        return [t.strip() for _, t in refined if t.strip()]

    # ------------------------------------------------------------------ geracao

    def _latents(self, base: dict, text: str, rng: np.random.Generator) -> list[np.ndarray]:
        prepared, guess = self._prepare(text)
        after_eos = self.recommended_after_eos or (guess + 2)
        ids = np.array(self.tokenizer.Encode(prepared), dtype=np.int64).reshape(1, -1)
        state = {k: v.copy() for k, v in base.items()}
        temb = self.text_conditioner.run(None, {"token_ids": ids})[0]
        if temb.ndim == 2:
            temb = temb[None]
        empty_seq = np.zeros((1, 0, self.latent_dim), dtype=np.float32)
        empty_txt = np.zeros((1, 0, self.conditioning_dim), dtype=np.float32)
        r = self.flow_lm_main.run(None, {"sequence": empty_seq, "text_embeddings": temb, **state})
        self._update(state, r, self.flow_manifest, 2)
        curr = np.full((1, 1, self.latent_dim), np.nan, dtype=np.float32)
        limit = int(np.ceil((ids.shape[1] / self.TOKENS_PER_SECOND_ESTIMATE + self.GEN_SECONDS_PADDING) * self.frame_rate))
        dt = 1.0 / self.lsd_steps
        out, eos = [], None
        for step in range(limit):
            r = self.flow_lm_main.run(None, {"sequence": curr, "text_embeddings": empty_txt, **state})
            cond, eos_logit = r[0], r[1]
            self._update(state, r, self.flow_manifest, 2)
            if eos is None and eos_logit[0][0] > self.EOS_THRESHOLD:
                eos = step
            if eos is not None and step >= eos + after_eos:
                break
            x = (rng.normal(0.0, np.sqrt(self.temperature), (1, self.latent_dim)) if self.temperature > 0 else np.zeros((1, self.latent_dim))).astype(np.float32)
            for s, t in self._st:
                x = x + self.flow_lm_flow.run(None, {"c": cond, "s": s, "t": t, "x": x})[0] * dt
            curr = x.reshape(1, 1, self.latent_dim)
            out.append(curr)
        return out

    def _decode(self, latents: list[np.ndarray], chunk: int = 12) -> np.ndarray:
        state = self._init_state(self.mimi_manifest)
        audio = []
        for i in range(0, len(latents), chunk):
            r = self.mimi_decoder.run(None, {"latent": np.concatenate(latents[i : i + chunk], axis=1), **state})
            audio.append(r[0].reshape(-1))
            self._update(state, r, self.mimi_manifest, 1)
        return np.concatenate(audio) if audio else np.zeros(0, dtype=np.float32)

    def _clean(self, y: np.ndarray) -> tuple[np.ndarray, bool]:
        """Fica so com a fala: corta o silencio do comeco e do fim, com final suave (sem clique).
        Devolve tambem se houve pausa longa NO MEIO da frase (sinal de que o modelo travou)."""
        sr, hop = self.sample_rate, int(0.02 * self.sample_rate)
        n = len(y) // hop
        if n == 0:
            return y, True
        db = 20 * np.log10(np.sqrt((y[: n * hop].reshape(n, hop) ** 2).mean(axis=1)) + 1e-9)
        idx = np.flatnonzero(db > db.max() - 35)
        if not len(idx):
            return y[:0], True
        stalled = bool(np.any(np.diff(idx) > int(0.75 / 0.02)))
        a, b = max(0, idx[0] * hop - int(0.03 * sr)), min(len(y), (idx[-1] + 1) * hop + int(0.12 * sr))
        out = y[a:b].astype(np.float32).copy()
        f = min(int(0.08 * sr), len(out))
        if f:
            out[-f:] *= np.linspace(1, 0, f, dtype=np.float32) ** 2
        return out, stalled

    def sentence(self, text: str, voice: dict[str, np.ndarray], seed: int, tries: int = 4) -> np.ndarray:
        """Uma frase. Se sair com pausa longa no meio, refaz com outra semente (deterministico)."""
        best = None
        for k in range(tries):
            rng = np.random.default_rng(seed + 7919 * k)
            y, stalled = self._clean(self._decode(self._latents(voice, text, rng)))
            if not stalled and len(y):
                return y
            if best is None or (len(y) and len(y) < len(best)):
                best = y
        return best if best is not None else np.zeros(0, dtype=np.float32)

    def generate(self, text: str, voice: dict[str, np.ndarray], seed: int) -> np.ndarray:
        """Cada frase sai separada (mesma voz) e as frases sao unidas com pausa natural."""
        out: list[np.ndarray] = []
        prev = ""
        for i, chunk in enumerate(self.split(text)):
            y = self.sentence(chunk, voice, seed + i)
            if not len(y):
                continue
            if out:
                out.append(np.zeros(int((0.38 if prev[-1:] in ".!?" else 0.22) * self.sample_rate), dtype=np.float32))
            out.append(y)
            prev = chunk.strip()
        return np.concatenate(out) if out else np.zeros(0, dtype=np.float32)

def default_threads() -> int:
    return max(1, min(int(os.environ.get("FV_VOICE_THREADS") or 2), os.cpu_count() or 1))
