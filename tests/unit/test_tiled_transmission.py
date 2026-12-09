import unittest

from meshmedia_lab.codec.rgb332 import Rgb332Encoder
from meshmedia_lab.codec.tiles import split_image_tiles
from meshmedia_lab.protocol.packet import Packet
from meshmedia_lab.protocol.tiled import (
    PART_HEADER_SIZE,
    TilePart,
    TileReassembler,
    packetize_tiles,
    transmission_stats,
)
from meshmedia_lab.protocol.descriptor import TransmissionDescriptor
from meshmedia_lab.application.pipeline import ImagePipeline


class TiledTransmissionTests(unittest.TestCase):
    def setUp(self):
        pixels = tuple(
            tuple(((x * 17) & 255, (y * 29) & 255, (x + y) & 255) for x in range(20))
            for y in range(18)
        )
        encoded = Rgb332Encoder(20, 18).encode(pixels)
        self.metadata = encoded.metadata
        self.tiles = split_image_tiles(
            encoded.data, width=20, height=18, codec=self.metadata.codec
        )
        self.packets = packetize_tiles(
            self.tiles, image_id=7, metadata=self.metadata, max_payload_size=64
        )

    def test_round_trip_and_exact_message_accounting(self):
        stats = transmission_stats(self.tiles, self.packets)
        self.assertEqual(stats.tile_count, 4)
        self.assertEqual(stats.message_count, len(self.packets))
        self.assertEqual(stats.wire_bytes, sum(len(p.to_bytes()) for p in self.packets))
        self.assertTrue(all(len(p.payload) <= 64 for p in self.packets))
        self.assertGreater(stats.overhead_bytes, 0)

    def test_one_mm1_packet_contains_multiple_tile_records(self):
        packets = packetize_tiles(
            self.tiles, image_id=7, metadata=self.metadata, max_payload_size=144
        )
        multi = []
        for packet in packets:
            payload = packet.payload
            if packet.fragment_number == 0:
                payload = TransmissionDescriptor.from_payload(payload)[1]
            records = []
            offset = 0
            while offset < len(payload):
                record, offset = TilePart.from_payload(payload, offset)
                records.append(record)
            if len(records) > 1:
                multi.append(records)
        self.assertTrue(multi)
        self.assertTrue(any(len({record.tile_index for record in records}) > 1
                            for records in multi))

    def test_payload_limit_is_serialized_not_estimated(self):
        packets = packetize_tiles(
            self.tiles, image_id=7, metadata=self.metadata, max_payload_size=144
        )
        self.assertLessEqual(max(len(packet.to_bytes()) for packet in packets), 165)
        with self.assertRaises(ValueError):
            packetize_tiles(
                self.tiles, image_id=7, metadata=self.metadata, max_payload_size=145
            )

    def test_loss_of_packet_with_multiple_records_preserves_other_tiles(self):
        packets = packetize_tiles(
            self.tiles, image_id=7, metadata=self.metadata, max_payload_size=144
        )
        dropped = next(
            packet for packet in packets
            if packet.fragment_number != 0
            and len(packet.payload) > PART_HEADER_SIZE + 1
        )
        receiver = TileReassembler()
        for packet in packets:
            if packet is not dropped:
                receiver.add(Packet.from_bytes(packet.to_bytes()))
        self.assertGreater(len(receiver.completed_tiles), 0)
        self.assertLess(len(receiver.completed_tiles), len(self.tiles))

    def test_loss_of_descriptor_packet_keeps_later_tiles_decodable(self):
        packets = packetize_tiles(
            self.tiles, image_id=7, metadata=self.metadata, max_payload_size=144
        )
        receiver = TileReassembler()
        for packet in packets[1:]:
            receiver.add(Packet.from_bytes(packet.to_bytes()))
        self.assertGreater(len(receiver.completed_tiles), 0)

    def test_out_of_order_and_progressive_completion(self):
        receiver = TileReassembler()
        returned = []
        for packet in reversed(self.packets):
            tile = receiver.add(Packet.from_bytes(packet.to_bytes()))
            if tile is not None:
                returned.append(tile.tile.tile_y * 2 + tile.tile.tile_x)
        returned.extend(
            tile.tile.tile_y * 2 + tile.tile.tile_x
            for tile in receiver.drain_ready()
        )
        self.assertEqual(set(receiver.completed_tiles), {0, 1, 2, 3})
        self.assertEqual(set(returned), {0, 1, 2, 3})

    def test_duplicate_is_idempotent(self):
        receiver = TileReassembler()
        packet = Packet.from_bytes(self.packets[0].to_bytes())
        receiver.add(packet)
        receiver.add(packet)
        self.assertEqual(receiver.state(0).received_parts, 1)

    def test_missing_part_does_not_block_other_tiles(self):
        receiver = TileReassembler()
        descriptor_size = len(TransmissionDescriptor.from_payload(
            self.packets[0].payload
        )[0].to_bytes())
        missing = next(
            TilePart.from_payload(
                p.payload[descriptor_size:] if p.fragment_number == 0 else p.payload
            )[0]
            for p in self.packets
            if p.fragment_number != 0
            and TilePart.from_payload(p.payload)[0].tile_index == 0
        )
        for packet in self.packets:
            raw = packet.payload[descriptor_size:] if packet.fragment_number == 0 else packet.payload
            part = TilePart.from_payload(raw)[0]
            if (part.tile_index == missing.tile_index
                    and part.part_number == missing.part_number
                    and packet.fragment_number != 0):
                continue
            receiver.add(Packet.from_bytes(packet.to_bytes()))
        self.assertNotIn(missing.tile_index, receiver.completed_tiles)
        self.assertGreaterEqual(len(receiver.completed_tiles), 1)

    def test_crc_invalid_packet_is_rejected_by_mm1_receiver(self):
        raw = bytearray(self.packets[0].to_bytes())
        raw[-1] ^= 1
        with self.assertRaises(ValueError):
            Packet.from_bytes(raw)

    def test_timeout_releases_only_incomplete_tile(self):
        now = [0.0]
        receiver = TileReassembler(tile_timeout=5.0, clock=lambda: now[0])
        # Complete the other tiles while leaving the first tile incomplete.
        descriptor_size = len(TransmissionDescriptor.from_payload(
            self.packets[0].payload
        )[0].to_bytes())
        last = max(
            TilePart.from_payload(
                p.payload[descriptor_size:] if p.fragment_number == 0 else p.payload
            )[0].tile_index
            for p in self.packets
        )
        for packet in self.packets:
            raw = packet.payload[descriptor_size:] if packet.fragment_number == 0 else packet.payload
            part = TilePart.from_payload(raw)[0]
            if part.tile_index == 0 and part.part_number > 0:
                continue
            receiver.add(Packet.from_bytes(packet.to_bytes()))
        now[0] = 6.0
        expired = receiver.expire()
        self.assertIn(0, expired)
        self.assertIn(last, receiver.completed_tiles)
        self.assertEqual(receiver.state(0).bytes_held, 0)

    def test_pipeline_uses_serialized_mm1_and_renders_progressively(self):
        pixels = tuple(
            tuple(((x * 17) & 255, (y * 29) & 255, (x + y) & 255) for x in range(20))
            for y in range(18)
        )
        snapshots = []
        result = ImagePipeline(
            codec="rgb332", width=20, height=18, fragmenter=None
        ).transmit_tiled(
            pixels, image_id=99,
            on_tile=lambda _tile, image: snapshots.append(image),
        )
        self.assertEqual(result.packets_sent, result.packets_received)
        self.assertEqual(result.rendered_tiles, 4)
        self.assertEqual(len(snapshots), 4)
        self.assertTrue(any(cell is None for row in snapshots[0] for cell in row))
        self.assertTrue(all(cell is not None for row in snapshots[-1] for cell in row))


if __name__ == "__main__":
    unittest.main()
