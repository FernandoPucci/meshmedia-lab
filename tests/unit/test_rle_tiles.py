import random
import unittest

from meshmedia_lab.codec.rle import RleError, rle_decode, rle_encode
from meshmedia_lab.codec.tiles import split_image_tiles, expected_tile_size
from meshmedia_lab.codec.decoder import ImageDecoder
from meshmedia_lab.codec.encoder import EncodedImage, ImageEncoder
from meshmedia_lab.codec.rgb332 import EncodedRgb332Image, Rgb332Decoder, Rgb332Encoder
from meshmedia_lab.media import CODEC_GRAYSCALE_PACKED, CODEC_RGB332


class RleTests(unittest.TestCase):
    def test_reference_vectors(self):
        vectors = [
            (bytes.fromhex("aa aa aa aa"), bytes.fromhex("83 aa")),
            (bytes.fromhex("11 22 33"), bytes.fromhex("02 11 22 33")),
            (bytes.fromhex("aa aa 11 22 22 22"), bytes.fromhex("81 aa 01 11 22 81 22")),
            (bytes([0xAA]) * 128, bytes.fromhex("ff aa")),
            (bytes([0xAA]) * 129, bytes.fromhex("ff aa 00 aa")),
        ]
        for raw, encoded in vectors:
            self.assertEqual(rle_encode(raw), encoded)
            self.assertEqual(rle_decode(encoded, len(raw)), raw)

    def test_deterministic_roundtrip_boundaries(self):
        rng = random.Random(20261209)
        cases = [b"", b"\x00", b"\xff", bytes(range(256))]
        cases += [bytes([0x55]) * n for n in (2, 3, 127, 128, 129, 256, 257, 512)]
        cases += [rng.randbytes(n) for n in (1, 2, 127, 128, 129, 1024)]
        for raw in cases:
            self.assertEqual(rle_decode(rle_encode(raw), len(raw)), raw)
            self.assertEqual(rle_encode(raw), rle_encode(raw))

    def test_random_roundtrips_and_determinism(self):
        for seed in range(20):
            rng = random.Random(seed)
            raw = bytes(rng.randrange(256) for _ in range(4096 + seed))
            encoded = rle_encode(raw)
            self.assertEqual(encoded, rle_encode(raw))
            self.assertEqual(raw, rle_decode(encoded, len(raw)))

    def test_literal_boundaries_and_truncation_variants(self):
        for length in (1, 127, 128, 129, 257):
            raw = bytes((index * 37) & 0xFF for index in range(length))
            encoded = rle_encode(raw)
            self.assertEqual(rle_decode(encoded, length), raw)
        for malformed in (b"\x7f", b"\x7f" + bytes(127), b"\xff"):
            with self.assertRaises(RleError):
                rle_decode(malformed)

    def test_malformed_and_wrong_size(self):
        for raw in (b"\x02\x11\x22", b"\x80"):
            with self.assertRaises(RleError):
                rle_decode(raw)
        with self.assertRaises(RleError):
            rle_decode(b"\x81\xaa", expected_size=1)
        with self.assertRaises(RleError):
            rle_decode(b"\x00\xaa", expected_size=2)


class TileTests(unittest.TestCase):
    def test_rgb332_64_square(self):
        tiles = split_image_tiles(bytes(range(256)) * 16, width=64, height=64,
                                  codec=CODEC_RGB332)
        self.assertEqual(len(tiles), 16)
        self.assertTrue(all(len(t.data) == 256 for t in tiles))
        self.assertEqual((tiles[-1].x, tiles[-1].y), (48, 48))

    def test_non_multiple_dimensions(self):
        source = bytes(range(62)) * 64
        tiles = split_image_tiles(source, width=62, height=64,
                                  codec=CODEC_RGB332)
        right = [t for t in tiles if t.tile_x == 3]
        self.assertTrue(all(t.width == 14 for t in right))
        self.assertEqual(len(tiles), 16)

    def test_all_requested_rgb_geometries_round_trip_by_tile(self):
        for width, height in ((64, 64), (62, 64), (64, 62), (7, 9), (1, 1)):
            with self.subTest(width=width, height=height):
                source = bytes((x * 17 + y * 31) & 0xFF
                               for y in range(height) for x in range(width))
                tiles = split_image_tiles(
                    source, width=width, height=height, codec=CODEC_RGB332
                )
                rebuilt = bytearray(width * height)
                for tile in tiles:
                    values = list(tile.data)
                    for row in range(tile.height):
                        start = (tile.y + row) * width + tile.x
                        rebuilt[start:start + tile.width] = values[
                            row * tile.width:(row + 1) * tile.width
                        ]
                self.assertEqual(bytes(rebuilt), source)

    def test_rgb_tiles_match_full_codec_decode_pixel_by_pixel(self):
        width, height = 62, 64
        source = tuple(
            tuple(
                ((x * 13 + y * 3) & 0xFF, (x * 5 + y * 17) & 0xFF, (x + y) & 0xFF)
                for x in range(width)
            )
            for y in range(height)
        )
        encoded = Rgb332Encoder(width, height).encode(source)
        expected = Rgb332Decoder().decode(
            EncodedRgb332Image(width, height, encoded.data)
        )
        canvas = [[None] * width for _ in range(height)]
        for tile in split_image_tiles(
            encoded.data, width=width, height=height, codec=CODEC_RGB332
        ):
            pixels = Rgb332Decoder().decode(
                EncodedRgb332Image(tile.width, tile.height, tile.data)
            )
            for row, values in enumerate(pixels):
                canvas[tile.y + row][tile.x:tile.x + tile.width] = values
        self.assertEqual(tuple(tuple(row) for row in canvas), expected)

    def test_grayscale_packing_is_independent_per_tile(self):
        width, height, levels = 19, 17, 16
        bits = levels.bit_length() - 1
        values = [i % levels for i in range(width * height)]
        out, acc, used = bytearray(), 0, 0
        for value in values:
            acc = (acc << bits) | value
            used += bits
            if used >= 8:
                used -= 8
                out.append((acc >> used) & 255)
        if used:
            out.append((acc << (8 - used)) & 255)
        tiles = split_image_tiles(bytes(out), width=width, height=height,
                                  codec=CODEC_GRAYSCALE_PACKED, levels=levels)
        for tile in tiles:
            self.assertEqual(len(tile.data), expected_tile_size(
                tile.width, tile.height, CODEC_GRAYSCALE_PACKED, levels))
        self.assertEqual((tiles[-1].width, tiles[-1].height), (3, 1))

    def test_grayscale_all_levels_rebuilds_encoded_pixels(self):
        width, height = 37, 29
        for levels in (2, 4, 8, 16, 256):
            with self.subTest(levels=levels):
                bits = levels.bit_length() - 1
                values = [
                    (x * 7 + y * 11) % levels
                    for y in range(height) for x in range(width)
                ]
                packed = bytearray()
                accumulator = 0
                available = 0
                for value in values:
                    accumulator = (accumulator << bits) | value
                    available += bits
                    if available >= 8:
                        available -= 8
                        packed.append((accumulator >> available) & 0xFF)
                if available:
                    packed.append((accumulator << (8 - available)) & 0xFF)
                tiles = split_image_tiles(
                    bytes(packed), width=width, height=height,
                    codec=CODEC_GRAYSCALE_PACKED, levels=levels,
                )
                rebuilt = [[None] * width for _ in range(height)]
                for tile in tiles:
                    tile_values = _unpack_tile(tile.data, tile.width * tile.height, bits)
                    for row in range(tile.height):
                        start = row * tile.width
                        rebuilt[tile.y + row][tile.x:tile.x + tile.width] = (
                            tile_values[start:start + tile.width]
                        )
                self.assertEqual(
                    [value for row in rebuilt for value in row],
                    values,
                )

    def test_grayscale_tiles_match_full_codec_decode_pixel_by_pixel(self):
        width, height, levels = 37, 29, 16
        source = tuple(
            tuple((x * 19 + y * 7) & 0xFF for x in range(width))
            for y in range(height)
        )
        encoded = ImageEncoder(width, height, levels).encode(source)
        expected = ImageDecoder().decode(
            EncodedImage(width, height, levels, encoded.data)
        )
        canvas = [[None] * width for _ in range(height)]
        for tile in split_image_tiles(
            encoded.data, width=width, height=height,
            codec=CODEC_GRAYSCALE_PACKED, levels=levels,
        ):
            pixels = ImageDecoder().decode(
                EncodedImage(tile.width, tile.height, levels, tile.data)
            )
            for row, values in enumerate(pixels):
                canvas[tile.y + row][tile.x:tile.x + tile.width] = values
        self.assertEqual(tuple(tuple(row) for row in canvas), expected)


def _unpack_tile(data, count, bits):
    values = []
    accumulator = 0
    available = 0
    for byte in data:
        accumulator = (accumulator << 8) | byte
        available += 8
        while available >= bits and len(values) < count:
            available -= bits
            values.append((accumulator >> available) & ((1 << bits) - 1))
    return values


if __name__ == "__main__":
    unittest.main()
