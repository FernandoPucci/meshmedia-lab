"""Strict, transport-independent Transmission Descriptors."""

import struct
from dataclasses import dataclass

from meshmedia_lab.media import (
    CODEC_AVIF,
    CODEC_GRAYSCALE_PACKED,
    CODEC_RGB332,
    MEDIA_TYPE_IMAGE,
    PROTOCOL_VERSION,
    ImageMetadata,
)

DESCRIPTOR_MARKER = b"TD"
DESCRIPTOR_VERSION = 1
_BODY = struct.Struct("!BBBBHHHIBB")
DESCRIPTOR_BODY_SIZE = _BODY.size
DESCRIPTOR_PREFIX_SIZE = 3 + DESCRIPTOR_BODY_SIZE
TILED_DESCRIPTOR_VERSION = 2
AVIF_TILED_DESCRIPTOR_VERSION = 3
COMPRESSION_NONE = 0
COMPRESSION_RLE = 1
_TILED_BODY = struct.Struct("!BBBBHHHIBBBBBB")
TILED_DESCRIPTOR_BODY_SIZE = _TILED_BODY.size
TILED_DESCRIPTOR_PREFIX_SIZE = 3 + TILED_DESCRIPTOR_BODY_SIZE
_AVIF_TILED_BODY = struct.Struct("!BBBBHHHIBHHHHB")
AVIF_TILED_DESCRIPTOR_BODY_SIZE = _AVIF_TILED_BODY.size
AVIF_TILED_DESCRIPTOR_PREFIX_SIZE = 3 + AVIF_TILED_DESCRIPTOR_BODY_SIZE
MAX_AVIF_TILED_TILES = 16_384
MAX_AVIF_TILED_TILE_BYTES = 262_144
MAX_AVIF_TILED_IMAGE_BYTES = 2_097_152
AVIF_TILED_PARAMETER_VERSION = 1
AVIF_TILED_PARAMETER_SIZE = 4


class DescriptorError(ValueError):
    """Raised for unsupported or inconsistent descriptor data."""


def expected_encoded_length(metadata: ImageMetadata) -> int:
    """Validate the current descriptor codec contract before allocating data."""

    if not isinstance(metadata, ImageMetadata):
        raise DescriptorError("metadata must be ImageMetadata")
    for field in ("version", "media_type", "codec", "width", "height", "levels"):
        if type(getattr(metadata, field)) is not int:
            raise DescriptorError(f"{field} must be an integer")
    if metadata.version != PROTOCOL_VERSION:
        raise DescriptorError("unsupported MM1 protocol version")
    if metadata.media_type != MEDIA_TYPE_IMAGE:
        raise DescriptorError("unsupported descriptor media type")
    if metadata.codec == CODEC_GRAYSCALE_PACKED:
        if not 1 <= metadata.width <= 256 or not 1 <= metadata.height <= 256:
            raise DescriptorError("grayscale dimensions must be between 1 and 256")
        if metadata.levels not in (2, 4, 8, 16, 256):
            raise DescriptorError("unsupported grayscale levels")
        bits = metadata.width * metadata.height * (metadata.levels.bit_length() - 1)
        return (bits + 7) // 8
    if metadata.codec == CODEC_RGB332:
        if not 1 <= metadata.width <= 256 or not 1 <= metadata.height <= 256:
            raise DescriptorError("RGB332 dimensions must be between 1 and 256")
        if metadata.levels != 0:
            raise DescriptorError("RGB332 descriptor requires levels=0")
        return metadata.width * metadata.height
    raise DescriptorError("unsupported descriptor codec")


@dataclass(frozen=True, slots=True)
class TransmissionDescriptor:
    """Complete image contract for legacy v1 or tiled compression v2."""

    metadata: ImageMetadata
    encoded_length: int
    version: int = DESCRIPTOR_VERSION
    flags: int = 0
    compression_id: int = 0
    codec_parameters: bytes = b""
    tile_width: int = 0
    tile_height: int = 0
    tile_columns: int = 0
    tile_rows: int = 0

    def __post_init__(self) -> None:
        for field in ("version", "flags", "compression_id", "encoded_length"):
            if type(getattr(self, field)) is not int:
                raise DescriptorError(f"{field} must be an integer")
        if self.version not in (
            DESCRIPTOR_VERSION, TILED_DESCRIPTOR_VERSION,
            AVIF_TILED_DESCRIPTOR_VERSION,
        ):
            raise DescriptorError("unsupported descriptor version")
        if self.flags != 0:
            raise DescriptorError("unsupported descriptor flags")
        tiled = self.version == TILED_DESCRIPTOR_VERSION
        avif_tiled = self.version == AVIF_TILED_DESCRIPTOR_VERSION
        if self.compression_id not in (
            (COMPRESSION_NONE, COMPRESSION_RLE)
            if tiled else (COMPRESSION_NONE,)
        ):
            raise DescriptorError("unsupported descriptor compression")
        if not isinstance(self.codec_parameters, bytes):
            raise DescriptorError("descriptor requires empty codec parameters")
        if not avif_tiled and self.codec_parameters:
            raise DescriptorError("descriptor requires empty codec parameters")
        if avif_tiled:
            self._validate_avif_tiled()
        elif not tiled:
            if any(
                value != 0
                for value in (
                    self.tile_width,
                    self.tile_height,
                    self.tile_columns,
                    self.tile_rows,
                )
            ):
                raise DescriptorError("tile fields require descriptor v2")
            if self.encoded_length != expected_encoded_length(self.metadata):
                raise DescriptorError("encoded length does not match codec metadata")
        else:
            if self.compression_id != COMPRESSION_RLE:
                raise DescriptorError("descriptor v2 requires RLE compression")
            if not 1 <= self.tile_width <= 16 or not 1 <= self.tile_height <= 16:
                raise DescriptorError("tile dimensions must be between 1 and 16")
            expected_columns = (self.metadata.width + self.tile_width - 1) // self.tile_width
            expected_rows = (self.metadata.height + self.tile_height - 1) // self.tile_height
            if (self.tile_columns, self.tile_rows) != (expected_columns, expected_rows):
                raise DescriptorError("tile grid does not match image dimensions")
            if not 0 < self.encoded_length <= 0xFFFFFFFF:
                raise DescriptorError("compressed length must be positive")

    def _validate_avif_tiled(self) -> None:
        if self.flags != 0:
            raise DescriptorError("AVIF tiled descriptor flags must be zero")
        if self.metadata.media_type != MEDIA_TYPE_IMAGE:
            raise DescriptorError("AVIF tiled descriptor requires IMAGE media")
        if self.metadata.codec != CODEC_AVIF or self.metadata.levels != 0:
            raise DescriptorError("AVIF tiled descriptor requires AVIF levels=0")
        if self.compression_id != COMPRESSION_NONE:
            raise DescriptorError("AVIF tiled descriptor requires NONE compression")
        if not 0 < self.encoded_length <= MAX_AVIF_TILED_IMAGE_BYTES:
            raise DescriptorError("encoded length exceeds AVIF tiled limit")
        if any(
            type(value) is not int
            for value in (
                self.tile_width,
                self.tile_height,
                self.tile_columns,
                self.tile_rows,
            )
        ):
            raise DescriptorError("AVIF tiled geometry fields must be integers")
        if not (
            1 <= self.tile_width <= 128
            and 1 <= self.tile_height <= 128
        ):
            raise DescriptorError("AVIF tiled dimensions must be between 1 and 128")
        columns = (self.metadata.width + self.tile_width - 1) // self.tile_width
        rows = (self.metadata.height + self.tile_height - 1) // self.tile_height
        if (self.tile_columns, self.tile_rows) != (columns, rows):
            raise DescriptorError("AVIF tiled grid does not match image dimensions")
        if not 1 <= columns * rows <= MAX_AVIF_TILED_TILES:
            raise DescriptorError("AVIF tiled grid exceeds tile limit")
        if len(self.codec_parameters) != AVIF_TILED_PARAMETER_SIZE:
            raise DescriptorError("AVIF tiled parameters must contain four bytes")
        parameter_version, quality, speed, subsampling = self.codec_parameters
        if parameter_version != AVIF_TILED_PARAMETER_VERSION:
            raise DescriptorError("unsupported AVIF parameter version")
        if quality > 100 or speed > 10 or subsampling > 3:
            raise DescriptorError("invalid AVIF codec parameters")

    def to_bytes(self) -> bytes:
        """Serialize the descriptor prefix (not a packet or CRC)."""

        if self.version == DESCRIPTOR_VERSION:
            body = _BODY.pack(
                self.version, self.flags, self.metadata.media_type, self.metadata.codec,
                self.metadata.width, self.metadata.height, self.metadata.levels,
                self.encoded_length, self.compression_id, len(self.codec_parameters),
            )
        elif self.version == TILED_DESCRIPTOR_VERSION:
            body = _TILED_BODY.pack(
                self.version, self.flags, self.metadata.media_type, self.metadata.codec,
                self.metadata.width, self.metadata.height, self.metadata.levels,
                self.encoded_length, self.compression_id, self.tile_width,
                self.tile_height, self.tile_columns, self.tile_rows,
                len(self.codec_parameters),
            )
        else:
            body = _AVIF_TILED_BODY.pack(
                self.version, self.flags, self.metadata.media_type,
                self.metadata.codec, self.metadata.width, self.metadata.height,
                self.metadata.levels, self.encoded_length, self.compression_id,
                self.tile_width, self.tile_height, self.tile_columns,
                self.tile_rows, len(self.codec_parameters),
            )
        return (
            DESCRIPTOR_MARKER + bytes((len(body),)) + body
            + self.codec_parameters
        )

    @classmethod
    def from_bytes(cls, raw: bytes) -> "TransmissionDescriptor":
        """Parse exactly one prefix; trailing image data is not accepted here."""

        descriptor, data = cls.from_payload(raw)
        if data:
            raise DescriptorError("unexpected bytes after descriptor")
        return descriptor

    @classmethod
    def from_payload(cls, payload: bytes) -> tuple["TransmissionDescriptor", bytes]:
        """Parse a fragment-zero payload, returning descriptor and image bytes."""

        if not isinstance(payload, (bytes, bytearray, memoryview)):
            raise DescriptorError("descriptor payload must be bytes-like")
        size = payload.nbytes if isinstance(payload, memoryview) else len(payload)
        if not 3 <= size <= 255:
            raise DescriptorError("invalid descriptor payload size")
        payload = bytes(payload)
        if payload[:2] != DESCRIPTOR_MARKER:
            raise DescriptorError("invalid descriptor marker")
        length = payload[2]
        if length not in (
            DESCRIPTOR_BODY_SIZE, TILED_DESCRIPTOR_BODY_SIZE,
            AVIF_TILED_DESCRIPTOR_BODY_SIZE,
        ):
            raise DescriptorError("unsupported descriptor body length")
        if len(payload) < 3 + length:
            raise DescriptorError("truncated descriptor body")
        codec_parameters = b""
        if length == DESCRIPTOR_BODY_SIZE:
            (
                version, flags, media_type, codec, width, height, levels,
                encoded_length, compression_id, parameters_length,
            ) = _BODY.unpack(payload[3:DESCRIPTOR_PREFIX_SIZE])
            tile_width = tile_height = tile_columns = tile_rows = 0
        elif length == TILED_DESCRIPTOR_BODY_SIZE:
            (
                version, flags, media_type, codec, width, height, levels,
                encoded_length, compression_id, tile_width, tile_height,
                tile_columns, tile_rows, parameters_length,
            ) = _TILED_BODY.unpack(payload[3:TILED_DESCRIPTOR_PREFIX_SIZE])
            codec_parameters = b""
        else:
            (
                version, flags, media_type, codec, width, height, levels,
                encoded_length, compression_id, tile_width, tile_height,
                tile_columns, tile_rows, parameters_length,
            ) = _AVIF_TILED_BODY.unpack(
                payload[3:AVIF_TILED_DESCRIPTOR_PREFIX_SIZE]
            )
            codec_parameters = b""
        parameters_end = 3 + length + parameters_length
        if parameters_end > len(payload):
            raise DescriptorError("truncated descriptor parameters")
        if version != AVIF_TILED_DESCRIPTOR_VERSION and parameters_length != 0:
            raise DescriptorError("descriptor v1/v2 requires empty codec parameters")
        if version == AVIF_TILED_DESCRIPTOR_VERSION:
            if parameters_length != AVIF_TILED_PARAMETER_SIZE:
                raise DescriptorError("invalid AVIF tiled parameter length")
            codec_parameters = payload[3 + length:parameters_end]
        try:
            metadata = ImageMetadata(
                width=width,
                height=height,
                levels=levels,
                media_type=media_type,
                codec=codec,
            )
        except ValueError as error:
            raise DescriptorError(f"invalid descriptor metadata: {error}") from error
        descriptor = cls(
            metadata=metadata,
            encoded_length=encoded_length,
            version=version,
            flags=flags,
            compression_id=compression_id,
            codec_parameters=codec_parameters,
            tile_width=tile_width,
            tile_height=tile_height,
            tile_columns=tile_columns,
            tile_rows=tile_rows,
        )
        prefix_size = parameters_end
        return descriptor, payload[prefix_size:]
