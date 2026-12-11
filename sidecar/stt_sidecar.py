#!/usr/bin/env python3
"""Streaming speech-to-text sidecar for opencode-stt.

Reads raw 16 kHz mono signed 16-bit little-endian PCM on stdin and writes one JSON object per line on stdout:

  {"type": "ready"}                       the model is loaded, audio may flow
  {"type": "partial", "text": "..."}     everything heard so far (replaces the previous partial)
  {"type": "final", "text": "..."}       sent once after stdin closed and the model flushed its last chunk
  {"type": "error", "message": "..."}    fatal; the process exits afterwards

Closing stdin is the stop signal. The model is then fed silence until it has emitted everything, so the last words
are never lost; the process exits only after the final line was written.
"""
import argparse
import json
import os
import sys

import numpy as np

SAMPLE_RATE = 16000
# Silence fed after the audio ends so the encoder's right context and the last partial chunk are flushed.
TAIL_SECONDS = 2.0
READ_BYTES = 3200  # 100 ms


def emit(**message):
    sys.stdout.write(json.dumps(message, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def pcm_to_float(data: bytes) -> np.ndarray:
    return np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768.0


class Sherpa:
    """sherpa-onnx online transducer (Nemotron int8 ONNX). Runs on CPU on every platform."""

    def __init__(self, args):
        import sherpa_onnx

        directory = args.model_dir
        self.recognizer = sherpa_onnx.OnlineRecognizer.from_transducer(
            tokens=os.path.join(directory, "tokens.txt"),
            encoder=os.path.join(directory, "encoder.int8.onnx"),
            decoder=os.path.join(directory, "decoder.int8.onnx"),
            joiner=os.path.join(directory, "joiner.int8.onnx"),
            num_threads=args.threads,
            sample_rate=SAMPLE_RATE,
            feature_dim=128,
            enable_endpoint_detection=False,
        )
        self.stream = self.recognizer.create_stream()

    def _drain(self) -> str:
        while self.recognizer.is_ready(self.stream):
            self.recognizer.decode_stream(self.stream)
        result = self.recognizer.get_result(self.stream)
        return (result if isinstance(result, str) else result.text).strip()

    def feed(self, samples: np.ndarray) -> str:
        self.stream.accept_waveform(SAMPLE_RATE, samples)
        return self._drain()

    def finish(self) -> str:
        self.stream.accept_waveform(SAMPLE_RATE, np.zeros(int(TAIL_SECONDS * SAMPLE_RATE), dtype=np.float32))
        self.stream.input_finished()
        return self._drain()


class Mlx:
    """mlx-audio Nemotron streaming session (Apple Silicon GPU)."""

    def __init__(self, args):
        from mlx_audio.stt import load

        model = load(args.model)
        kwargs = {"transcription_delay_ms": args.chunk_ms}
        if args.language:
            kwargs["language"] = args.language
        self.session = model.create_streaming_session(**kwargs)
        self.text = ""

    def _step(self) -> str:
        self.text += "".join(self.session.step())
        return self.text.strip()

    def feed(self, samples: np.ndarray) -> str:
        self.session.feed(samples)
        return self._step()

    def finish(self) -> str:
        self.session.feed(np.zeros(int(TAIL_SECONDS * SAMPLE_RATE), dtype=np.float32))
        self.session.close()
        text = self._step()
        while not self.session.done:
            text = self._step()
        return text


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", choices=["sherpa", "mlx"], required=True)
    parser.add_argument("--model-dir", help="sherpa: folder with encoder/decoder/joiner/tokens")
    parser.add_argument("--model", help="mlx: Hugging Face repo id or local folder")
    parser.add_argument("--chunk-ms", type=int, default=560, help="mlx: look-ahead in ms (80, 160, 560, 1120)")
    parser.add_argument("--language", help="mlx, multilingual models: locale such as en-US or auto")
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()

    try:
        engine = Sherpa(args) if args.engine == "sherpa" else Mlx(args)
    except Exception as error:  # noqa: BLE001 - reported to the plugin, which shows it
        emit(type="error", message=f"{type(error).__name__}: {error}")
        return 1
    emit(type="ready")

    last = ""
    pending = b""
    stdin = sys.stdin.buffer
    try:
        while True:
            data = stdin.read(READ_BYTES)
            if not data:
                break
            pending += data
            usable = len(pending) - (len(pending) % 2)
            if usable == 0:
                continue
            samples = pcm_to_float(pending[:usable])
            pending = pending[usable:]
            text = engine.feed(samples)
            if text != last:
                last = text
                emit(type="partial", text=text)
        final = engine.finish()
        emit(type="final", text=final or last)
    except Exception as error:  # noqa: BLE001
        emit(type="error", message=f"{type(error).__name__}: {error}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
