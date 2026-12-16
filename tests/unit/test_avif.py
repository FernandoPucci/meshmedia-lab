import unittest
from io import BytesIO

from meshmedia_lab.codec.avif import (
    AvifDecoder,
    AvifDecodingError,
    AvifEncoder,
    AvifEncodingError,
    EncodedAvifImage,
    avif_support_available,
)
from meshmedia_lab.media import CODEC_AVIF

try:
    from PIL import Image
except ImportError:  # pragma: no cover - exercised without the local extra
    Image = None

AVIF_AVAILABLE = avif_support_available()


@unittest.skipUnless(AVIF_AVAILABLE, "AVIF support is not installed")
class AvifCodecTests(unittest.TestCase):
    def test_round_trip_preserves_dimensions_and_valid_avif_container(self) -> None:
        source = Image.new("RGB", (3, 2))
        source.putdata(
            (
                (0, 0, 0),
                (255, 0, 0),
                (0, 255, 0),
                (0, 0, 255),
                (255, 255, 255),
                (80, 120, 160),
            )
        )

        encoded = AvifEncoder(
            quality=60,
            speed=8,
            subsampling="4:2:0",
        ).encode(source)

        self.assertEqual((encoded.width, encoded.height), (3, 2))
        self.assertEqual(encoded.metadata.codec, CODEC_AVIF)
        self.assertEqual(encoded.metadata.levels, 0)
        self.assertEqual(encoded.data[4:8], b"ftyp")
        self.assertIn(b"avif", encoded.data[8:32])

        with Image.open(BytesIO(encoded.data)) as checked:
            self.assertEqual(checked.format, "AVIF")
            self.assertEqual(checked.size, (3, 2))

        decoded = AvifDecoder().decode(encoded)

        self.assertEqual(decoded.size, (3, 2))
        self.assertIn(decoded.mode, ("RGB", "RGBA"))

    def test_encoder_rejects_invalid_parameters(self) -> None:
        for kwargs in (
            {"quality": -1},
            {"quality": 101},
            {"speed": -1},
            {"speed": 11},
            {"subsampling": "4:1:1"},
        ):
            with self.subTest(kwargs=kwargs), self.assertRaises(AvifEncodingError):
                AvifEncoder(**kwargs)

    def test_decoder_rejects_invalid_avif_data(self) -> None:
        encoded = EncodedAvifImage(width=2, height=2, data=b"not-avif")

        with self.assertRaises(AvifDecodingError):
            AvifDecoder().decode(encoded)


class AvifCodecValidationTests(unittest.TestCase):
    def test_encoded_image_accepts_256_boundary(self) -> None:
        encoded = EncodedAvifImage(width=256, height=256, data=b"avif")

        self.assertEqual((encoded.width, encoded.height), (256, 256))

        with self.assertRaisesRegex(AvifEncodingError, "at most 256x256"):
            EncodedAvifImage(width=257, height=1, data=b"avif")
        with self.assertRaisesRegex(AvifEncodingError, "at most 256x256"):
            EncodedAvifImage(width=1, height=257, data=b"avif")

    def test_encoded_image_rejects_invalid_dimensions_and_empty_data(self) -> None:
        for kwargs in (
            {"width": 0, "height": 1, "data": b"data"},
            {"width": 1, "height": 0, "data": b"data"},
            {"width": 1, "height": 1, "data": b""},
        ):
            with self.subTest(kwargs=kwargs), self.assertRaises(AvifEncodingError):
                EncodedAvifImage(**kwargs)

    @unittest.skipUnless(Image is not None, "Pillow is not installed")
    def test_encoder_requires_a_pillow_image(self) -> None:
        with self.assertRaises(AvifEncodingError):
            AvifEncoder().encode(((0,),))


if __name__ == "__main__":
    unittest.main()
