"""Codec-independent byte framing and reassembly for AVIF Tiled v3."""

from __future__ import annotations

import hashlib
import struct
import time
from collections.abc import Hashable, Iterable
from dataclasses import dataclass, field

from meshmedia_lab.media import CODEC_AVIF, ImageMetadata

from .descriptor import (
    AVIF_TILED_DESCRIPTOR_VERSION,
    COMPRESSION_NONE,
    MAX_AVIF_TILED_TILE_BYTES,
    MAX_AVIF_TILED_TILES,
    DescriptorError,
    TransmissionDescriptor,
)
from .packet import (
    FLAG_FIRST_FRAGMENT,
    FLAG_INLINE_DESCRIPTOR,
    FLAG_LAST_FRAGMENT,
    Packet,
)

TILE_MARKER = b"TL"
TILE_VERSION = 3
_PART = struct.Struct("!2sBIHHIIB")
PART_HEADER_SIZE = _PART.size

MAX_PARTS_PER_TILE = 8_192
AVIF_TILED_PARAMETER_SIZE = 4
MAX_MM1_FRAGMENTS = 65_535
MIN_PAYLOAD_SIZE = 64
MAX_PAYLOAD_SIZE = 144
PRE_DESCRIPTOR_BYTES = 64 * 1024
PRE_DESCRIPTOR_RECORDS = 1_024
SESSION_MEMORY_LIMIT = 4 * 1024 * 1024
GLOBAL_MEMORY_LIMIT = 16 * 1024 * 1024
PART_MEMORY_OVERHEAD = 64
TILE_MEMORY_OVERHEAD = 64
DESCRIPTOR_MEMORY_OVERHEAD = 256


class AvifTiledError(ValueError):
    """Raised for malformed or incompatible AVIF Tiled v3 data."""


@dataclass(frozen=True, slots=True)
class TileBytePart:
    """One interval of the encoded bytes of one spatial tile."""

    tile_index: int
    part_number: int
    part_count: int
    tile_encoded_length: int
    offset: int
    data: bytes

    def __post_init__(self) -> None:
        object.__setattr__(self, "data", bytes(self.data))
        if not 0 <= self.tile_index < MAX_AVIF_TILED_TILES:
            raise AvifTiledError("tile index is out of range")
        if not 1 <= self.part_count <= MAX_PARTS_PER_TILE:
            raise AvifTiledError("invalid AVIF tile part count")
        if not 0 <= self.part_number < self.part_count:
            raise AvifTiledError("invalid AVIF tile part number")
        if not 1 <= self.tile_encoded_length <= MAX_AVIF_TILED_TILE_BYTES:
            raise AvifTiledError("invalid AVIF tile encoded length")
        if not 0 <= self.offset < self.tile_encoded_length:
            raise AvifTiledError("invalid AVIF tile part offset")
        if not self.data or self.offset + len(self.data) > self.tile_encoded_length:
            raise AvifTiledError("invalid AVIF tile part data length")
        if len(self.data) > 0xFF:
            raise AvifTiledError("AVIF tile part data is too long")

    def to_bytes(self) -> bytes:
        return _PART.pack(
            TILE_MARKER,
            TILE_VERSION,
            self.tile_index,
            self.part_number,
            self.part_count,
            self.tile_encoded_length,
            self.offset,
            len(self.data),
        ) + self.data

    @classmethod
    def from_bytes(cls, raw: bytes) -> TileBytePart:
        raw = bytes(raw)
        if len(raw) < PART_HEADER_SIZE:
            raise AvifTiledError("AVIF tile part header is truncated")
        (
            marker,
            version,
            tile_index,
            part_number,
            part_count,
            tile_length,
            offset,
            data_length,
        ) = _PART.unpack(raw[:PART_HEADER_SIZE])
        if marker != TILE_MARKER or version != TILE_VERSION:
            raise AvifTiledError("invalid AVIF tile part marker or version")
        if len(raw) != PART_HEADER_SIZE + data_length:
            raise AvifTiledError("AVIF tile part length does not match record")
        return cls(
            tile_index,
            part_number,
            part_count,
            tile_length,
            offset,
            raw[PART_HEADER_SIZE:],
        )

    @classmethod
    def from_payload(
        cls, payload: bytes, offset: int = 0
    ) -> tuple[TileBytePart, int]:
        if offset < 0 or offset + PART_HEADER_SIZE > len(payload):
            raise AvifTiledError("AVIF tile part header is truncated")
        data_length = payload[offset + PART_HEADER_SIZE - 1]
        end = offset + PART_HEADER_SIZE + data_length
        if end > len(payload):
            raise AvifTiledError("AVIF tile part exceeds packet payload")
        return cls.from_bytes(payload[offset:end]), end


@dataclass(frozen=True, slots=True)
class EncodedTileBytes:
    """Encoded bytes and geometry supplied to the v3 packetizer."""

    tile_index: int
    data: bytes

    def __post_init__(self) -> None:
        object.__setattr__(self, "data", bytes(self.data))
        if not 0 <= self.tile_index < MAX_AVIF_TILED_TILES:
            raise AvifTiledError("tile index is out of range")
        if not 0 < len(self.data) <= MAX_AVIF_TILED_TILE_BYTES:
            raise AvifTiledError("invalid encoded tile length")


@dataclass(frozen=True, slots=True)
class CompleteEncodedTile:
    """A complete encoded tile, ready for an application decoder."""

    tile_index: int
    x: int
    y: int
    width: int
    height: int
    data: bytes

    def __post_init__(self) -> None:
        object.__setattr__(self, "data", bytes(self.data))
        if self.width <= 0 or self.height <= 0 or not self.data:
            raise AvifTiledError("complete tile must have dimensions and bytes")

    @property
    def encoded_bytes(self) -> bytes:
        """Explicit name for callers that distinguish bytes from pixels."""
        return self.data


@dataclass(frozen=True, slots=True)
class TileByteState:
    status: str
    received_parts: int
    expected_parts: int | None
    bytes_held: int


@dataclass
class ReassemblyBudget:
    """Shared global accounting for concurrently active reassemblers."""

    limit: int = GLOBAL_MEMORY_LIMIT
    used: int = 0

    def acquire(self, amount: int) -> None:
        if amount < 0 or self.used + amount > self.limit:
            raise AvifTiledError("global AVIF tiled reassembly memory limit exceeded")
        self.used += amount

    def release(self, amount: int) -> None:
        self.used = max(0, self.used - max(0, amount))


@dataclass(frozen=True, slots=True)
class TileBytePacketizer:
    """Packetize complete encoded tile bytes into MM1 v1 envelopes."""

    max_payload_size: int = 144

    def __post_init__(self) -> None:
        if not MIN_PAYLOAD_SIZE <= self.max_payload_size <= MAX_PAYLOAD_SIZE:
            raise AvifTiledError("AVIF tiled payload must be between 64 and 144")

    def packetize(
        self,
        tiles: Iterable[EncodedTileBytes | tuple[int, bytes]],
        *,
        image_id: int,
        metadata: ImageMetadata,
        descriptor: TransmissionDescriptor,
    ) -> tuple[Packet, ...]:
        if descriptor.version != AVIF_TILED_DESCRIPTOR_VERSION:
            raise AvifTiledError("packetizer requires an AVIF tiled v3 descriptor")
        if descriptor.metadata != metadata:
            raise AvifTiledError("descriptor metadata differs from packet metadata")
        if descriptor.compression_id != COMPRESSION_NONE:
            raise AvifTiledError("AVIF tiled compression must be NONE")

        normalized = []
        for tile in tiles:
            normalized.append(
                tile if isinstance(tile, EncodedTileBytes)
                else EncodedTileBytes(tile[0], tile[1])
            )
        expected_tiles = descriptor.tile_columns * descriptor.tile_rows
        if len(normalized) != expected_tiles:
            raise AvifTiledError("packetizer requires every descriptor tile")
        if {tile.tile_index for tile in normalized} != set(range(expected_tiles)):
            raise AvifTiledError("tile indices do not match descriptor grid")
        if sum(len(tile.data) for tile in normalized) != descriptor.encoded_length:
            raise AvifTiledError("encoded_length is not the exact tile byte sum")

        first_capacity = (
            self.max_payload_size - len(descriptor.to_bytes()) - PART_HEADER_SIZE
        )
        normal_capacity = self.max_payload_size - PART_HEADER_SIZE
        if first_capacity <= 0 or normal_capacity <= 0:
            raise AvifTiledError("payload cannot fit an AVIF tile record")

        # Build parts before packing records so part_count is known. The first
        # part reserves descriptor bytes; every later part has normal capacity.
        parts: list[TileBytePart] = []
        for tile_position, tile in enumerate(normalized):
            capacity = first_capacity if tile_position == 0 else normal_capacity
            chunks = []
            offset = 0
            while offset < len(tile.data):
                size = min(len(tile.data) - offset, capacity)
                chunks.append((offset, tile.data[offset:offset + size]))
                offset += size
                capacity = normal_capacity
            if len(chunks) > MAX_PARTS_PER_TILE:
                raise AvifTiledError("tile requires too many parts")
            parts.extend(
                TileBytePart(
                    tile.tile_index,
                    number,
                    len(chunks),
                    len(tile.data),
                    offset,
                    data,
                )
                for number, (offset, data) in enumerate(chunks)
            )

        payloads: list[bytes] = []
        current = bytearray(descriptor.to_bytes())
        for part in parts:
            raw = part.to_bytes()
            if len(current) + len(raw) > self.max_payload_size:
                if not payloads and len(current) == len(descriptor.to_bytes()):
                    raise AvifTiledError("AVIF tile record does not fit first payload")
                payloads.append(bytes(current))
                current = bytearray()
            if len(current) + len(raw) > self.max_payload_size:
                raise AvifTiledError("AVIF tile record does not fit payload")
            current.extend(raw)
        if current:
            payloads.append(bytes(current))
        if not payloads or len(payloads) > MAX_MM1_FRAGMENTS:
            raise AvifTiledError("invalid AVIF tiled MM1 fragment count")

        total = len(payloads)
        return tuple(
            Packet(
                metadata,
                image_id,
                number,
                total,
                payload,
                (FLAG_INLINE_DESCRIPTOR if number == 0 else 0)
                | (FLAG_FIRST_FRAGMENT if number == 0 else 0)
                | (FLAG_LAST_FRAGMENT if number == total - 1 else 0),
            )
            for number, payload in enumerate(payloads)
        )


def packetize_tile_bytes(
    tiles: Iterable[EncodedTileBytes | tuple[int, bytes]],
    *,
    image_id: int,
    metadata: ImageMetadata,
    descriptor: TransmissionDescriptor,
    max_payload_size: int = MAX_PAYLOAD_SIZE,
) -> tuple[Packet, ...]:
    return TileBytePacketizer(max_payload_size).packetize(
        tiles, image_id=image_id, metadata=metadata, descriptor=descriptor
    )


@dataclass
class TileByteReassembler:
    """Reassemble v3 bytes without importing a codec or renderer."""

    session_key: Hashable | None = None
    tile_timeout: float | None = None
    session_timeout: float | None = None
    clock: object = time.monotonic
    budget: ReassemblyBudget | None = None
    descriptor: TransmissionDescriptor | None = None
    _image_id: int | None = field(default=None, init=False)
    _total_fragments: int | None = field(default=None, init=False)
    _metadata: ImageMetadata | None = field(default=None, init=False)
    _parts: dict[int, dict[int, TileBytePart]] = field(default_factory=dict, init=False)
    _completed: dict[int, None] = field(
        default_factory=dict, init=False
    )
    _completed_signatures: dict[int, dict[int, tuple]] = field(
        default_factory=dict, init=False
    )
    _completed_lengths: dict[int, int] = field(default_factory=dict, init=False)
    _states: dict[int, str] = field(default_factory=dict, init=False)
    _expired: set[int] = field(default_factory=set, init=False)
    _invalid: set[int] = field(default_factory=set, init=False)
    _pending: list[TileBytePart] = field(default_factory=list, init=False)
    _pending_bytes: int = field(default=0, init=False)
    _memory_used: int = field(default=0, init=False)
    _encoded_sum: int = field(default=0, init=False)
    _last_seen: dict[int, float] = field(default_factory=dict, init=False)
    _last_activity: float | None = field(default=None, init=False)
    _ready: list[CompleteEncodedTile] = field(default_factory=list, init=False)
    _ready_memory: int = field(default=0, init=False)
    _rejected: bool = field(default=False, init=False)
    _quarantined: bool = field(default=False, init=False)
    _packet_signatures: dict[int, bytes] = field(default_factory=dict, init=False)

    def __post_init__(self) -> None:
        if self.budget is None:
            self.budget = ReassemblyBudget()

    @property
    def rejected(self) -> bool:
        return self._rejected

    @property
    def quarantined(self) -> bool:
        return self._quarantined

    @property
    def completed_tiles(self) -> tuple[int, ...]:
        return tuple(sorted(self._completed))

    @property
    def rendered_tiles(self) -> tuple[CompleteEncodedTile, ...]:
        return tuple(self._ready)

    @property
    def is_complete(self) -> bool:
        return bool(
            self.descriptor
            and len(self._completed)
            == self.descriptor.tile_columns * self.descriptor.tile_rows
            and self._encoded_sum == self.descriptor.encoded_length
        )

    @property
    def missing_tiles(self) -> tuple[int, ...]:
        if self.descriptor is None:
            return ()
        count = self.descriptor.tile_columns * self.descriptor.tile_rows
        return tuple(index for index in range(count) if index not in self._completed)

    def drain_ready(self) -> tuple[CompleteEncodedTile, ...]:
        ready = tuple(self._ready)
        self._ready.clear()
        self._release_ready(sum(len(tile.data) for tile in ready))
        return ready

    def state(self, tile_index: int) -> TileByteState:
        parts = self._parts.get(tile_index, {})
        expected = next(iter(parts.values())).part_count if parts else None
        return TileByteState(
            self._states.get(tile_index, "absent"),
            len(parts),
            expected,
            sum(len(part.data) for part in parts.values()),
        )

    def expire(self, now: float | None = None) -> tuple[int, ...]:
        now = self._now() if now is None else now
        expired = []
        if (
            self.session_timeout is not None
            and self._last_activity is not None
            and now - self._last_activity >= self.session_timeout
        ):
            self._quarantined = True
            for index in tuple(self._parts):
                self._drop_parts(index)
                self._expired.add(index)
                self._states[index] = "expired"
                expired.append(index)
            self._pending.clear()
            self._pending_bytes = 0
            self._release_memory(self._memory_used)
        if self.tile_timeout is not None:
            for index, seen in tuple(self._last_seen.items()):
                if index not in self._completed and now - seen >= self.tile_timeout:
                    self._drop_parts(index)
                    self._last_seen.pop(index, None)
                    self._expired.add(index)
                    self._states[index] = "expired"
                    expired.append(index)
        return tuple(sorted(set(expired)))

    def add(self, packet: Packet) -> CompleteEncodedTile | None:
        if self._rejected:
            raise AvifTiledError("AVIF tiled session is rejected")
        if self._quarantined:
            raise AvifTiledError("AVIF tiled session is in quarantine")
        self._validate_packet_identity(packet)
        packet_bytes = packet.to_bytes()
        signature = hashlib.sha256(packet_bytes).digest()
        previous = self._packet_signatures.get(packet.fragment_number)
        if previous is not None:
            if previous != signature:
                self._reject("conflicting MM1 fragment duplicate")
            return None
        try:
            self._reserve(32)
        except AvifTiledError as error:
            self._reject(str(error))
        self._packet_signatures[packet.fragment_number] = signature
        self._last_activity = self._now()
        raw = packet.payload
        if packet.fragment_number == 0:
            try:
                descriptor, raw = TransmissionDescriptor.from_payload(raw)
            except DescriptorError as error:
                self._reject(str(error))
            if descriptor.version != AVIF_TILED_DESCRIPTOR_VERSION:
                self._reject("packet does not contain an AVIF tiled v3 descriptor")
            if descriptor.metadata != packet.metadata:
                self._reject("descriptor metadata differs from MM1 header")
            if self.descriptor is not None and descriptor != self.descriptor:
                self._reject("conflicting AVIF tiled descriptors")
            self.descriptor = descriptor
            try:
                self._reserve(DESCRIPTOR_MEMORY_OVERHEAD)
            except AvifTiledError as error:
                self._reject(str(error))
            pending = tuple(self._pending)
            self._pending.clear()
            self._pending_bytes = 0
            try:
                for part in pending:
                    self._accept_part(part)
            except AvifTiledError as error:
                if self._rejected:
                    raise
                self._reject(str(error))
        elif self.descriptor is None:
            try:
                self._parse_pending(raw)
            except AvifTiledError as error:
                if self._rejected:
                    raise
                self._reject(str(error))
            return None
        try:
            self._parse_records(raw)
        except AvifTiledError as error:
            if self._rejected:
                raise
            self._reject(str(error))
        if not self._ready:
            return None
        tile = self._ready.pop(0)
        self._release_ready(len(tile.data))
        return tile

    def _validate_packet_identity(self, packet: Packet) -> None:
        if packet.metadata.codec != CODEC_AVIF or packet.metadata.levels != 0:
            raise AvifTiledError("AVIF tiled packets require codec=AVIF and levels=0")
        if packet.total_fragments > MAX_MM1_FRAGMENTS:
            raise AvifTiledError("too many MM1 fragments")
        expected = (
            (FLAG_INLINE_DESCRIPTOR if packet.fragment_number == 0 else 0)
            | (FLAG_FIRST_FRAGMENT if packet.fragment_number == 0 else 0)
            | (
                FLAG_LAST_FRAGMENT
                if packet.fragment_number == packet.total_fragments - 1
                else 0
            )
        )
        if packet.flags != expected:
            raise AvifTiledError("invalid AVIF tiled v3 packet flags")
        identity = (packet.image_id, packet.total_fragments, packet.metadata)
        current = (self._image_id, self._total_fragments, self._metadata)
        if self._image_id is None:
            self._image_id, self._total_fragments, self._metadata = identity
        elif identity != current:
            raise AvifTiledError("packet belongs to another AVIF tiled session")

    def _parse_pending(self, raw: bytes) -> None:
        offset = 0
        while offset < len(raw):
            part, offset = TileBytePart.from_payload(raw, offset)
            if self._pending_bytes + len(part.data) + PART_MEMORY_OVERHEAD > PRE_DESCRIPTOR_BYTES:
                self._reject("pre-descriptor byte quarantine limit exceeded")
            if len(self._pending) >= PRE_DESCRIPTOR_RECORDS:
                self._reject("pre-descriptor record quarantine limit exceeded")
            self._pending.append(part)
            self._pending_bytes += len(part.data) + PART_MEMORY_OVERHEAD

    def _parse_records(self, raw: bytes) -> None:
        offset = 0
        while offset < len(raw):
            part, offset = TileBytePart.from_payload(raw, offset)
            self._accept_part(part)

    def _accept_part(self, part: TileBytePart) -> None:
        if self.descriptor is None:
            self._parse_pending(part.to_bytes())
            return
        tile_count = self.descriptor.tile_columns * self.descriptor.tile_rows
        if part.tile_index >= tile_count:
            raise AvifTiledError("tile index is outside descriptor grid")
        if part.tile_index in self._invalid or part.tile_index in self._expired:
            return
        existing_parts = self._parts.setdefault(part.tile_index, {})
        if part.tile_index in self._completed:
            signature = self._signature(part)
            if self._completed_signatures[part.tile_index].get(part.part_number) != signature:
                self._encoded_sum -= self._completed_lengths.pop(part.tile_index, 0)
                self._completed.pop(part.tile_index, None)
                self._invalid.add(part.tile_index)
                self._states[part.tile_index] = "invalid"
            return
        existing = existing_parts.get(part.part_number)
        if existing is not None:
            if existing != part:
                self._invalidate_tile(part.tile_index)
            return
        if existing_parts:
            first = next(iter(existing_parts.values()))
            if (
                first.part_count != part.part_count
                or first.tile_encoded_length != part.tile_encoded_length
            ):
                self._invalidate_tile(part.tile_index)
                return
            if any(
                part.offset < other.offset + len(other.data)
                and other.offset < part.offset + len(part.data)
                for other in existing_parts.values()
            ):
                self._invalidate_tile(part.tile_index)
                return
        tile_memory = TILE_MEMORY_OVERHEAD if not existing_parts else 0
        amount = len(part.data) + PART_MEMORY_OVERHEAD + tile_memory
        self._reserve(amount)
        existing_parts[part.part_number] = part
        self._last_seen[part.tile_index] = self._now()
        self._states[part.tile_index] = "receiving"
        self._complete_if_ready(part.tile_index)

    def _complete_if_ready(self, tile_index: int) -> None:
        if self.descriptor is None:
            return
        parts = self._parts[tile_index]
        first = next(iter(parts.values()))
        if len(parts) != first.part_count or set(parts) != set(range(first.part_count)):
            return
        ordered = [parts[number] for number in range(first.part_count)]
        cursor = 0
        for part in ordered:
            if part.offset != cursor:
                return
            cursor += len(part.data)
        if cursor != first.tile_encoded_length:
            return
        if self._encoded_sum + cursor > self.descriptor.encoded_length:
            self._reject("tile bytes exceed descriptor encoded_length")
        row, column = divmod(tile_index, self.descriptor.tile_columns)
        x = column * self.descriptor.tile_width
        y = row * self.descriptor.tile_height
        width = min(self.descriptor.tile_width, self._metadata.width - x)
        height = min(self.descriptor.tile_height, self._metadata.height - y)
        encoded = b"".join(part.data for part in ordered)
        tile = CompleteEncodedTile(tile_index, x, y, width, height, encoded)
        self._completed[tile_index] = None
        self._completed_signatures[tile_index] = {
            part.part_number: self._signature(part) for part in ordered
        }
        self._completed_lengths[tile_index] = cursor
        self._encoded_sum += cursor
        self._states[tile_index] = "complete"
        self._last_seen.pop(tile_index, None)
        self._reserve(len(encoded))
        self._ready.append(tile)
        self._ready_memory += len(encoded)
        self._drop_parts(tile_index)
        if (
            len(self._completed)
            == self.descriptor.tile_columns * self.descriptor.tile_rows
            and self._encoded_sum != self.descriptor.encoded_length
        ):
            self._reject("descriptor encoded_length does not match tile sum")

    def _invalidate_tile(self, tile_index: int) -> None:
        self._drop_parts(tile_index)
        self._invalid.add(tile_index)
        self._states[tile_index] = "invalid"

    def _drop_parts(self, tile_index: int) -> None:
        parts = self._parts.pop(tile_index, {})
        if parts:
            amount = sum(len(part.data) + PART_MEMORY_OVERHEAD for part in parts.values())
            amount += TILE_MEMORY_OVERHEAD
            self._memory_used = max(0, self._memory_used - amount)
            if self.budget is not None:
                self.budget.release(amount)
        self._last_seen.pop(tile_index, None)

    def _release_ready(self, amount: int) -> None:
        amount = min(amount, self._ready_memory)
        self._ready_memory -= amount
        self._release_memory(amount)

    def _release_memory(self, amount: int) -> None:
        self._memory_used = max(0, self._memory_used - max(0, amount))
        if self.budget is not None:
            self.budget.release(amount)

    def _reserve(self, amount: int) -> None:
        if amount < 0 or self._memory_used + amount > SESSION_MEMORY_LIMIT:
            raise AvifTiledError("AVIF tiled session memory limit exceeded")
        if self.budget is None:
            raise AvifTiledError("missing AVIF tiled memory budget")
        self.budget.acquire(amount)
        self._memory_used += amount

    @staticmethod
    def _signature(part: TileBytePart) -> tuple:
        return (
            part.part_count,
            part.tile_encoded_length,
            part.offset,
            len(part.data),
            hashlib.sha256(part.data).digest(),
        )

    def _reject(self, message: str) -> None:
        self._rejected = True
        for index in tuple(self._parts):
            self._drop_parts(index)
        self._pending.clear()
        self._pending_bytes = 0
        self._ready.clear()
        self._ready_memory = 0
        self._release_memory(self._memory_used)
        raise AvifTiledError(message)

    def _now(self) -> float:
        return self.clock()  # type: ignore[operator]


__all__ = [
    "AVIF_TILED_PARAMETER_SIZE",
    "GLOBAL_MEMORY_LIMIT",
    "MAX_MM1_FRAGMENTS",
    "MAX_PARTS_PER_TILE",
    "PART_HEADER_SIZE",
    "SESSION_MEMORY_LIMIT",
    "AvifTiledError",
    "CompleteEncodedTile",
    "EncodedTileBytes",
    "ReassemblyBudget",
    "TileBytePacketizer",
    "TileBytePart",
    "TileByteReassembler",
    "TileByteState",
    "packetize_tile_bytes",
]
