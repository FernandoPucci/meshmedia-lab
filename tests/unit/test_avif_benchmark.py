import tempfile
import unittest
from pathlib import Path

from benchmarks.avif_comparison import (
    mm1_cost,
    run_benchmark,
)

try:
    from PIL import Image
except ImportError:  # pragma: no cover - depends on the local extra
    Image = None


class AvifBenchmarkTests(unittest.TestCase):
    def test_mm1_cost_counts_final_partial_fragment(self) -> None:
        self.assertEqual(
            mm1_cost(encoded_bytes=65, payload_limit=64),
            {
                "encoded_bytes": 65,
                "fragment_count": 2,
                "header_bytes": 38,
                "crc_bytes": 4,
                "overhead_bytes": 42,
                "wire_bytes": 107,
            },
        )

    @unittest.skipUnless(Image is not None, "Pillow is not installed")
    def test_benchmark_writes_json_and_csv_with_transport_metrics(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            input_root = root / "test-images"
            fixture_directory = input_root / "32x32"
            fixture_directory.mkdir(parents=True)
            image = Image.new("RGB", (2, 2))
            image.putdata(
                (
                    (0, 0, 0),
                    (255, 0, 0),
                    (0, 255, 0),
                    (255, 255, 255),
                )
            )
            image.save(fixture_directory / "fixture.png")

            records = run_benchmark(
                input_root=input_root,
                output_directory=root / "results",
                resolutions=((32, 32),),
                codecs=("avif", "rgb332", "grayscale"),
                payload_limits=(64,),
                qualities=(30,),
            )

            self.assertEqual(len(records), 3)
            self.assertTrue((root / "results" / "results.json").exists())
            self.assertTrue((root / "results" / "results.csv").exists())
            self.assertTrue(
                all(record["source_file_bytes"] > 0 for record in records)
            )
            self.assertTrue(
                all(record["wire_bytes"] >= record["encoded_bytes"] for record in records)
            )
            self.assertEqual(
                {record["codec"] for record in records},
                {"avif", "rgb332", "grayscale"},
            )


if __name__ == "__main__":
    unittest.main()
