"""Reproducible AVIF/RGB332/Grayscale16 comparison benchmark."""

from __future__ import annotations

import argparse
import csv
import json
import math
import platform
import subprocess
import time
from pathlib import Path
from typing import Any, TypeAlias

try:
    import PIL
    from PIL import Image
except ImportError:  # pragma: no cover - depends on the local extra
    Image = None
    PIL = None

from apps.local.common import parse_resolution
from meshmedia_lab import __version__ as software_version
from meshmedia_lab.codec.avif import (
    AvifDecoder,
    AvifEncoder,
    EncodedAvifImage,
    avif_support_available,
)
from meshmedia_lab.codec.decoder import ImageDecoder
from meshmedia_lab.codec.encoder import ImageEncoder
from meshmedia_lab.codec.rgb332 import Rgb332Decoder, Rgb332Encoder
from meshmedia_lab.media import CODEC_AVIF, CODEC_GRAYSCALE_PACKED, CODEC_RGB332

RgbPixels: TypeAlias = tuple[tuple[tuple[int, int, int], ...], ...]
GrayPixels: TypeAlias = tuple[tuple[int, ...], ...]
Pixel = tuple[int, int, int]

RESOLUTION_DIRECTORIES = {
    (32, 32): "32x32",
    (64, 64): "62x64",
    (128, 128): "128x128",
}
SUPPORTED_SUFFIXES = {".jpeg", ".jpg", ".png", ".webp"}
CODEC_ORDER = ("avif", "rgb332", "grayscale")
PAYLOAD_DEFAULT = (64,)
QUALITY_DEFAULT = (30, 45, 60, 75)


def mm1_cost(encoded_bytes: int, payload_limit: int) -> dict[str, int]:
    """Calculate legacy MM1 overhead without adding a descriptor."""

    if encoded_bytes <= 0:
        raise ValueError("encoded_bytes must be positive")
    if not 1 <= payload_limit <= 255:
        raise ValueError("payload_limit must be between 1 and 255")
    fragment_count = max(
        1,
        (encoded_bytes + payload_limit - 1) // payload_limit,
    )
    header_bytes = fragment_count * 19
    crc_bytes = fragment_count * 2
    overhead_bytes = header_bytes + crc_bytes
    return {
        "encoded_bytes": encoded_bytes,
        "fragment_count": fragment_count,
        "header_bytes": header_bytes,
        "crc_bytes": crc_bytes,
        "overhead_bytes": overhead_bytes,
        "wire_bytes": encoded_bytes + overhead_bytes,
    }


def _git_commit(source_root: Path) -> str | None:
    try:
        completed = subprocess.run(
            ["git", "rev-parse", "HEAD"],
            cwd=source_root,
            check=True,
            capture_output=True,
            text=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return None
    return completed.stdout.strip() or None


def _load_source(path: Path) -> tuple[RgbPixels, GrayPixels]:
    if Image is None:
        raise RuntimeError("Pillow is required; install the local extra")
    with Image.open(path) as source:
        rgb = source.convert("RGB")
        gray = source.convert("L")
        width, height = source.size
        rgb_values = tuple(rgb.getdata())
        gray_values = tuple(int(value) for value in gray.getdata())
    rgb_pixels = tuple(
        tuple(rgb_values[offset + x] for x in range(width))
        for offset in range(0, width * height, width)
    )
    gray_pixels = tuple(
        tuple(gray_values[offset + x] for x in range(width))
        for offset in range(0, width * height, width)
    )
    return rgb_pixels, gray_pixels


def _resize_pixels(
    pixels: tuple[tuple[Pixel, ...], ...],
    width: int,
    height: int,
) -> tuple[tuple[Pixel, ...], ...]:
    source_height = len(pixels)
    source_width = len(pixels[0])
    return tuple(
        tuple(
            pixels[
                min(source_height - 1, y * source_height // height)
            ][min(source_width - 1, x * source_width // width)]
            for x in range(width)
        )
        for y in range(height)
    )


def _resize_gray(
    pixels: GrayPixels,
    width: int,
    height: int,
) -> GrayPixels:
    source_height = len(pixels)
    source_width = len(pixels[0])
    return tuple(
        tuple(
            pixels[
                min(source_height - 1, y * source_height // height)
            ][min(source_width - 1, x * source_width // width)]
            for x in range(width)
        )
        for y in range(height)
    )


def _image_from_rgb(pixels: RgbPixels):
    if Image is None:
        raise RuntimeError("Pillow is required; install the local extra")
    image = Image.new("RGB", (len(pixels[0]), len(pixels)))
    image.putdata([pixel for row in pixels for pixel in row])
    return image


def _gray_as_rgb(pixels: GrayPixels) -> RgbPixels:
    return tuple(
        tuple((pixel, pixel, pixel) for pixel in row)
        for row in pixels
    )


def _image_to_rgb(image) -> RgbPixels:
    rgb = image.convert("RGB")
    width, height = rgb.size
    values = tuple(rgb.getdata())
    return tuple(
        tuple(values[offset + x] for x in range(width))
        for offset in range(0, width * height, width)
    )


def _quality_metrics(
    reference: RgbPixels,
    actual: RgbPixels,
) -> dict[str, float | bool | int]:
    if (len(reference), len(reference[0])) != (
        len(actual),
        len(actual[0]),
    ):
        raise ValueError("reference and reconstructed images have different sizes")

    reference_values = [
        channel
        for row in reference
        for pixel in row
        for channel in pixel
    ]
    actual_values = [
        channel
        for row in actual
        for pixel in row
        for channel in pixel
    ]
    differences = [
        actual_value - reference_value
        for reference_value, actual_value in zip(
            reference_values,
            actual_values,
        )
    ]
    squared_error = sum(value * value for value in differences)
    samples = len(differences)
    mse = squared_error / samples
    psnr = None if mse == 0 else 10.0 * math.log10(
        (255 * 255) / mse
    )
    ssim = _ssim(reference_values, actual_values)
    return {
        "samples": samples,
        "mse": mse,
        "psnr_db": psnr,
        "psnr_infinite": mse == 0,
        "ssim": ssim,
        "pixel_equal": reference_values == actual_values,
        "pixels_different": sum(
            reference_value != actual_value
            for reference_value, actual_value in zip(
                reference_values,
                actual_values,
            )
        ),
    }


def _ssim(reference: list[int], actual: list[int]) -> float:
    """Calculate global SSIM over the RGB samples without extra dependencies."""

    count = len(reference)
    mean_reference = sum(reference) / count
    mean_actual = sum(actual) / count
    variance_reference = sum(
        (value - mean_reference) ** 2 for value in reference
    ) / count
    variance_actual = sum(
        (value - mean_actual) ** 2 for value in actual
    ) / count
    covariance = sum(
        (reference_value - mean_reference)
        * (actual_value - mean_actual)
        for reference_value, actual_value in zip(reference, actual)
    ) / count
    c1 = (0.01 * 255) ** 2
    c2 = (0.03 * 255) ** 2
    return (
        (2 * mean_reference * mean_actual + c1)
        * (2 * covariance + c2)
        / (
            (mean_reference**2 + mean_actual**2 + c1)
            * (variance_reference + variance_actual + c2)
        )
    )


def _source_paths(input_root: Path, resolution: tuple[int, int]) -> tuple[Path, ...]:
    directory_name = RESOLUTION_DIRECTORIES.get(resolution)
    if directory_name is None:
        raise ValueError(f"unsupported benchmark resolution: {resolution}")
    directory = input_root / directory_name
    paths = tuple(
        path
        for path in sorted(directory.iterdir())
        if path.is_file() and path.suffix.lower() in SUPPORTED_SUFFIXES
    )
    if not paths:
        raise ValueError(f"no image fixtures found in {directory}")
    return paths


def _encode_decode(
    *,
    codec: str,
    rgb_source: RgbPixels,
    gray_source: GrayPixels,
    width: int,
    height: int,
    quality: int | None,
    speed: int,
    subsampling: str,
) -> tuple[bytes, RgbPixels, int, int]:
    resized_rgb = _resize_pixels(rgb_source, width, height)
    resized_gray = _resize_gray(gray_source, width, height)

    if codec == "grayscale":
        encoder = ImageEncoder(width=width, height=height, levels=16)
        encode_start = time.perf_counter_ns()
        encoded = encoder.encode(resized_gray)
        encode_time_ns = time.perf_counter_ns() - encode_start
        decode_start = time.perf_counter_ns()
        decoded = ImageDecoder().decode(encoded)
        decode_time_ns = time.perf_counter_ns() - decode_start
        return (
            encoded.data,
            _gray_as_rgb(decoded),
            encode_time_ns,
            decode_time_ns,
        )

    if codec == "rgb332":
        encoder = Rgb332Encoder(width=width, height=height)
        encode_start = time.perf_counter_ns()
        encoded = encoder.encode(resized_rgb)
        encode_time_ns = time.perf_counter_ns() - encode_start
        decode_start = time.perf_counter_ns()
        decoded = Rgb332Decoder().decode(encoded)
        decode_time_ns = time.perf_counter_ns() - decode_start
        return encoded.data, decoded, encode_time_ns, decode_time_ns

    if quality is None:
        raise ValueError("AVIF quality is required")
    image = _image_from_rgb(resized_rgb)
    encode_start = time.perf_counter_ns()
    encoded = AvifEncoder(
        quality=quality,
        speed=speed,
        subsampling=subsampling,
    ).encode(image)
    encode_time_ns = time.perf_counter_ns() - encode_start
    decode_start = time.perf_counter_ns()
    decoded = AvifDecoder().decode(
        EncodedAvifImage(
            width=encoded.width,
            height=encoded.height,
            data=encoded.data,
        )
    )
    decode_time_ns = time.perf_counter_ns() - decode_start
    return (
        encoded.data,
        _image_to_rgb(decoded),
        encode_time_ns,
        decode_time_ns,
    )


def _codec_id(codec: str) -> int:
    return {
        "grayscale": CODEC_GRAYSCALE_PACKED,
        "rgb332": CODEC_RGB332,
        "avif": CODEC_AVIF,
    }[codec]


def _run_case(
    *,
    path: Path,
    input_root: Path,
    resolution: tuple[int, int],
    codec: str,
    quality: int | None,
    speed: int,
    subsampling: str,
    payload_limit: int,
    repository_commit: str | None,
) -> dict[str, Any]:
    width, height = resolution
    rgb_source, gray_source = _load_source(path)
    encode_data, reconstructed, encode_time_ns, decode_time_ns = _encode_decode(
        codec=codec,
        rgb_source=rgb_source,
        gray_source=gray_source,
        width=width,
        height=height,
        quality=quality,
        speed=speed,
        subsampling=subsampling,
    )
    reference = _resize_pixels(rgb_source, width, height)
    cost = mm1_cost(len(encode_data), payload_limit)
    quality_result = _quality_metrics(reference, reconstructed)
    relative_path = path.relative_to(input_root).as_posix()
    return {
        "schema_version": 1,
        "benchmark": "issue-76-avif-codec-comparison",
        "environment": "local-benchmark",
        "software_version": software_version,
        "protocol_version": 1,
        "repository_commit": repository_commit,
        "python_version": platform.python_version(),
        "pillow_version": getattr(PIL, "__version__", None),
        "avif_support": avif_support_available(),
        "source_path": relative_path,
        "source_file_bytes": path.stat().st_size,
        "source_dimensions": {
            "width": len(rgb_source[0]),
            "height": len(rgb_source),
        },
        "width": width,
        "height": height,
        "resolution": f"{width}x{height}",
        "codec": codec,
        "codec_id": _codec_id(codec),
        "levels": 16 if codec == "grayscale" else 0,
        "codec_parameters": {
            "quality": quality,
            "speed": speed if codec == "avif" else None,
            "subsampling": subsampling if codec == "avif" else None,
        },
        "payload_limit": payload_limit,
        **cost,
        "encode_time_ns": encode_time_ns,
        "decode_time_ns": decode_time_ns,
        "quality": quality,
        "quality_metrics": quality_result,
    }


def run_benchmark(
    *,
    input_root: Path,
    output_directory: Path,
    resolutions: tuple[tuple[int, int], ...] = tuple(
        RESOLUTION_DIRECTORIES
    ),
    codecs: tuple[str, ...] = CODEC_ORDER,
    payload_limits: tuple[int, ...] = PAYLOAD_DEFAULT,
    qualities: tuple[int, ...] = QUALITY_DEFAULT,
    speed: int = 6,
    subsampling: str = "4:2:0",
) -> list[dict[str, Any]]:
    """Run all selected applicable codec/fixture combinations."""

    if Image is None:
        raise RuntimeError("Pillow is required; install the local extra")
    if "avif" in codecs and not avif_support_available():
        raise RuntimeError(
            "AVIF support is required; install the avif extra"
        )
    if any(codec not in CODEC_ORDER for codec in codecs):
        raise ValueError("unsupported benchmark codec")
    if any(resolution not in RESOLUTION_DIRECTORIES for resolution in resolutions):
        raise ValueError("unsupported benchmark resolution")
    repository_commit = _git_commit(input_root.parent)
    records: list[dict[str, Any]] = []

    for resolution in resolutions:
        paths = _source_paths(input_root, resolution)
        for path in paths:
            for codec in codecs:
                if codec == "rgb332" and resolution[0] > 64:
                    continue
                codec_qualities = qualities if codec == "avif" else (None,)
                for quality in codec_qualities:
                    for payload_limit in payload_limits:
                        records.append(
                            _run_case(
                                path=path,
                                input_root=input_root,
                                resolution=resolution,
                                codec=codec,
                                quality=quality,
                                speed=speed,
                                subsampling=subsampling,
                                payload_limit=payload_limit,
                                repository_commit=repository_commit,
                            )
                        )

    records.sort(
        key=lambda record: (
            str(record["source_path"]),
            str(record["resolution"]),
            str(record["codec"]),
            -1 if record["quality"] is None else int(record["quality"]),
            int(record["payload_limit"]),
        )
    )
    output_directory.mkdir(parents=True, exist_ok=True)
    configuration = {
        "resolutions": [f"{width}x{height}" for width, height in resolutions],
        "codecs": list(codecs),
        "payload_limits": list(payload_limits),
        "qualities": list(qualities),
        "avif_speed": speed,
        "avif_subsampling": subsampling,
        "input_root": str(input_root),
    }
    (output_directory / "results.json").write_text(
        json.dumps(
            {
                "schema_version": 1,
                "benchmark": "issue-76-avif-codec-comparison",
                "configuration": configuration,
                "records": records,
            },
            indent=2,
            sort_keys=True,
        )
        + "\n",
        encoding="utf-8",
    )
    columns = (
        "source_path",
        "source_file_bytes",
        "resolution",
        "codec",
        "codec_id",
        "quality",
        "payload_limit",
        "encoded_bytes",
        "fragment_count",
        "overhead_bytes",
        "wire_bytes",
        "encode_time_ns",
        "decode_time_ns",
        "psnr_db",
        "ssim",
        "pixel_equal",
    )
    with (output_directory / "results.csv").open(
        "w",
        newline="",
        encoding="utf-8",
    ) as stream:
        writer = csv.DictWriter(stream, fieldnames=columns)
        writer.writeheader()
        for record in records:
            quality_result = record["quality_metrics"]
            writer.writerow(
                {
                    column: (
                        quality_result.get(column)
                        if column in {"psnr_db", "ssim", "pixel_equal"}
                        else record.get(column)
                    )
                    for column in columns
                }
            )
    return records


def _resolution_argument(value: str) -> tuple[int, int]:
    try:
        resolution = parse_resolution(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError(str(error)) from error
    if resolution not in RESOLUTION_DIRECTORIES:
        raise argparse.ArgumentTypeError(
            "benchmark resolutions must be 32x32, 64x64 or 128x128"
        )
    return resolution


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Compare AVIF, RGB332 and Grayscale16 for MM1"
    )
    parser.add_argument(
        "--input-root",
        default="test-images",
        help="root containing the 32x32, 62x64 and 128x128 fixtures",
    )
    parser.add_argument(
        "--output-dir",
        default="artifacts/avif-comparison",
        help="directory for JSON and CSV results",
    )
    parser.add_argument(
        "--resolution",
        action="append",
        type=_resolution_argument,
        help="target resolution; repeat to select a subset",
    )
    parser.add_argument(
        "--codec",
        action="append",
        choices=CODEC_ORDER,
        help="codec; repeat to select a subset",
    )
    parser.add_argument(
        "--payload",
        action="append",
        type=int,
        help="MM1 payload limit; repeat for multiple limits",
    )
    parser.add_argument(
        "--quality",
        action="append",
        type=int,
        help="AVIF quality 0..100; repeat for multiple levels",
    )
    parser.add_argument("--avif-speed", type=int, default=6)
    parser.add_argument(
        "--avif-subsampling",
        choices=("4:0:0", "4:2:0", "4:2:2", "4:4:4"),
        default="4:2:0",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    qualities = tuple(args.quality or QUALITY_DEFAULT)
    payload_limits = tuple(args.payload or PAYLOAD_DEFAULT)
    if any(not 0 <= quality <= 100 for quality in qualities):
        raise SystemExit("AVIF quality must be between 0 and 100")
    if any(not 1 <= payload <= 255 for payload in payload_limits):
        raise SystemExit("payload must be between 1 and 255")
    if not 0 <= args.avif_speed <= 10:
        raise SystemExit("AVIF speed must be between 0 and 10")

    records = run_benchmark(
        input_root=Path(args.input_root),
        output_directory=Path(args.output_dir),
        resolutions=tuple(args.resolution or RESOLUTION_DIRECTORIES),
        codecs=tuple(args.codec or CODEC_ORDER),
        payload_limits=payload_limits,
        qualities=qualities,
        speed=args.avif_speed,
        subsampling=args.avif_subsampling,
    )
    print(f"records={len(records)}")
    print(f"results={Path(args.output_dir) / 'results.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
