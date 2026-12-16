"""Transport-independent progressive tile rendering."""

from dataclasses import dataclass

from meshmedia_lab.protocol.tiled import DecodedTile


@dataclass
class ProgressiveTileRenderer:
    """Keep a canvas with visible gaps until validated tiles arrive."""

    width: int
    height: int

    def __post_init__(self) -> None:
        self._canvas = [[None] * self.width for _ in range(self.height)]

    def render(self, tile: DecodedTile) -> tuple[tuple[object | None, ...], ...]:
        return self.render_region(
            tile.tile.x, tile.tile.y, tile.tile.width, tile.tile.height, tile.pixels
        )

    def render_region(
        self,
        x: int,
        y: int,
        width: int,
        height: int,
        pixels,
    ) -> tuple[tuple[object | None, ...], ...]:
        if not 0 <= x < self.width or not 0 <= y < self.height:
            raise ValueError("tile origin is outside the canvas")
        if width <= 0 or height <= 0 or x + width > self.width or y + height > self.height:
            raise ValueError("tile dimensions exceed the canvas")
        if len(pixels) != height or any(len(row) != width for row in pixels):
            raise ValueError("tile pixels do not match tile dimensions")
        for row, values in enumerate(pixels):
            self._canvas[y + row][x:x + width] = values
        return self.snapshot()

    def snapshot(self) -> tuple[tuple[object | None, ...], ...]:
        return tuple(tuple(row) for row in self._canvas)
