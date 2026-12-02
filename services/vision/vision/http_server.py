"""HTTP Vision Recognition Service for Server-side ESP32-CAM ANPR."""

from __future__ import annotations

import argparse
import base64
import json
import os
import threading
from collections import Counter
from dataclasses import dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .config import GateSettings, load_gate_settings
from .detector import DetectorSettings, YoloVehicleDetector
from .plate_detector import GatePlateLocator, PlateRegion
from .plate_ocr import PaddlePlateOcr, PlateReading
from .plate_preprocess import PreprocessSettings, crop_original, preprocess
from .plate_text import plausible_plate


@dataclass(frozen=True)
class RecognitionSummary:
    plate_raw: str = ""
    plate_normalized: str = ""
    ocr_confidence: float = 0.0
    vehicle_confidence: float | None = None
    plate_samples: int = 0
    sharp: bool = False
    best_image_index: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "plateRaw": self.plate_raw,
            "plateNormalized": self.plate_normalized,
            "ocrConfidence": round(self.ocr_confidence, 4),
            "vehicleConfidence": (
                round(self.vehicle_confidence, 4)
                if self.vehicle_confidence is not None
                else None
            ),
            "plateSamples": self.plate_samples,
            "sharp": self.sharp,
            "bestImageIndex": self.best_image_index,
        }


def decode_jpeg_bytes(raw_bytes: bytes) -> Any:
    import cv2
    import numpy as np

    array = np.frombuffer(raw_bytes, dtype=np.uint8)
    frame = cv2.imdecode(array, cv2.IMREAD_COLOR)
    if frame is None:
        raise ValueError("Invalid JPEG/PNG image payload")
    return frame


def recognize_frames(
    frames: list[Any],
    *,
    detector: Any | None,
    locator: GatePlateLocator,
    ocr_engine: Any,
    prep_settings: PreprocessSettings,
    preprocessor: Any = preprocess,
) -> RecognitionSummary:
    """Run plate localization, OCR, and multi-frame voting over 1..N ESP32-CAM frames."""
    if not frames:
        return RecognitionSummary()

    any_sharp = False
    candidates: list[tuple[int, PlateReading, float | None, bool]] = []

    for index, frame in enumerate(frames):
        detections = detector.detect(frame) if detector is not None else []
        regions = locator.locate(frame, detections)
        height, width = frame.shape[:2]
        if locator.mode != "full_frame":
            # Add full-frame fallback in case ESP32-CAM framing shifts slightly.
            regions = [
                *regions,
                PlateRegion((0.0, 0.0, float(width), float(height)), None, "FALLBACK"),
            ]

        frame_best: tuple[PlateReading, float | None, bool] | None = None
        for region in regions:
            crop = crop_original(frame, region.bbox)
            image, sharp = preprocessor(crop, prep_settings)
            if sharp:
                any_sharp = True
            if not sharp:
                continue
            reading: PlateReading = ocr_engine.read(image)
            if not reading.raw:
                continue
            is_plausible = plausible_plate(reading.normalized)
            if frame_best is None:
                frame_best = (reading, region.confidence, is_plausible)
            elif is_plausible and not frame_best[2]:
                frame_best = (reading, region.confidence, True)
            elif is_plausible == frame_best[2] and reading.confidence > frame_best[0].confidence:
                frame_best = (reading, region.confidence, is_plausible)
            if is_plausible and reading.confidence >= 0.82:
                break

        if frame_best is not None:
            candidates.append((index, frame_best[0], frame_best[1], frame_best[2]))

    if not candidates:
        return RecognitionSummary(sharp=any_sharp, best_image_index=0)

    plausible_candidates = [c for c in candidates if c[3]]
    pool = plausible_candidates if plausible_candidates else candidates

    counts = Counter(c[1].normalized for c in pool if c[1].normalized)
    if not counts:
        best = max(pool, key=lambda item: item[1].confidence)
        return RecognitionSummary(
            plate_raw=best[1].raw,
            plate_normalized=best[1].normalized,
            ocr_confidence=best[1].confidence,
            vehicle_confidence=best[2],
            plate_samples=1,
            sharp=any_sharp,
            best_image_index=best[0],
        )

    def plate_rank(plate_norm: str) -> tuple[int, float]:
        matching = [c for c in pool if c[1].normalized == plate_norm]
        return (len(matching), max(c[1].confidence for c in matching))

    winning_norm = max(counts.keys(), key=plate_rank)
    winning_items = [c for c in pool if c[1].normalized == winning_norm]
    best_item = max(winning_items, key=lambda item: item[1].confidence)

    return RecognitionSummary(
        plate_raw=best_item[1].raw,
        plate_normalized=best_item[1].normalized,
        ocr_confidence=best_item[1].confidence,
        vehicle_confidence=best_item[2],
        plate_samples=len(winning_items),
        sharp=any_sharp,
        best_image_index=best_item[0],
    )


class VisionPipelineRuntime:
    def __init__(self, settings: GateSettings) -> None:
        self.settings = settings
        self.lock = threading.Lock()
        self.detector = (
            YoloVehicleDetector(
                DetectorSettings(
                    model=settings.yolo_model,
                    device=settings.device,
                    confidence=settings.yolo_confidence,
                    image_size=settings.image_size,
                )
            )
            if settings.yolo_enabled
            else None
        )
        self.locator = GatePlateLocator(
            mode=settings.plate_mode,
            scan_region=settings.scan_region,
            prefer_vehicle_crop=settings.prefer_vehicle_crop,
            model_path=settings.plate_model_path,
            class_ids=settings.plate_class_ids,
            confidence=settings.plate_confidence,
            device=settings.device,
        )
        self.prep_settings = PreprocessSettings(**settings.preprocess)
        self.ocr_engine = PaddlePlateOcr(settings.ocr)

    def recognize_buffers(self, raw_images: list[bytes]) -> RecognitionSummary:
        frames = [decode_jpeg_bytes(buf) for buf in raw_images]
        with self.lock:
            return recognize_frames(
                frames,
                detector=self.detector,
                locator=self.locator,
                ocr_engine=self.ocr_engine,
                prep_settings=self.prep_settings,
            )


def make_handler(runtime: Any):
    class VisionHttpHandler(BaseHTTPRequestHandler):
        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            encoded = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self) -> None:
            if self.path.rstrip("/") == "/health":
                self._send_json(
                    HTTPStatus.OK,
                    {"status": "ok", "service": "smart-parking-vision"},
                )
                return
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})

        def do_POST(self) -> None:
            if self.path.rstrip("/") != "/recognize":
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
                return

            content_length = int(self.headers.get("Content-Length", "0"))
            if content_length <= 0 or content_length > 12 * 1024 * 1024:
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "Payload must be between 1 byte and 12MB"},
                )
                return

            raw_body = self.rfile.read(content_length)
            content_type = (self.headers.get("Content-Type") or "").lower()

            try:
                if "application/json" in content_type:
                    payload = json.loads(raw_body.decode("utf-8"))
                    encoded_images = payload.get("images") or []
                    if not isinstance(encoded_images, list) or not encoded_images:
                        raise ValueError("JSON body must include non-empty 'images' array")
                    buffers = [
                        base64.b64decode(str(item).split(",")[-1])
                        for item in encoded_images[:5]
                    ]
                else:
                    buffers = [raw_body]

                summary = runtime.recognize_buffers(buffers)
                self._send_json(HTTPStatus.OK, summary.to_dict())
            except ValueError as error:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
            except (OSError, RuntimeError, TypeError) as error:  # pragma: no cover
                self._send_json(
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                    {"error": f"Recognition failed: {error}"},
                )

        def log_message(self, format: str, *args: Any) -> None:
            if os.getenv("VISION_HTTP_QUIET") == "1":
                return
            super().log_message(format, *args)

    return VisionHttpHandler


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Smart Parking HTTP ANPR Service (receives JPEG snapshots from API / ESP32-CAM)"
    )
    parser.add_argument(
        "--settings",
        default="config/gate.example.json",
        help="Path to gate JSON settings",
    )
    parser.add_argument("--host", default=os.getenv("VISION_HTTP_HOST", "0.0.0.0"))
    parser.add_argument(
        "--port", type=int, default=int(os.getenv("VISION_HTTP_PORT", "8000"))
    )
    return parser


def main() -> int:
    args = build_parser().parse_args()
    settings = load_gate_settings(args.settings)
    print(f"Loading YOLO + PaddleOCR from {args.settings}...", flush=True)
    runtime = VisionPipelineRuntime(settings)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(runtime))
    print(
        f"Smart Parking Vision HTTP Service listening on http://{args.host}:{args.port}",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
