"""AVIF Tiled v3 application pipeline and spatial tiler."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING

from meshmedia_lab.application.render import ProgressiveTileRenderer
from meshmedia_lab.codec.avif import AvifDecoder, AvifEncoder, EncodedAvifImage
from meshmedia_lab.media import (
    CODEC_AVIF,
    MAX_IMAGE_HEIGHT,
    MAX_IMAGE_WIDTH,
    ImageMetadata,
)
from meshmedia_lab.protocol.avif_tiled import (
    CompleteEncodedTile,
    EncodedTileBytes,
    TileBytePacketizer,
    TileByteReassembler,
)
from meshmedia_lab.protocol.descriptor import (
    AVIF_TILED_DESCRIPTOR_VERSION,
    COMPRESSION_NONE,
    TransmissionDescriptor,
)
from meshmedia_lab.protocol.packet import Packet
from meshmedia_lab.simulation.channel import ChannelSimulator

if TYPE_CHECKING:
    from PIL.Image import Image as PillowImage

_SUBSAMPLING_IDS = {"4:0:0": 0, "4:2:0": 1, "4:2:2": 2, "4:4:4": 3}


class AvifTiledApplicationError(ValueError):
    """Raised when a v3 image cannot be prepared or rendered."""


@dataclass(frozen=True, slots=True)
class TileGeometry:
    tile_index: int
    x: int
    y: int
    width: int
    height: int


@dataclass(frozen=True, slots=True)
class EncodedAvifTileImage:
    metadata: ImageMetadata
    descriptor: TransmissionDescriptor
    tiles: tuple[EncodedTileBytes, ...]

    @property
    def encoded_size(self) -> int:
        return sum(len(tile.data) for tile in self.tiles)


def tile_geometries(
    width: int, height: int, tile_width: int, tile_height: int
) -> tuple[TileGeometry, ...]:
    if (
        not 1 <= width <= MAX_IMAGE_WIDTH
        or not 1 <= height <= MAX_IMAGE_HEIGHT
    ):
        raise AvifTiledApplicationError(
            "image dimensions must be between "
            f"1 and {MAX_IMAGE_WIDTH}"
        )
    if not 1 <= tile_width <= 128 or not 1 <= tile_height <= 128:
        raise AvifTiledApplicationError("tile dimensions must be between 1 and 128")
    columns = (width + tile_width - 1) // tile_width
    rows = (height + tile_height - 1) // tile_height
    if columns * rows > 16_384:
        raise AvifTiledApplicationError("too many spatial tiles")
    return tuple(
        TileGeometry(
            row * columns + column,
            column * tile_width,
            row * tile_height,
            min(tile_width, width - column * tile_width),
            min(tile_height, height - row * tile_height),
        )
        for row in range(rows)
        for column in range(columns)
    )


class AvifTiledEncoder:
    """Encode each spatial tile as a complete independent AVIF stream."""

    def __init__(
        self,
        *,
        tile_width: int = 16,
        tile_height: int = 16,
        quality: int = 75,
        speed: int = 6,
        subsampling: str = "4:2:0",
    ) -> None:
        if subsampling not in _SUBSAMPLING_IDS:
            raise AvifTiledApplicationError("unsupported AVIF subsampling")
        self.tile_width = tile_width
        self.tile_height = tile_height
        self.encoder = AvifEncoder(
            quality=quality, speed=speed, subsampling=subsampling
        )
        self.parameter_bytes = bytes(
            (1, quality, speed, _SUBSAMPLING_IDS[subsampling])
        )

    def encode(self, image: PillowImage) -> EncodedAvifTileImage:
        if not hasattr(image, "convert") or not hasattr(image, "crop"):
            raise AvifTiledApplicationError("image must be a Pillow Image")
        source = image.convert("RGB")
        width, height = source.size
        geometries = tile_geometries(
            width, height, self.tile_width, self.tile_height
        )
        encoded_tiles = []
        for geometry in geometries:
            tile_image = source.crop(
                (
                    geometry.x,
                    geometry.y,
                    geometry.x + geometry.width,
                    geometry.y + geometry.height,
                )
            )
            encoded = self.encoder.encode(tile_image)
            if (encoded.width, encoded.height) != (
                geometry.width,
                geometry.height,
            ):
                raise AvifTiledApplicationError("AVIF tile dimensions changed")
            encoded_tiles.append(EncodedTileBytes(geometry.tile_index, encoded.data))
        metadata = ImageMetadata(width, height, 0, codec=CODEC_AVIF)
        descriptor = TransmissionDescriptor(
            metadata=metadata,
            encoded_length=sum(len(tile.data) for tile in encoded_tiles),
            version=AVIF_TILED_DESCRIPTOR_VERSION,
            compression_id=COMPRESSION_NONE,
            codec_parameters=self.parameter_bytes,
            tile_width=self.tile_width,
            tile_height=self.tile_height,
            tile_columns=(width + self.tile_width - 1) // self.tile_width,
            tile_rows=(height + self.tile_height - 1) // self.tile_height,
        )
        return EncodedAvifTileImage(metadata, descriptor, tuple(encoded_tiles))


@dataclass(frozen=True, slots=True)
class AvifTiledTransmissionResult:
    image: tuple[tuple[object | None, ...], ...]
    encoded_size: int
    transmitted_tile_bytes: int
    packets_sent: int
    packets_received: int
    rendered_tiles: int


class AvifTiledPipeline:
    """Encode, transmit, decode and render v3 tiles progressively."""

    def __init__(
        self,
        encoder: AvifTiledEncoder | None = None,
        *,
        max_payload_size: int = 144,
    ) -> None:
        self.encoder = encoder or AvifTiledEncoder()
        self.packetizer = TileBytePacketizer(max_payload_size)
        self.decoder = AvifDecoder()

    def transmit(
        self,
        image: PillowImage,
        *,
        image_id: int = 1,
        channel: ChannelSimulator | None = None,
        on_tile: Callable[
            [CompleteEncodedTile, tuple[tuple[object | None, ...], ...]], None
        ] | None = None,
    ) -> AvifTiledTransmissionResult:
        encoded = self.encoder.encode(image)
        packets = self.packetizer.packetize(
            encoded.tiles,
            image_id=image_id,
            metadata=encoded.metadata,
            descriptor=encoded.descriptor,
        )
        raw_packets = tuple(packet.to_bytes() for packet in packets)
        delivered = channel.transmit(raw_packets) if channel else raw_packets
        reassembler = TileByteReassembler()
        renderer = ProgressiveTileRenderer(
            encoded.metadata.width, encoded.metadata.height
        )
        received = 0
        rendered = 0
        for raw in delivered:
            try:
                tile = reassembler.add(Packet.from_bytes(raw))
            except ValueError:
                continue
            received += 1
            ready = (() if tile is None else (tile,)) + reassembler.drain_ready()
            for complete in ready:
                decoded = self.decoder.decode(
                    EncodedAvifImage(
                        complete.width, complete.height, complete.data
                    )
                ).convert("RGB")
                pixels = tuple(
                    tuple(decoded.getpixel((x, y)) for x in range(complete.width))
                    for y in range(complete.height)
                )
                canvas = renderer.render_region(
                    complete.x,
                    complete.y,
                    complete.width,
                    complete.height,
                    pixels,
                )
                rendered += 1
                if on_tile is not None:
                    on_tile(complete, canvas)
        return AvifTiledTransmissionResult(
            image=renderer.snapshot(),
            encoded_size=encoded.encoded_size,
            transmitted_tile_bytes=encoded.encoded_size,
            packets_sent=len(packets),
            packets_received=received,
            rendered_tiles=rendered,
        )


__all__ = [
    "AvifTiledApplicationError",
    "AvifTiledEncoder",
    "AvifTiledPipeline",
    "AvifTiledTransmissionResult",
    "EncodedAvifTileImage",
    "TileGeometry",
    "tile_geometries",
]
