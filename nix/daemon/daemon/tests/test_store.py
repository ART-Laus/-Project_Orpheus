import os
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path

DAEMON = Path(__file__).resolve().parent.parent / "orpheus-daemon"


def load_daemon(config_path: Path) -> object:
    os.environ["ORPHEUS_CONFIG"] = str(config_path)
    loader = SourceFileLoader("orpheus_daemon_test", str(DAEMON))
    spec = spec_from_loader(loader.name, loader)
    module = module_from_spec(spec)
    sys.modules[loader.name] = module
    loader.exec_module(module)
    return module


class StorePathTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name)
        config = root / "navidrome.env"
        config.write_text(
            "ORPHEUS_NAVIDROME_URL=http://127.0.0.1:4533\n"
            "ORPHEUS_NAVIDROME_USER=test\n"
            "ORPHEUS_NAVIDROME_PASSWORD=test\n",
            encoding="utf-8",
        )
        cls.module = load_daemon(config)
        cls.root = root

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def setUp(self) -> None:
        self.db = Path(self.tmp.name) / f"state-{self._testMethodName}.sqlite"
        self.store = self.module.Store(self.db)

    def test_real_path_wins_over_stale_subsonic_path(self) -> None:
        track = self.module.Track(
            id="song", title="Song", artist="Artist", album="Album",
            path="Artist/Album/01 - Song.mp3",
        )
        self.store.radio_index_upsert([track])
        self.store.radio_path_upsert({"song": "Artist/Album/Song.mp3"})

        loaded = self.store.radio_song("song")
        self.assertIsNotNone(loaded)
        self.assertEqual(loaded.path, "Artist/Album/Song.mp3")

        # A metadata refresh must not overwrite the repaired path.
        self.store.radio_index_upsert([track])
        loaded = self.store.radio_song("song")
        self.assertEqual(loaded.path, "Artist/Album/Song.mp3")

    def test_failed_enrichment_can_be_retried(self) -> None:
        track = self.module.Track(id="song", title="Song")
        self.store.radio_index_upsert([track])
        self.store.radio_acoustic_upsert("song", None, None, 0.0, success=False)
        self.assertEqual(self.store.radio_acoustic_pending(4), [])

        self.store.radio_acoustic_reset_failed()
        self.assertEqual(self.store.radio_acoustic_pending(4), ["song"])

    def test_acoustic_values_survive_metadata_refresh(self) -> None:
        track = self.module.Track(id="song", title="Song")
        self.store.radio_index_upsert([track])
        self.store.radio_acoustic_upsert("song", 0.8, 0.4, 120.0)
        self.store.radio_index_upsert([track])
        loaded = self.store.radio_song("song")
        self.assertTrue(loaded.analyzed)
        self.assertAlmostEqual(loaded.energy, 0.8)
        self.assertAlmostEqual(loaded.valence, 0.4)


if __name__ == "__main__":
    unittest.main()
