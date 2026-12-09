import random
import unittest

from meshmedia_lab.codec.rle import RleError, rle_decode, rle_encode
from meshmedia_lab.codec.tiles import split_image_tiles, expected_tile_size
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
        tiles = split_image_tiles(bytes(range(256)) * 16, width=62, height=64,
                                  codec=CODEC_RGB332)
        right = [t for t in tiles if t.tile_x == 3]
        self.assertTrue(all(t.width == 14 for t in right))
        self.assertEqual(len(tiles), 16)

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


if __name__ == "__main__":
    unittest.main()
