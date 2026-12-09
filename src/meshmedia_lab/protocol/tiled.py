"""MM1 tiled framing and independent progressive reassembly."""
from __future__ import annotations

import struct
import time
from dataclasses import dataclass
from typing import Callable

from meshmedia_lab.codec.rle import rle_decode, rle_encode
from meshmedia_lab.codec.tiles import ImageTile, expected_tile_size
from meshmedia_lab.media import ImageMetadata

from .descriptor import (
    COMPRESSION_RLE,
    TILED_DESCRIPTOR_VERSION,
    DescriptorError,
    TransmissionDescriptor,
)
from .packet import FLAG_FIRST_FRAGMENT, FLAG_INLINE_DESCRIPTOR, FLAG_LAST_FRAGMENT, Packet

TILE_MARKER = b"TL"
TILE_VERSION = 1
_PART = struct.Struct("!2sBHHHHH")
PART_HEADER_SIZE = _PART.size


class TiledTransmissionError(ValueError):
    """Raised for malformed tiled transmission data."""


@dataclass(frozen=True, slots=True)
class TilePart:
    tile_index: int
    part_number: int
    part_count: int
    transmitted_length: int
    offset: int
    data: bytes

    def to_bytes(self) -> bytes:
        if not 0 <= self.tile_index <= 0xFFFF:
            raise TiledTransmissionError("tile index is out of range")
        if not 0 <= self.part_number < self.part_count <= 0xFFFF:
            raise TiledTransmissionError("invalid tile part number")
        if not 1 <= self.transmitted_length <= 0xFFFF:
            raise TiledTransmissionError("invalid transmitted length")
        if not 0 <= self.offset <= 0xFFFF or self.offset + len(self.data) > self.transmitted_length:
            raise TiledTransmissionError("invalid tile part offset")
        return _PART.pack(TILE_MARKER, TILE_VERSION, self.tile_index, self.part_number,
                          self.part_count, self.transmitted_length, self.offset) + self.data

    @classmethod
    def from_bytes(cls, raw: bytes) -> "TilePart":
        if len(raw) < PART_HEADER_SIZE:
            raise TiledTransmissionError("tile part header is truncated")
        marker, version, tile, number, count, transmitted, offset = _PART.unpack(raw[:PART_HEADER_SIZE])
        if marker != TILE_MARKER or version != TILE_VERSION:
            raise TiledTransmissionError("invalid tile part marker or version")
        data = raw[PART_HEADER_SIZE:]
        if count == 0 or number >= count or transmitted == 0:
            raise TiledTransmissionError("invalid tile part counts")
        if offset + len(data) > transmitted:
            raise TiledTransmissionError("tile part exceeds transmitted length")
        return cls(tile, number, count, transmitted, offset, data)


@dataclass(frozen=True, slots=True)
class TileTransmissionStats:
    tile_count: int
    original_sizes: tuple[int, ...]
    transmitted_sizes: tuple[int, ...]
    fragments_per_tile: tuple[int, ...]
    message_count: int
    wire_bytes: int
    overhead_bytes: int

    @property
    def compression_percent(self) -> float:
        original = sum(self.original_sizes)
        transmitted = sum(self.transmitted_sizes)
        return 100.0 * (1.0 - transmitted / original) if original else 0.0


@dataclass(frozen=True, slots=True)
class TiledFragmenter:
    """Prepare tiles and packetize them through the MM1 Packet API."""

    max_payload_size: int = 64

    def fragment(self, tiles: tuple[ImageTile, ...], *, image_id: int,
                 metadata: ImageMetadata) -> tuple[Packet, ...]:
        return packetize_tiles(
            tiles, image_id=image_id, metadata=metadata,
            max_payload_size=self.max_payload_size,
        )


def packetize_tiles(tiles: tuple[ImageTile, ...], *, image_id: int,
                    metadata: ImageMetadata, max_payload_size: int = 64,
                    descriptor: TransmissionDescriptor | None = None) -> tuple[Packet, ...]:
    """Serialize one real MM1 packet per RLE-compressed tile part."""
    if max_payload_size < PART_HEADER_SIZE:
        raise TiledTransmissionError("payload is too small for a tile part")
    columns = (metadata.width + 15) // 16
    rows = (metadata.height + 15) // 16
    compressed = tuple(rle_encode(tile.data) for tile in tiles)
    if descriptor is None:
        descriptor = TransmissionDescriptor(
            metadata=metadata, encoded_length=sum(map(len, compressed)),
            version=TILED_DESCRIPTOR_VERSION, compression_id=COMPRESSION_RLE,
            tile_width=16, tile_height=16, tile_columns=columns, tile_rows=rows,
        )
    if descriptor.metadata != metadata or descriptor.version != TILED_DESCRIPTOR_VERSION:
        raise TiledTransmissionError("invalid tiled descriptor")
    prefix = descriptor.to_bytes()
    capacity = max_payload_size - PART_HEADER_SIZE
    if capacity <= 0:
        raise TiledTransmissionError("payload cannot fit tile header")
    payloads: list[bytes] = []
    first_capacity = capacity - len(prefix)
    if first_capacity <= 0:
        raise TiledTransmissionError("payload cannot fit descriptor and first tile part")
    for tile, encoded in zip(tiles, compressed):
        tile_index = tile.tile_y * columns + tile.tile_x
        if not 0 <= tile_index < columns * rows:
            raise TiledTransmissionError("tile index is outside the descriptor grid")
        chunks = []
        offset = 0
        chunk_capacity = first_capacity if not payloads else capacity
        while offset < len(encoded):
            chunks.append(encoded[offset:offset + chunk_capacity])
            offset += len(chunks[-1])
        if not chunks:
            chunks = [b""]
        count = len(chunks)
        offset = 0
        for number, chunk in enumerate(chunks):
            payloads.append(TilePart(tile_index, number, count, len(encoded), offset, chunk).to_bytes())
            offset += len(chunk)
    if not payloads:
        raise TiledTransmissionError("at least one tile is required")
    # Descriptor belongs to packet zero. Its additional bytes reduce only that packet's data.
    if len(prefix) + len(payloads[0]) > max_payload_size:
        raise TiledTransmissionError("payload cannot fit descriptor and first tile part")
    payloads[0] = prefix + payloads[0]
    total = len(payloads)
    if total > 0xFFFF:
        raise TiledTransmissionError("too many tiled fragments")
    return tuple(Packet(metadata, image_id, number, total, payload,
                        FLAG_INLINE_DESCRIPTOR
                        | (FLAG_FIRST_FRAGMENT if number == 0 else 0)
                        | (FLAG_LAST_FRAGMENT if number == total - 1 else 0))
                 for number, payload in enumerate(payloads))


def transmission_stats(tiles: tuple[ImageTile, ...], packets: tuple[Packet, ...]) -> TileTransmissionStats:
    original = tuple(len(tile.data) for tile in tiles)
    transmitted = tuple(len(rle_encode(tile.data)) for tile in tiles)
    counts = [0] * len(tiles)
    for packet in packets:
        raw = packet.payload
        if packet.fragment_number == 0:
            _, raw = TransmissionDescriptor.from_payload(raw)
        part = TilePart.from_bytes(raw)
        counts[part.tile_index] += 1
    wire = sum(len(packet.to_bytes()) for packet in packets)
    return TileTransmissionStats(len(tiles), original, transmitted, tuple(counts), len(packets), wire,
                                 wire - sum(transmitted))


@dataclass(frozen=True, slots=True)
class DecodedTile:
    tile: ImageTile
    pixels: tuple


@dataclass(frozen=True, slots=True)
class TileState:
    status: str
    received_parts: int
    expected_parts: int | None
    bytes_held: int


class TileReassembler:
    """Reassemble, validate and decode tiles independently."""
    def __init__(self, *, tile_timeout: float | None = None, clock: Callable[[], float] = time.monotonic) -> None:
        self.descriptor: TransmissionDescriptor | None = None
        self._image_id: int | None = None
        self._total: int | None = None
        self._metadata: ImageMetadata | None = None
        self._parts: dict[int, dict[int, TilePart]] = {}
        self._tiles: dict[int, DecodedTile] = {}
        self._states: dict[int, str] = {}
        self._expired: set[int] = set()
        self._invalid: set[int] = set()
        self._last_seen: dict[int, float] = {}
        self._ready: list[DecodedTile] = []
        self._timeout = tile_timeout
        self._clock = clock
        self._rejected = False

    @property
    def rejected(self) -> bool: return self._rejected
    @property
    def rendered_tiles(self) -> tuple[DecodedTile, ...]: return tuple(self._tiles.values())
    @property
    def completed_tiles(self) -> tuple[int, ...]: return tuple(sorted(self._tiles))
    @property
    def expired_tiles(self) -> tuple[int, ...]: return tuple(sorted(self._expired))

    def drain_ready(self) -> tuple[DecodedTile, ...]:
        """Return all tiles completed while processing one or more packets."""
        ready = tuple(self._ready)
        self._ready.clear()
        return ready

    def state(self, tile_index: int) -> TileState:
        parts = self._parts.get(tile_index, {})
        expected = next(iter(parts.values())).part_count if parts else None
        return TileState(self._states.get(tile_index, "absent"), len(parts), expected,
                         sum(len(part.data) for part in parts.values()))

    def expire(self, now: float | None = None) -> tuple[int, ...]:
        if self._timeout is None:
            return ()
        now = self._clock() if now is None else now
        expired = []
        for index, seen in tuple(self._last_seen.items()):
            if index not in self._tiles and now - seen >= self._timeout:
                self._parts.pop(index, None)
                self._last_seen.pop(index, None)
                self._expired.add(index)
                self._states[index] = "expired"
                expired.append(index)
        return tuple(sorted(expired))

    def add(self, packet: Packet) -> DecodedTile | None:
        if self._rejected:
            raise TiledTransmissionError("tiled transmission is rejected")
        try:
            result = self._add(packet)
            if result is not None:
                self._ready.append(result)
            return self._ready.pop(0) if self._ready else None
        except DescriptorError:
            self._rejected = True
            raise
        except TiledTransmissionError:
            return None

    def _add(self, packet: Packet) -> DecodedTile | None:
        if not packet.flags & FLAG_INLINE_DESCRIPTOR:
            raise TiledTransmissionError("tiled packet requires descriptor flag")
        raw = packet.payload
        if packet.fragment_number == 0:
            self.descriptor, raw = TransmissionDescriptor.from_payload(raw)
            if self.descriptor.version != TILED_DESCRIPTOR_VERSION:
                raise TiledTransmissionError("packet does not contain tiled descriptor")
            for index in tuple(self._parts):
                decoded = self._decode_if_complete(index)
                if decoded is not None:
                    self._ready.append(decoded)
        if self._image_id is None:
            self._image_id, self._total, self._metadata = packet.image_id, packet.total_fragments, packet.metadata
        if (packet.image_id, packet.total_fragments, packet.metadata) != (self._image_id, self._total, self._metadata):
            raise TiledTransmissionError("inconsistent tiled packet metadata")
        expected_flags = FLAG_INLINE_DESCRIPTOR | (FLAG_FIRST_FRAGMENT if packet.fragment_number == 0 else 0) | (FLAG_LAST_FRAGMENT if packet.fragment_number == packet.total_fragments - 1 else 0)
        if packet.flags != expected_flags:
            raise TiledTransmissionError("invalid tiled fragment flags")
        part = TilePart.from_bytes(raw)
        descriptor = self.descriptor
        if descriptor is not None and part.tile_index >= descriptor.tile_columns * descriptor.tile_rows:
            raise TiledTransmissionError("tile index is outside descriptor grid")
        now = self._clock()
        if part.tile_index in self._expired:
            self._expired.remove(part.tile_index)
        if part.tile_index in self._invalid:
            return None
        existing = self._parts.setdefault(part.tile_index, {}).get(part.part_number)
        if existing is not None:
            if existing != part:
                self._states[part.tile_index] = "invalid"
                self._invalid.add(part.tile_index)
                self._parts.pop(part.tile_index, None)
            return None
        self._parts[part.tile_index][part.part_number] = part
        self._last_seen[part.tile_index] = now
        self._states[part.tile_index] = "receiving"
        return self._decode_if_complete(part.tile_index)

    def _decode_if_complete(self, index: int) -> DecodedTile | None:
        if index in self._tiles or index in self._invalid or self.descriptor is None or self._metadata is None:
            return None
        parts = self._parts[index]
        first = next(iter(parts.values()))
        if len(parts) != first.part_count or set(parts) != set(range(first.part_count)):
            return None
        ordered = [parts[n] for n in range(first.part_count)]
        if any(p.transmitted_length != first.transmitted_length for p in ordered):
            raise TiledTransmissionError("inconsistent tile transmitted length")
        if any(p.offset != sum(len(q.data) for q in ordered[:n]) for n, p in enumerate(ordered)):
            raise TiledTransmissionError("tile parts do not form contiguous coverage")
        encoded = b"".join(p.data for p in ordered)
        if len(encoded) != first.transmitted_length:
            raise TiledTransmissionError("tile transmitted length mismatch")
        row, column = divmod(index, self.descriptor.tile_columns)
        width = min(self.descriptor.tile_width, self._metadata.width - column * self.descriptor.tile_width)
        height = min(self.descriptor.tile_height, self._metadata.height - row * self.descriptor.tile_height)
        raw = rle_decode(encoded, expected_size=expected_tile_size(width, height, self._metadata.codec, self._metadata.levels))
        tile = ImageTile(column, row, column * self.descriptor.tile_width, row * self.descriptor.tile_height, width, height, raw)
        # Avoid importing a second codec abstraction here: decode through the existing public codec APIs.
        if self._metadata.codec == 2:
            from meshmedia_lab.codec.rgb332 import EncodedRgb332Image, Rgb332Decoder
            pixels = Rgb332Decoder().decode(EncodedRgb332Image(width, height, raw))
        else:
            from meshmedia_lab.codec.encoder import EncodedImage
            from meshmedia_lab.codec.decoder import ImageDecoder
            pixels = ImageDecoder().decode(EncodedImage(width, height, self._metadata.levels, raw))
        decoded = DecodedTile(tile, pixels)
        self._tiles[index] = decoded
        self._states[index] = "complete"
        self._last_seen.pop(index, None)
        return decoded


__all__ = ["DecodedTile", "PART_HEADER_SIZE", "TilePart", "TileReassembler",
           "TileState", "TileTransmissionStats", "TiledFragmenter",
           "TiledTransmissionError", "packetize_tiles", "transmission_stats"]
