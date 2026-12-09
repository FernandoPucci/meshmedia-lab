"""Independent spatial tile extraction for row-major image codec streams."""
from dataclasses import dataclass
from math import ceil

from meshmedia_lab.media import CODEC_GRAYSCALE_PACKED, CODEC_RGB332


class TileError(ValueError):
    """Invalid image/tile geometry or encoded tile data."""


@dataclass(frozen=True, slots=True)
class ImageTile:
    """Self-contained encoded tile and its position in the source image."""
    tile_x: int
    tile_y: int
    x: int
    y: int
    width: int
    height: int
    data: bytes

    @property
    def index(self) -> int:
        return self.tile_y, self.tile_x


def tile_grid(width: int, height: int, tile_size: int = 16) -> tuple[int, int]:
    _validate_geometry(width, height, tile_size)
    return ceil(width / tile_size), ceil(height / tile_size)


def expected_tile_size(width: int, height: int, codec: int, levels: int = 0) -> int:
    if type(width) is not int or type(height) is not int or width < 1 or height < 1:
        raise TileError("tile dimensions must be positive integers")
    if codec == CODEC_RGB332:
        return width * height
    if codec == CODEC_GRAYSCALE_PACKED and levels in (2, 4, 8, 16, 256):
        return (width * height * (levels.bit_length() - 1) + 7) // 8
    raise TileError("unsupported codec/levels combination")


def split_image_tiles(data: bytes, *, width: int, height: int, codec: int,
                      levels: int = 0, tile_size: int = 16) -> tuple[ImageTile, ...]:
    """Extract tiles; grayscale bit packing is restarted independently per tile."""
    _validate_geometry(width, height, tile_size)
    source = bytes(data)
    if codec == CODEC_RGB332:
        if levels != 0 or len(source) != width * height:
            raise TileError("RGB332 requires levels=0 and exactly width*height bytes")
        bits = 8
    elif codec == CODEC_GRAYSCALE_PACKED and levels in (2, 4, 8, 16, 256):
        bits = levels.bit_length() - 1
        if len(source) != (width * height * bits + 7) // 8:
            raise TileError("grayscale byte length does not match image dimensions")
    else:
        raise TileError("unsupported image codec or levels")

    pixels = _unpack(source, width * height, bits)
    columns, rows = tile_grid(width, height, tile_size)
    result = []
    for ty in range(rows):
        y = ty * tile_size
        th = min(tile_size, height - y)
        for tx in range(columns):
            x = tx * tile_size
            tw = min(tile_size, width - x)
            values = []
            for row in range(y, y + th):
                start = row * width + x
                values.extend(pixels[start:start + tw])
            result.append(ImageTile(tx, ty, x, y, tw, th, _pack(values, bits)))
    return tuple(result)


def _unpack(data: bytes, count: int, bits: int) -> tuple[int, ...]:
    mask, acc, available, values = (1 << bits) - 1, 0, 0, []
    for byte in data:
        acc = (acc << 8) | byte
        available += 8
        while available >= bits and len(values) < count:
            available -= bits
            values.append((acc >> available) & mask)
    if len(values) != count:
        raise TileError("encoded image does not contain enough pixels")
    return tuple(values)


def _pack(values: list[int], bits: int) -> bytes:
    out, acc, available = bytearray(), 0, 0
    for value in values:
        acc = (acc << bits) | value
        available += bits
        if available >= 8:
            available -= 8
            out.append((acc >> available) & 0xFF)
    if available:
        out.append((acc << (8 - available)) & 0xFF)
    return bytes(out)


def _validate_geometry(width: int, height: int, tile_size: int) -> None:
    if any(type(v) is not int or v < 1 for v in (width, height, tile_size)):
        raise TileError("image dimensions and tile_size must be positive integers")


__all__ = ["ImageTile", "TileError", "expected_tile_size", "split_image_tiles", "tile_grid"]
