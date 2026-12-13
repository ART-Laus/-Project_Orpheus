import math
import unittest

from orpheus_acoustic import (
    FRAME_RATE,
    analyze_file,
    estimate_tempo,
    features_from_metadata,
    parse_metadata,
)


def _metadata(frames: int, flux_at: set[int], centroid: float = 1800.0,
              flatness: float = 0.3, loudness: float = -12.0) -> str:
    lines: list[str] = []
    for index in range(frames):
        lines.append(f"frame:{index}    pts:{index * 1024}    pts_time:{index / FRAME_RATE:.6f}")
        lines.append(f"lavfi.r128.I={loudness}")
        lines.append(f"lavfi.aspectralstats.1.centroid={centroid}")
        lines.append(f"lavfi.aspectralstats.1.flatness={flatness}")
        value = 0.12 if index in flux_at else 0.01
        lines.append(f"lavfi.aspectralstats.1.flux={value}")
    return "\n".join(lines)


class AcousticTest(unittest.TestCase):
    def test_parse_metadata_keeps_last_loudness(self) -> None:
        text = "\n".join([
            "frame:0 pts_time:0.0",
            "lavfi.r128.I=-20",
            "lavfi.aspectralstats.1.centroid=1200",
            "lavfi.aspectralstats.1.flatness=0.2",
            "lavfi.aspectralstats.1.flux=0.02",
            "frame:1 pts_time:0.1",
            "lavfi.r128.I=-14",
            "lavfi.aspectralstats.1.centroid=1600",
            "lavfi.aspectralstats.1.flatness=0.3",
            "lavfi.aspectralstats.1.flux=0.03",
        ])
        data = parse_metadata(text)
        self.assertEqual(data["loudness"], -14.0)
        self.assertEqual(data["centroid"], [1200.0, 1600.0])
        self.assertEqual(data["flatness"], [0.2, 0.3])
        self.assertEqual(data["times"], [0.0, 0.1])
        self.assertEqual(len(data["flux"]), 2)

    def test_tempo_from_impulses(self) -> None:
        # One onset every 16 frames at 21.53 fps is roughly 80.7 BPM.
        flux = [0.01] * 300
        for index in range(0, 300, 16):
            flux[index] = 0.3
        tempo, confidence = estimate_tempo(flux, FRAME_RATE)
        self.assertIsNotNone(tempo)
        self.assertAlmostEqual(tempo or 0, 80.7, delta=3.0)
        self.assertGreater(confidence, 0.3)

    def test_tempo_needs_signal(self) -> None:
        tempo, confidence = estimate_tempo([0.0] * 200, FRAME_RATE)
        self.assertIsNone(tempo)
        self.assertEqual(confidence, 0.0)

    def test_features_are_bounded(self) -> None:
        quiet = features_from_metadata(_metadata(
            200, set(), centroid=500, flatness=0.9, loudness=-34,
        ))
        loud = features_from_metadata(_metadata(
            200, set(range(0, 200, 2)), centroid=4000, flatness=0.05, loudness=-4,
        ))
        for feature in (quiet, loud):
            self.assertGreaterEqual(feature.energy, 0.0)
            self.assertLessEqual(feature.energy, 1.0)
            self.assertGreaterEqual(feature.valence, 0.0)
            self.assertLessEqual(feature.valence, 1.0)
            self.assertFalse(math.isnan(feature.energy))
        self.assertGreater(loud.energy, quiet.energy)
        self.assertGreater(loud.valence, quiet.valence)
        self.assertEqual(quiet.tempo, None)

    def test_missing_file(self) -> None:
        with self.assertRaises(FileNotFoundError):
            analyze_file("/definitely/not/a/track.mp3")


if __name__ == "__main__":
    unittest.main()
