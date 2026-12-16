import unittest

from meshmedia_lab.media import CODEC_AVIF, CODEC_RGB332, ImageMetadata
from meshmedia_lab.protocol.crc import crc16
from meshmedia_lab.protocol.fragmenter import Fragmenter
from meshmedia_lab.protocol.packet import (
    FLAG_FIRST_FRAGMENT,
    FLAG_LAST_FRAGMENT,
    Packet,
    PacketError,
)
from meshmedia_lab.protocol.reassembler import Reassembler


class ProtocolTests(unittest.TestCase):
    def test_crc_matches_ccitt_false_reference_vector(self) -> None:
        self.assertEqual(crc16(b"123456789"), 0x29B1)

    def test_packet_round_trip(self) -> None:
        metadata = ImageMetadata(width=32, height=32, levels=16)
        packet = Packet(
            metadata=metadata,
            image_id=7,
            fragment_number=0,
            total_fragments=1,
            payload=b"payload",
            flags=FLAG_FIRST_FRAGMENT | FLAG_LAST_FRAGMENT,
        )

        decoded = Packet.from_bytes(packet.to_bytes())

        self.assertEqual(decoded, packet)
        self.assertEqual(decoded.metadata, metadata)

    def test_rgb332_packet_round_trip_keeps_v1_header(self) -> None:
        metadata = ImageMetadata(
            width=32,
            height=32,
            levels=0,
            codec=CODEC_RGB332,
        )
        packet = Packet(
            metadata=metadata,
            image_id=38,
            fragment_number=0,
            total_fragments=1,
            payload=b"rgb332",
            flags=FLAG_FIRST_FRAGMENT | FLAG_LAST_FRAGMENT,
        )

        decoded = Packet.from_bytes(packet.to_bytes())

        self.assertEqual(decoded, packet)
        self.assertEqual(len(packet.to_bytes()), 27)

    def test_metadata_accepts_independent_dimensions_at_256_boundary(self) -> None:
        self.assertEqual(
            ImageMetadata(width=256, height=1, levels=16).width,
            256,
        )
        self.assertEqual(
            ImageMetadata(width=1, height=256, levels=16).height,
            256,
        )

    def test_metadata_rejects_dimensions_above_256(self) -> None:
        with self.assertRaisesRegex(ValueError, "width must be between 1 and 256"):
            ImageMetadata(width=257, height=1, levels=16)

        with self.assertRaisesRegex(ValueError, "height must be between 1 and 256"):
            ImageMetadata(width=1, height=257, levels=16)

    def test_metadata_rejects_zero_and_negative_dimensions(self) -> None:
        for width in (0, -1):
            with self.subTest(width=width):
                with self.assertRaisesRegex(
                    ValueError,
                    "width must be between 1 and 256",
                ):
                    ImageMetadata(width=width, height=1, levels=16)

        for height in (0, -1):
            with self.subTest(height=height):
                with self.assertRaisesRegex(
                    ValueError,
                    "height must be between 1 and 256",
                ):
                    ImageMetadata(width=1, height=height, levels=16)

    def test_rgb332_metadata_uses_zero_levels(self) -> None:
        metadata = ImageMetadata(
            width=32,
            height=32,
            levels=0,
            codec=CODEC_RGB332,
        )

        self.assertEqual(metadata.codec, CODEC_RGB332)
        self.assertEqual(metadata.levels, 0)

    def test_rgb332_metadata_rejects_grayscale_levels(self) -> None:
        with self.assertRaisesRegex(ValueError, "RGB332.*levels=0"):
            ImageMetadata(
                width=32,
                height=32,
                levels=16,
                codec=CODEC_RGB332,
            )

    def test_avif_metadata_uses_zero_levels(self) -> None:
        metadata = ImageMetadata(
            width=32,
            height=32,
            levels=0,
            codec=CODEC_AVIF,
        )

        self.assertEqual(metadata.codec, CODEC_AVIF)
        self.assertEqual(metadata.levels, 0)

    def test_avif_metadata_accepts_256_boundary(self) -> None:
        metadata = ImageMetadata(
            width=256,
            height=256,
            levels=0,
            codec=CODEC_AVIF,
        )

        self.assertEqual((metadata.width, metadata.height), (256, 256))

        with self.assertRaisesRegex(ValueError, "width must be between 1 and 256"):
            ImageMetadata(width=257, height=1, levels=0, codec=CODEC_AVIF)
        with self.assertRaisesRegex(ValueError, "height must be between 1 and 256"):
            ImageMetadata(width=1, height=257, levels=0, codec=CODEC_AVIF)

    def test_packet_rejects_corruption(self) -> None:
        raw = bytearray(
            Packet(
                metadata=ImageMetadata(width=32, height=32, levels=16),
                image_id=7,
                fragment_number=0,
                total_fragments=1,
                payload=b"payload",
                flags=FLAG_FIRST_FRAGMENT | FLAG_LAST_FRAGMENT,
            ).to_bytes()
        )
        raw[-1] ^= 0x01

        with self.assertRaises(PacketError):
            Packet.from_bytes(raw)

    def test_fragments_are_reassembled_out_of_order(self) -> None:
        packets = Fragmenter(max_payload_size=3).fragment(
            b"abcdefgh",
            image_id=42,
            metadata=ImageMetadata(width=2, height=2, levels=16),
        )
        reassembler = Reassembler()

        for packet in reversed(packets):
            reassembler.add(packet)

        self.assertTrue(reassembler.is_complete)
        self.assertEqual(reassembler.assemble(), b"abcdefgh")

    def test_reassembler_rejects_inconsistent_metadata(self) -> None:
        first = Fragmenter(max_payload_size=3).fragment(
            b"abcdef",
            image_id=42,
            metadata=ImageMetadata(width=2, height=2, levels=16),
        )[0]
        second = Fragmenter(max_payload_size=3).fragment(
            b"abcdef",
            image_id=42,
            metadata=ImageMetadata(width=4, height=4, levels=16),
        )[1]
        reassembler = Reassembler()
        reassembler.add(first)

        with self.assertRaises(ValueError):
            reassembler.add(second)
