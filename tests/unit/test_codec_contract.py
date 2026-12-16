import unittest

from meshmedia_lab.media import CODEC_RGB332, ImageMetadata
from meshmedia_lab.protocol.fragmenter import Fragmenter
from meshmedia_lab.protocol.packet import Packet
from meshmedia_lab.protocol.reassembler import Reassembler


class CodecContractTests(unittest.TestCase):
    def test_legacy_mm1_preserves_codec_metadata_and_opaque_bytes(self) -> None:
        cases = (
            (
                ImageMetadata(width=2, height=2, levels=16),
                b"\xde\xad\xbe\xef\x01",
            ),
            (
                ImageMetadata(
                    width=2,
                    height=2,
                    levels=0,
                    codec=CODEC_RGB332,
                ),
                b"\x00\xe0\x1c\x03\xff",
            ),
        )

        for metadata, data in cases:
            with self.subTest(codec=metadata.codec):
                packets = Fragmenter(max_payload_size=2).fragment(
                    data,
                    image_id=73,
                    metadata=metadata,
                )
                decoded_packets = tuple(
                    Packet.from_bytes(packet.to_bytes()) for packet in packets
                )
                receiver = Reassembler()

                for packet in reversed(decoded_packets):
                    receiver.add(packet)

                self.assertTrue(receiver.is_complete)
                self.assertEqual(receiver.metadata, metadata)
                self.assertEqual(receiver.assemble(), data)

    def test_legacy_reassembly_does_not_validate_codec_payload_shape(self) -> None:
        metadata = ImageMetadata(width=2, height=2, levels=16)
        data = b"\x00"

        packets = Fragmenter(max_payload_size=1).fragment(
            data,
            image_id=74,
            metadata=metadata,
        )
        receiver = Reassembler()
        for packet in packets:
            receiver.add(Packet.from_bytes(packet.to_bytes()))

        self.assertEqual(receiver.metadata, metadata)
        self.assertEqual(receiver.assemble(), data)


if __name__ == "__main__":
    unittest.main()
