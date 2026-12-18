"""No cloud credentials or API calls. Run locally after installing SDK dependencies."""
import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from agent import Piper, SAMPLE_RATE, pilot_config, synthesize_piper

FAKE_PIPER = """#!/usr/bin/env python3
import struct, sys, wave
sys.stdin.buffer.read()
with wave.open(sys.argv[sys.argv.index('-f') + 1], 'wb') as wav:
    wav.setnchannels(1)
    wav.setsampwidth(2)
    wav.setframerate(22050)
    wav.writeframes(struct.pack('<h', 123) * 11025)
"""


class WorkerTest(unittest.IsolatedAsyncioTestCase):
    async def test_local_piper_sdk_adapter_emits_expected_pcm(self):
        with tempfile.TemporaryDirectory() as d:
            exe = Path(d) / "fake-piper"
            exe.write_text(FAKE_PIPER)
            exe.chmod(0o700)
            pcm = await synthesize_piper(str(exe), Path(d) / "model", "Synthetic only")
            self.assertEqual(len(pcm), SAMPLE_RATE)
            self.assertEqual(pcm[:2], b"{\x00")
            tts = Piper(str(exe), Path(d) / "model")
            self.assertEqual(tts.sample_rate, SAMPLE_RATE)
            async with tts.synthesize("No microphones") as audio:
                frames = [event.frame async for event in audio]
            emitted = b"".join(bytes(frame.data) for frame in frames)
            self.assertEqual(emitted[:len(pcm)], pcm)
            self.assertTrue(all(byte == 0 for byte in emitted[len(pcm):]))
            self.assertLessEqual(len(emitted)-len(pcm), 2 * SAMPLE_RATE // 50)
            self.assertTrue(all(frame.sample_rate == SAMPLE_RATE for frame in frames))

    async def test_declines_long_inputs_and_disabled_worker(self):
        with self.assertRaises(ValueError):
            await synthesize_piper("unused", Path("unused"), "a" * 1001)
        with patch.dict("os.environ", {}, clear=True):
            with self.assertRaisesRegex(RuntimeError, "disabled"):
                pilot_config()

    async def test_invalid_worker_audio_is_not_emitted(self):
        with tempfile.TemporaryDirectory() as d:
            exe = Path(d) / "fake-piper"
            exe.write_text(FAKE_PIPER.replace("22050", "48000"))
            exe.chmod(0o700)
            with self.assertRaisesRegex(RuntimeError, "Unexpected Piper"):
                await synthesize_piper(str(exe), Path(d) / "model", "Synthetic invalid format")


if __name__ == "__main__":
    unittest.main()
