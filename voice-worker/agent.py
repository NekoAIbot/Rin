"""Opt-in Rin LiveKit worker: Groq STT/LLM and local Piper TTS. No SIP or chat writes."""
import asyncio
import os
import re
import shutil
import tempfile
import uuid
import wave
from pathlib import Path

from livekit import agents
from livekit.agents import Agent, AgentServer, AgentSession, TurnHandlingOptions, room_io, tts
from livekit.agents.types import APIConnectOptions, DEFAULT_API_CONNECT_OPTIONS
from livekit.plugins import groq, silero

AGENT_NAME = "rin-live-voice"
MAX_CALL_SECONDS = 10 * 60
SAMPLE_RATE = 22_050
MAX_SPEECH_FRAMES = SAMPLE_RATE * 30


async def synthesize_piper(binary: str, model: Path, text: str) -> bytes:
    """Synthesize bounded, cancellable PCM on this worker. Do not log text."""
    if not text.strip() or len(text) > 1000:
        raise ValueError("Voice segment must contain 1–1000 characters.")
    with tempfile.TemporaryDirectory(prefix="rin-speech-") as tmp:
        wav = Path(tmp) / "speech.wav"
        proc = await asyncio.create_subprocess_exec(
            binary, "-m", str(model), "-f", str(wav),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            await asyncio.wait_for(proc.communicate(text.encode("utf-8")), 15)
        except BaseException:
            if proc.returncode is None:
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass
                await proc.wait()
            raise
        if proc.returncode != 0:
            raise RuntimeError("Piper synthesis failed")
        with wave.open(str(wav), "rb") as stream:
            if (stream.getnchannels() != 1 or stream.getsampwidth() != 2
                    or stream.getframerate() != SAMPLE_RATE
                    or not 0 < stream.getnframes() <= MAX_SPEECH_FRAMES):
                raise RuntimeError("Unexpected Piper audio format or length")
            frames = stream.readframes(stream.getnframes())
            if len(frames) != stream.getnframes() * 2:
                raise RuntimeError("Incomplete Piper audio")
            return frames


class Piper(tts.TTS):
    def __init__(self, binary: str, model: Path):
        super().__init__(capabilities=tts.TTSCapabilities(streaming=False), sample_rate=SAMPLE_RATE, num_channels=1)
        self.binary = binary
        self.voice_model = model

    def synthesize(self, text: str, *, conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS):
        return PiperStream(tts=self, input_text=text, conn_options=conn_options)


class PiperStream(tts.ChunkedStream):
    async def _run(self, output_emitter: tts.AudioEmitter) -> None:
        provider = self._tts
        pcm = await synthesize_piper(provider.binary, provider.voice_model, self._input_text)
        output_emitter.initialize(
            request_id=uuid.uuid4().hex, sample_rate=SAMPLE_RATE, num_channels=1, mime_type="audio/pcm"
        )
        output_emitter.push(pcm)
        output_emitter.flush()


def pilot_config():
    if os.environ.get("RIN_LIVE_VOICE_WORKER_ENABLED") != "true":
        raise RuntimeError("Rin live voice worker is disabled")
    for key in ("LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "GROQ_API_KEY", "RIN_GROQ_VOICE_MODEL"):
        if not os.environ.get(key, "").strip():
            raise RuntimeError(f"Missing {key}")
    binary = shutil.which("piper")
    model = Path(os.environ.get("RIN_PIPER_VOICE_PATH", ""))
    if not binary or not model.is_file() or not Path(str(model)+".json").is_file():
        raise RuntimeError("Install Piper and configure a local 22050 Hz .onnx voice and its .onnx.json file")
    return binary, model


server = AgentServer()


@server.rtc_session(agent_name=AGENT_NAME)
async def rin_pilot(ctx: agents.JobContext):
    if not re.fullmatch(r"rin-voice-[0-9a-f-]{36}", ctx.job.room.name):
        ctx.shutdown(reason="Not a Rin pilot room")
        return
    binary, model = pilot_config()
    session = AgentSession(
        stt=groq.STT(model="whisper-large-v3-turbo"),
        llm=groq.LLM(model=os.environ["RIN_GROQ_VOICE_MODEL"], max_completion_tokens=180, max_retries=0),
        vad=silero.VAD.load(),
        tts=Piper(binary, model),
        turn_handling=TurnHandlingOptions(
            turn_detection="vad",
            interruption={
                "mode": "vad", "enabled": True, "min_duration": 0.5,
                "resume_false_interruption": True,
            },
        ),
    )
    # Calls are text/tool-isolated in this pilot. No transcript, recording, memory or actions are saved.
    await session.start(room=ctx.room, record=False,
        room_options=room_io.RoomOptions(text_input=False, text_output=False, video_input=False),
        agent=Agent(instructions=(
        "You are Rin, an AI voice companion, not a person. Speak naturally and briefly. "
        "If a spoken point is unclear, ask what the speaker meant; do not guess at their identity or emotions. "
        "Do not claim access to Chat history or the ability to perform actions. Keep replies short."
    )))
    await asyncio.sleep(MAX_CALL_SECONDS)
    ctx.shutdown(reason="Rin pilot time limit")


if __name__ == "__main__":
    pilot_config()  # fail before the worker can connect to a service
    agents.cli.run_app(server)
