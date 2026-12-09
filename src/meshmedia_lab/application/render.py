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
        for row, values in enumerate(tile.pixels):
            y = tile.tile.y + row
            self._canvas[y][tile.tile.x:tile.tile.x + tile.tile.width] = values
        return self.snapshot()

    def snapshot(self) -> tuple[tuple[object | None, ...], ...]:
        return tuple(tuple(row) for row in self._canvas)
