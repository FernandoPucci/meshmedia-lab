"""Reproducible local MM1 tiled transmission benchmark for Issue #60."""

from __future__ import annotations

import argparse
import json
import math
import random
import struct
import time
from pathlib import Path

from PIL import Image

from meshmedia_lab.codec.decoder import ImageDecoder
from meshmedia_lab.codec.encoder import EncodedImage, ImageEncoder
from meshmedia_lab.codec.rgb332 import EncodedRgb332Image, Rgb332Decoder, Rgb332Encoder
from meshmedia_lab.codec.rle import rle_decode, rle_encode
from meshmedia_lab.codec.tiles import split_image_tiles
from meshmedia_lab.media import CODEC_GRAYSCALE_PACKED, CODEC_RGB332
from meshmedia_lab.protocol.descriptor import TransmissionDescriptor
from meshmedia_lab.protocol.fragmenter import Fragmenter
from meshmedia_lab.protocol.packet import Packet
from meshmedia_lab.protocol.tiled import TileReassembler, packetize_tiles, transmission_stats
from meshmedia_lab.protocol.packet import (
    FLAG_FIRST_FRAGMENT,
    FLAG_INLINE_DESCRIPTOR,
    FLAG_LAST_FRAGMENT,
)

_LEGACY_PART = struct.Struct("!2sBHHHHH")


def _pixels_from_file(path: Path, codec: str, width: int, height: int):
    with Image.open(path) as source:
        if codec == "rgb332":
            image = source.convert("RGB")
            return tuple(
                tuple(image.getpixel((x, y)) for x in range(image.width))
                for y in range(image.height)
            )
        image = source.convert("L")
        return tuple(
            tuple(image.getpixel((x, y)) for x in range(image.width))
            for y in range(image.height)
        )


def _decode_tile(metadata, tile_data, width, height):
    if metadata.codec == CODEC_RGB332:
        return Rgb332Decoder().decode(EncodedRgb332Image(width, height, tile_data))
    return ImageDecoder().decode(
        EncodedImage(width, height, metadata.levels, tile_data)
    )


def _render_tiles(metadata, tiles, *, missing: set[tuple[int, int]]):
    if metadata.codec == CODEC_RGB332:
        canvas = [[(0, 0, 0)] * metadata.width for _ in range(metadata.height)]
    else:
        canvas = [[0] * metadata.width for _ in range(metadata.height)]
    for tile in tiles:
        if (tile.tile_x, tile.tile_y) in missing:
            continue
        decoded = _decode_tile(metadata, rle_decode(rle_encode(tile.data), len(tile.data)),
                               tile.width, tile.height)
        for row, pixels in enumerate(decoded):
            canvas[tile.y + row][tile.x:tile.x + tile.width] = pixels
    return tuple(tuple(row) for row in canvas)


def _save_pixels(path: Path, pixels, codec: str):
    if codec == "rgb332":
        image = Image.new("RGB", (len(pixels[0]), len(pixels)))
        image.putdata([pixel for row in pixels for pixel in row])
    else:
        image = Image.new("L", (len(pixels[0]), len(pixels)))
        image.putdata([pixel for row in pixels for pixel in row])
    image.save(path)


def _prepare(codec: str, pixels, width: int, height: int, levels: int):
    if codec == "rgb332":
        encoded = Rgb332Encoder(width, height).encode(pixels)
    else:
        encoded = ImageEncoder(width, height, levels).encode(pixels)
    tiles = split_image_tiles(
        encoded.data,
        width=width,
        height=height,
        codec=encoded.metadata.codec,
        levels=levels if codec == "grayscale" else 0,
    )
    return encoded, tiles


def _measure(function, repeats=5):
    start = time.perf_counter_ns()
    value = None
    for _ in range(repeats):
        value = function()
    elapsed = time.perf_counter_ns() - start
    return value, elapsed / repeats / 1_000_000


def _legacy_tiled_packets(tiles, *, metadata, image_id, payload_size):
    """Serialize the previous one-TL-record-per-MM1 framing for comparison."""
    descriptor = TransmissionDescriptor(
        metadata=metadata,
        encoded_length=sum(len(rle_encode(tile.data)) for tile in tiles),
        version=2,
        compression_id=1,
        tile_width=16,
        tile_height=16,
        tile_columns=(metadata.width + 15) // 16,
        tile_rows=(metadata.height + 15) // 16,
    ).to_bytes()
    record_capacity = payload_size - _LEGACY_PART.size
    first_capacity = record_capacity - len(descriptor)
    payloads = []
    for tile in tiles:
        encoded = rle_encode(tile.data)
        chunks = []
        offset = 0
        while offset < len(encoded):
            capacity = first_capacity if not payloads and not chunks else record_capacity
            chunks.append(encoded[offset:offset + capacity])
            offset += len(chunks[-1])
        if not chunks:
            chunks = [b""]
        count = len(chunks)
        offset = 0
        for number, chunk in enumerate(chunks):
            payloads.append(
                _LEGACY_PART.pack(
                    b"TL", 1, tile.tile_y * ((metadata.width + 15) // 16) + tile.tile_x,
                    number, count, len(encoded), offset,
                ) + chunk
            )
            offset += len(chunk)
    payloads[0] = descriptor + payloads[0]
    total = len(payloads)
    return tuple(
        Packet(
            metadata=metadata,
            image_id=image_id,
            fragment_number=index,
            total_fragments=total,
            payload=payload,
            flags=FLAG_INLINE_DESCRIPTOR
            | (FLAG_FIRST_FRAGMENT if index == 0 else 0)
            | (FLAG_LAST_FRAGMENT if index == total - 1 else 0),
        )
        for index, payload in enumerate(payloads)
    )


def audit_fixture(path: Path, output: Path, codec: str, width: int, height: int):
    levels = 16
    pixels = _pixels_from_file(path, codec, width, height)
    encoded, tiles = _prepare(codec, pixels, width, height, levels)
    global_rle, encode_ms = _measure(lambda: rle_encode(encoded.data))
    _, decode_ms = _measure(lambda: rle_decode(global_rle, len(encoded.data)))
    tile_rle = tuple(rle_encode(tile.data) for tile in tiles)
    raw_size = len(encoded.data)
    compressed_size = len(global_rle)
    payload = 144
    raw_packets = Fragmenter(max_payload_size=payload).fragment(
        encoded.data, image_id=1, metadata=encoded.metadata
    )
    global_packets = Fragmenter(max_payload_size=payload).fragment(
        global_rle, image_id=1, metadata=encoded.metadata
    )
    legacy_tiled = _legacy_tiled_packets(
        tiles, metadata=encoded.metadata, image_id=1, payload_size=payload
    )
    tiled_packets = packetize_tiles(
        tiles, image_id=1, metadata=encoded.metadata, max_payload_size=payload
    )
    tiled_stats = transmission_stats(tiles, tiled_packets)
    legacy_wire = sum(len(packet.to_bytes()) for packet in legacy_tiled)
    tiled_data = sum(map(len, tile_rle))
    legacy_overhead = legacy_wire - tiled_data
    tiled_overhead = tiled_stats.wire_bytes - tiled_data

    def reassemble():
        receiver = TileReassembler()
        for packet in reversed(tiled_packets):
            receiver.add(Packet.from_bytes(packet.to_bytes()))
        return receiver

    receiver, reassembly_ms = _measure(reassemble)
    received = _render_tiles(
        encoded.metadata,
        tiles,
        missing={
            (tile.tile_x, tile.tile_y)
            for tile in tiles
            if tile.tile_y * ((width + 15) // 16) + tile.tile_x
            not in receiver.completed_tiles
        },
    )
    complete = _render_tiles(encoded.metadata, tiles, missing=set())
    partial = _render_tiles(
        encoded.metadata,
        tiles,
        missing={(0, 0), (1, 1)} if len(tiles) > 1 else {(0, 0)},
    )
    stem = f"{path.stem}-{codec}-{width}x{height}"
    _save_pixels(output / f"{stem}-complete.png", complete, codec)
    _save_pixels(output / f"{stem}-partial.png", partial, codec)
    _save_pixels(output / f"{stem}-received-out-of-order.png", received, codec)
    return {
        "fixture": str(path),
        "codec": codec,
        "resolution": [width, height],
        "raw_codec_bytes": raw_size,
        "global_rle_bytes": compressed_size,
        "tile_rle_bytes": sum(map(len, tile_rle)),
        "global_compression_ratio": compressed_size / raw_size,
        "tile_compression_ratio": sum(map(len, tile_rle)) / raw_size,
        "global_rle_expands": compressed_size > raw_size,
        "tile_rle_expands": sum(map(len, tile_rle)) > raw_size,
        "mm1_packet_estimate": {
            "payload": payload,
            "raw": len(raw_packets),
            "global_rle": len(global_packets),
            "tiled_legacy": len(legacy_tiled),
            "tiled_rle": tiled_stats.message_count,
        },
        "strategies": {
            "raw": {
                "messages": len(raw_packets),
                "wire_bytes": sum(len(packet.to_bytes()) for packet in raw_packets),
                "overhead_bytes": len(raw_packets) * 21,
                "useful_average": len(encoded.data) / len(raw_packets),
                "occupancy_percent": 100 * len(encoded.data) / (len(raw_packets) * payload),
            },
            "global_rle": {
                "messages": len(global_packets),
                "wire_bytes": sum(len(packet.to_bytes()) for packet in global_packets),
                "overhead_bytes": len(global_packets) * 21,
                "useful_average": len(global_rle) / len(global_packets),
                "occupancy_percent": 100 * len(global_rle) / (len(global_packets) * payload),
            },
            "tiled_legacy": {
                "messages": len(legacy_tiled),
                "wire_bytes": legacy_wire,
                "overhead_bytes": legacy_overhead,
                "useful_average": tiled_data / len(legacy_tiled),
                "occupancy_percent": 100 * tiled_data / (len(legacy_tiled) * payload),
            },
            "tiled_packed": {
                "messages": len(tiled_packets),
                "wire_bytes": tiled_stats.wire_bytes,
                "overhead_bytes": tiled_overhead,
                "useful_average": tiled_data / len(tiled_packets),
                "occupancy_percent": 100 * tiled_data / (len(tiled_packets) * payload),
                "fragments_per_tile": list(tiled_stats.fragments_per_tile),
            },
        },
        "measured_average_ms": {
            "global_rle_encode": encode_ms,
            "global_rle_decode": decode_ms,
            "tiled_reassembly": reassembly_ms,
        },
        "tiles": len(tiles),
        "complete_image": f"{stem}-complete.png",
        "partial_image": f"{stem}-partial.png",
        "received_out_of_order_image": f"{stem}-received-out-of-order.png",
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", default="artifacts/issue-60-audit")
    args = parser.parse_args()
    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    root = Path(__file__).parents[1]
    cases = [
        (root / "test-images/32x32/cartoon_1_32x32.jpg", "rgb332", 32, 32),
        (root / "test-images/62x64/64x64.jpeg", "rgb332", 64, 64),
        (root / "test-images/62x64/cartoon_1_62x64.jpg", "rgb332", 62, 64),
        (root / "test-images/32x32/cartoon_1_32x32.jpg", "grayscale", 32, 32),
        (root / "test-images/128x128/cartoon_1_128x128.jpg", "grayscale", 128, 128),
    ]
    results = [audit_fixture(case[0], output, case[1], case[2], case[3]) for case in cases]
    random_source = random.Random(7)
    for name, data in (
        ("alternating-1024", bytes(index & 1 for index in range(1024))),
        ("random-seed-7-1024", bytes(random_source.randrange(256) for _ in range(1024))),
    ):
        # This is deliberately a byte-level control case, not an image result.
        encoded = rle_encode(data)
        results.append({
            "fixture": name,
            "kind": "byte_control",
            "raw_codec_bytes": len(data),
            "global_rle_bytes": len(encoded),
            "global_rle_expands": len(encoded) > len(data),
            "measured_average_ms": {
                "global_rle_encode": _measure(lambda: rle_encode(data))[1],
                "global_rle_decode": _measure(lambda: rle_decode(encoded, len(data)))[1],
            },
            "mm1_packet_estimate": None,
        })
    (output / "report.json").write_text(
        json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(json.dumps(results, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
