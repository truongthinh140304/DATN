from __future__ import annotations

import base64
import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from urllib.request import Request, urlopen

import numpy as np
from vision.http_server import RecognitionSummary, make_handler, recognize_frames
from vision.plate_detector import GatePlateLocator
from vision.plate_ocr import PlateReading
from vision.plate_preprocess import PreprocessSettings


class _FakeOcr:
    def __init__(self, readings: list[PlateReading]) -> None:
        self._readings = list(readings)
        self._idx = 0

    def read(self, _image: object) -> PlateReading:
        if self._idx >= len(self._readings):
            return PlateReading()
        value = self._readings[self._idx]
        self._idx += 1
        return value


class _FakeRuntime:
    def recognize_buffers(self, raw_images: list[bytes]) -> RecognitionSummary:
        return RecognitionSummary(
            plate_raw="30A-12345",
            plate_normalized="30A12345",
            ocr_confidence=0.95,
            vehicle_confidence=0.88,
            plate_samples=len(raw_images),
            sharp=True,
            best_image_index=0,
        )


class VisionHttpServerTests(unittest.TestCase):
    def test_multi_frame_voting_prefers_consistent_plausible_plate(self) -> None:
        frame = np.zeros((200, 400, 3), dtype=np.uint8)
        locator = GatePlateLocator(mode="full_frame")
        ocr = _FakeOcr(
            [
                PlateReading("30A-1234S", "30A1234S", 0.72),
                PlateReading("30A-12345", "30A12345", 0.91),
                PlateReading("30A-12345", "30A12345", 0.96),
            ]
        )
        summary = recognize_frames(
            [frame, frame, frame],
            detector=None,
            locator=locator,
            ocr_engine=ocr,
            prep_settings=PreprocessSettings(min_blur=0.0),
            preprocessor=lambda crop, _cfg: (crop, True),
        )
        self.assertEqual(summary.plate_normalized, "30A12345")
        self.assertEqual(summary.plate_samples, 2)
        self.assertAlmostEqual(summary.ocr_confidence, 0.96)
        self.assertEqual(summary.best_image_index, 2)
        self.assertTrue(summary.sharp)

    def test_blurry_frames_return_empty_reading(self) -> None:
        frame = np.zeros((120, 240, 3), dtype=np.uint8)
        locator = GatePlateLocator(mode="full_frame")
        ocr = _FakeOcr([PlateReading("30A-12345", "30A12345", 0.99)])
        summary = recognize_frames(
            [frame],
            detector=None,
            locator=locator,
            ocr_engine=ocr,
            prep_settings=PreprocessSettings(min_blur=100.0),
            preprocessor=lambda crop, _cfg: (crop, False),
        )
        self.assertEqual(summary.plate_normalized, "")
        self.assertFalse(summary.sharp)
        self.assertEqual(summary.plate_samples, 0)

    def test_http_health_and_recognize_endpoints(self) -> None:
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(_FakeRuntime()))
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with urlopen(f"http://127.0.0.1:{port}/health", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                health = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(health["status"], "ok")

            payload = json.dumps(
                {"images": [base64.b64encode(b"fakejpeg1").decode("ascii")]}
            ).encode("utf-8")
            req = Request(
                f"http://127.0.0.1:{port}/recognize",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urlopen(req, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                body = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(body["plateNormalized"], "30A12345")
                self.assertEqual(body["plateSamples"], 1)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
