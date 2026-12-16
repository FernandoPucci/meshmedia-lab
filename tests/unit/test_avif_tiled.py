import inspect
import unittest
from dataclasses import replace

from meshmedia_lab.application.avif_tiled import tile_geometries
from meshmedia_lab.media import CODEC_AVIF, ImageMetadata
from meshmedia_lab.protocol.avif_tiled import (
    AvifTiledError,
    EncodedTileBytes,
    ReassemblyBudget,
    TileBytePacketizer,
    TileBytePart,
    TileByteReassembler,
)
from meshmedia_lab.protocol.descriptor import (
    AVIF_TILED_DESCRIPTOR_VERSION,
    TransmissionDescriptor,
)
from meshmedia_lab.protocol.packet import Packet

REFERENCE_DESCRIPTOR = bytes.fromhex(
    "54 44 18 03 00 01 03 00 04 00 03 00 00 00 00 01 "
    "4d 00 00 04 00 03 00 01 00 01 04 01 3c 06 01"
)


def replace_packet_image_id(packet, image_id):
    return replace(packet, image_id=image_id)


def descriptor(
    width=4, height=3, tile_width=4, tile_height=3, encoded_length=333,
    parameters=b"\x01\x3c\x06\x01",
):
    return TransmissionDescriptor(
        ImageMetadata(width, height, 0, codec=CODEC_AVIF),
        encoded_length,
        version=AVIF_TILED_DESCRIPTOR_VERSION,
        codec_parameters=parameters,
        tile_width=tile_width,
        tile_height=tile_height,
        tile_columns=(width + tile_width - 1) // tile_width,
        tile_rows=(height + tile_height - 1) // tile_height,
    )


class AvifTiledDescriptorTests(unittest.TestCase):
    def test_reference_descriptor_round_trip(self):
        parsed = TransmissionDescriptor.from_bytes(REFERENCE_DESCRIPTOR)
        self.assertEqual(parsed.to_bytes(), REFERENCE_DESCRIPTOR)
        self.assertEqual(parsed.version, 3)
        self.assertEqual(parsed.encoded_length, 333)
        self.assertEqual(parsed.codec_parameters, b"\x01\x3c\x06\x01")

    def test_parameters_and_subsampling_mapping_are_strict(self):
        for subsampling in range(4):
            current = descriptor(parameters=bytes((1, 60, 6, subsampling)))
            self.assertEqual(
                TransmissionDescriptor.from_bytes(current.to_bytes()), current
            )
        for parameters in (
            b"",
            b"\x00\x3c\x06\x01",
            b"\x01\x65\x06\x01",
            b"\x01\x3c\x0b\x01",
            b"\x01\x3c\x06\x04",
        ):
            with self.subTest(parameters=parameters), self.assertRaises(ValueError):
                descriptor(parameters=parameters)

    def test_grid_limit_allows_one_by_one_128_square(self):
        current = descriptor(
            width=128, height=128, tile_width=1, tile_height=1,
            encoded_length=16_384,
        )
        self.assertEqual(current.tile_columns * current.tile_rows, 16_384)
        self.assertEqual(
            TransmissionDescriptor.from_bytes(current.to_bytes()), current
        )

    def test_grid_accepts_256_square_with_default_tile_size(self):
        current = descriptor(
            width=256, height=256, tile_width=16, tile_height=16,
            encoded_length=65_536,
        )

        self.assertEqual(current.tile_columns * current.tile_rows, 256)
        self.assertEqual(
            TransmissionDescriptor.from_bytes(current.to_bytes()), current
        )


class AvifTiledFramingTests(unittest.TestCase):
    def setUp(self):
        self.data = bytes((index * 37) & 0xFF for index in range(333))
        self.metadata = ImageMetadata(4, 3, 0, codec=CODEC_AVIF)
        self.descriptor = descriptor()

    def _packets(self, payload):
        return TileBytePacketizer(payload).packetize(
            [EncodedTileBytes(0, self.data)],
            image_id=17,
            metadata=self.metadata,
            descriptor=self.descriptor,
        )

    def test_payload_vectors_have_expected_offsets_flags_and_crc(self):
        expected = {
            64: ((9, (0, 13, 57, 101, 145, 189, 233, 277, 321)),
                 (5, 0, 0, 0, 0, 0, 0, 0, 2)),
            143: ((3, (0, 92, 215)), (5, 0, 2)),
            144: ((3, (0, 93, 217)), (5, 0, 2)),
        }
        for payload, ((count, offsets), flags) in expected.items():
            packets = self._packets(payload)
            self.assertEqual(len(packets), count)
            self.assertEqual(tuple(packet.flags for packet in packets), flags)
            self.assertEqual(
                tuple(
                    TileBytePart.from_payload(
                        packet.payload[len(self.descriptor.to_bytes()):]
                        if packet.fragment_number == 0 else packet.payload
                    )[0].offset
                    for packet in packets
                ),
                offsets,
            )
            self.assertTrue(all(len(packet.payload) <= payload for packet in packets))
            self.assertTrue(all(Packet.from_bytes(packet.to_bytes()) == packet for packet in packets))

    def test_reassembly_is_codec_independent_and_out_of_order(self):
        packets = list(self._packets(64))
        receiver = TileByteReassembler()
        ready = []
        for packet in reversed(packets):
            tile = receiver.add(Packet.from_bytes(packet.to_bytes()))
            if tile is not None:
                ready.append(tile)
            ready.extend(receiver.drain_ready())
        self.assertTrue(receiver.is_complete)
        self.assertEqual(ready[0].data, self.data)
        self.assertEqual((ready[0].x, ready[0].y, ready[0].width, ready[0].height), (0, 0, 4, 3))
        source = inspect.getsource(TileByteReassembler)
        self.assertNotIn("Pillow", source)
        self.assertNotIn("AvifDecoder", source)

    def test_identical_duplicate_is_idempotent(self):
        receiver = TileByteReassembler()
        packet = self._packets(143)[0]
        receiver.add(packet)
        receiver.add(packet)
        self.assertFalse(receiver.rejected)

    def test_conflicting_part_invalidates_only_tile(self):
        current = descriptor(encoded_length=3)
        first_part = TileBytePart(0, 0, 1, 3, 0, b"abc")
        second_part = TileBytePart(0, 0, 1, 3, 0, b"abd")
        packets = (
            Packet(self.metadata, 17, 0, 2,
                   current.to_bytes() + first_part.to_bytes(), 5),
            Packet(self.metadata, 17, 1, 2, second_part.to_bytes(), 2),
        )
        receiver = TileByteReassembler()
        receiver.add(packets[0])
        receiver.add(packets[1])
        self.assertEqual(receiver.state(0).status, "invalid")
        self.assertFalse(receiver.rejected)
        self.assertFalse(receiver.is_complete)

    def test_records_before_descriptor_are_bounded_and_replayed(self):
        packets = self._packets(144)
        receiver = TileByteReassembler()
        for packet in packets[1:]:
            receiver.add(packet)
        self.assertEqual(receiver.completed_tiles, ())
        receiver.add(packets[0])
        self.assertTrue(receiver.is_complete)

    def test_invalid_lengths_and_memory_are_rejected_before_allocation(self):
        with self.assertRaises(AvifTiledError):
            TileBytePart(0, 0, 8193, 1, 0, b"x")
        with self.assertRaises(AvifTiledError):
            TileBytePart(0, 0, 1, 262_145, 0, b"x")
        with self.assertRaises(AvifTiledError):
            TileBytePacketizer(63)

    def test_encoded_length_is_exact_sum_not_wire_size(self):
        current = descriptor(encoded_length=3)
        metadata = current.metadata
        part = TileBytePart(0, 0, 1, 2, 0, b"ab")
        packet = Packet(
            metadata, 1, 0, 1, current.to_bytes() + part.to_bytes(), 7
        )
        receiver = TileByteReassembler()
        with self.assertRaises(AvifTiledError):
            receiver.add(packet)
        self.assertTrue(receiver.rejected)
        self.assertEqual(receiver.descriptor.encoded_length, 3)

    def test_crc_is_checked_by_the_mm1_packet_parser(self):
        raw = bytearray(self._packets(64)[0].to_bytes())
        raw[-1] ^= 1
        with self.assertRaises(ValueError):
            Packet.from_bytes(raw)

    def test_missing_part_keeps_session_incomplete(self):
        packets = self._packets(64)
        receiver = TileByteReassembler()
        for packet in packets[:-1]:
            receiver.add(packet)
        self.assertFalse(receiver.is_complete)
        self.assertEqual(receiver.missing_tiles, (0,))
        self.assertEqual(receiver.state(0).status, "receiving")

    def test_session_collision_does_not_mix_image_ids(self):
        first = self._packets(143)[0]
        other = replace_packet_image_id(first, 18)
        receiver = TileByteReassembler()
        receiver.add(first)
        with self.assertRaises(AvifTiledError):
            receiver.add(other)
        self.assertFalse(receiver.rejected)

    def test_session_expiration_quarantines_late_fragments(self):
        now = [0.0]
        receiver = TileByteReassembler(
            session_timeout=5,
            clock=lambda: now[0],
        )
        packets = self._packets(143)
        receiver.add(packets[0])
        now[0] = 6
        receiver.expire()
        self.assertTrue(receiver.quarantined)
        with self.assertRaises(AvifTiledError):
            receiver.add(packets[1])

    def test_shared_global_budget_is_enforced(self):
        receiver = TileByteReassembler(budget=ReassemblyBudget(limit=31))
        with self.assertRaises(AvifTiledError):
            receiver.add(self._packets(143)[0])

    def test_pre_descriptor_record_limit_is_enforced(self):
        metadata = self.metadata
        receiver = TileByteReassembler()
        total = 1_026
        rejected = False
        for number in range(1, total):
            packet = Packet(
                metadata,
                17,
                number,
                total,
                TileBytePart(number - 1, 0, 1, 1, 0, b"x").to_bytes(),
                0 if number < total - 1 else 2,
            )
            try:
                receiver.add(packet)
            except AvifTiledError as error:
                self.assertRegex(str(error), "pre-descriptor")
                rejected = True
                break
        self.assertTrue(rejected)


class AvifTiledGeometryTests(unittest.TestCase):
    def test_edge_tiles_have_real_dimensions(self):
        current = descriptor(
            width=5, height=3, tile_width=4, tile_height=2, encoded_length=4
        )
        tiles = [EncodedTileBytes(index, b"x") for index in range(4)]
        packets = TileBytePacketizer(144).packetize(
            tiles, image_id=1, metadata=current.metadata, descriptor=current
        )
        receiver = TileByteReassembler()
        ready = []
        for packet in packets:
            tile = receiver.add(packet)
            if tile:
                ready.append(tile)
            ready.extend(receiver.drain_ready())
        geometry = {
            tile.tile_index: (tile.x, tile.y, tile.width, tile.height)
            for tile in ready
        }
        self.assertEqual(geometry[0], (0, 0, 4, 2))
        self.assertEqual(geometry[1], (4, 0, 1, 2))
        self.assertEqual(geometry[2], (0, 2, 4, 1))
        self.assertEqual(geometry[3], (4, 2, 1, 1))


class AvifTiledApplicationGeometryTests(unittest.TestCase):
    def test_geometry_accepts_256_square(self):
        geometries = tile_geometries(256, 256, 16, 16)

        self.assertEqual(len(geometries), 256)
        self.assertEqual((geometries[-1].x, geometries[-1].y), (240, 240))


try:
    from PIL import Image
except ImportError:  # pragma: no cover
    Image = None

from meshmedia_lab.application.avif_tiled import AvifTiledEncoder, AvifTiledPipeline
from meshmedia_lab.codec.avif import avif_support_available


@unittest.skipUnless(Image is not None and avif_support_available(), "AVIF unavailable")
class AvifTiledCodecIntegrationTests(unittest.TestCase):
    def _image(self):
        image = Image.new("RGB", (7, 5))
        image.putdata(
            tuple(
                ((x * 31) & 255, (y * 47) & 255, ((x + y) * 19) & 255)
                for y in range(5)
                for x in range(7)
            )
        )
        return image

    def test_every_subsampling_produces_independent_tiles(self):
        for subsampling in ("4:0:0", "4:2:0", "4:2:2", "4:4:4"):
            with self.subTest(subsampling=subsampling):
                encoded = AvifTiledEncoder(
                    tile_width=3,
                    tile_height=2,
                    quality=60,
                    speed=6,
                    subsampling=subsampling,
                ).encode(self._image())
                self.assertEqual(len(encoded.tiles), 9)
                self.assertEqual(
                    encoded.descriptor.codec_parameters,
                    bytes((1, 60, 6, {
                        "4:0:0": 0, "4:2:0": 1, "4:2:2": 2, "4:4:4": 3
                    }[subsampling])),
                )
                from meshmedia_lab.codec.avif import AvifDecoder, EncodedAvifImage

                for tile in encoded.tiles:
                    # The descriptor and tile index determine the real edge size.
                    row, column = divmod(
                        tile.tile_index, encoded.descriptor.tile_columns
                    )
                    width = min(3, 7 - column * 3)
                    height = min(2, 5 - row * 2)
                    decoded = AvifDecoder().decode(
                        EncodedAvifImage(width, height, tile.data)
                    )
                    self.assertEqual(decoded.size, (width, height))

    def test_pipeline_renders_tiles_as_they_arrive(self):
        snapshots = []
        result = AvifTiledPipeline(
            AvifTiledEncoder(tile_width=2, tile_height=2, quality=60, speed=6),
            max_payload_size=64,
        ).transmit(
            self._image(),
            image_id=9,
            on_tile=lambda _tile, canvas: snapshots.append(canvas),
        )
        self.assertEqual(result.rendered_tiles, 12)
        self.assertEqual(result.packets_sent, result.packets_received)
        self.assertEqual(len(snapshots), 12)
        self.assertTrue(any(cell is None for cell in snapshots[0][0]))
        self.assertTrue(all(cell is not None for row in result.image for cell in row))


if __name__ == "__main__":
    unittest.main()
