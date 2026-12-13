"""Unit tests for the pure Mood Radio logic (no daemon, no network)."""

from __future__ import annotations

import random
import unittest

from orpheus_radio import (
    Profile,
    RadioConfig,
    RadioPlanner,
    Track,
    apply_feedback,
    classify_play,
    combine,
    decay_profile,
    normalize_genres,
    similarity,
)


def track(
    song_id: str,
    *,
    artist: str = "Artist",
    artist_id: str = "",
    album: str = "Album",
    album_id: str = "",
    year: int = 2000,
    genres: tuple[str, ...] = ("rock",),
    bpm: float = 0.0,
    energy: float | None = None,
    valence: float | None = None,
    acoustic_tempo: float = 0.0,
    play_count: int = 0,
) -> Track:
    return Track(
        id=song_id,
        title=f"Track {song_id}",
        artist=artist,
        album=album,
        artist_id=artist_id or artist.lower(),
        album_id=album_id or f"{album.lower()}-id",
        year=year,
        duration=180.0,
        genres=genres,
        bpm=bpm,
        energy=energy,
        valence=valence,
        acoustic_tempo=acoustic_tempo,
        play_count=play_count,
    )


class NormalisationTests(unittest.TestCase):
    def test_splits_concatenated_genres(self) -> None:
        self.assertEqual(
            normalize_genres(["Rock | Indie Rock | Pop Rock"]),
            ("rock", "indie rock", "pop rock"),
        )

    def test_accepts_api_dicts_and_deduplicates(self) -> None:
        self.assertEqual(
            normalize_genres([{"name": "Rap"}, {"name": "rap"}, {"name": "Hip-Hop"}]),
            ("rap", "hip-hop"),
        )

    def test_caps_genres_per_track(self) -> None:
        value = ["|".join(f"g{i}" for i in range(20))]
        self.assertEqual(len(normalize_genres(value)), 6)

    def test_from_song_reads_artist_id_and_bpm(self) -> None:
        value = Track.from_song({
            "id": "42",
            "title": " X ",
            "artist": "A • B",
            "album": "Al",
            "year": 1997,
            "duration": 201.4,
            "bpm": 128,
            "genres": [{"name": "Trip Hop"}],
            "artists": [{"id": "artist-1", "name": "A"}],
            "playCount": 7,
        })
        self.assertEqual(value.artist_id, "artist-1")
        self.assertEqual(value.genres, ("trip hop",))
        self.assertEqual(value.year, 1997)
        self.assertEqual(value.tempo, 120)
        self.assertEqual(value.play_count, 7)
        self.assertEqual(value.title, "X")

    def test_from_song_reads_acoustic_features(self) -> None:
        value = Track.from_song({
            "id": "a", "energy": 0.8, "valence": 0.35,
            "acousticTempo": 93.5, "analyzed": True,
        })
        self.assertEqual(value.energy, 0.8)
        self.assertEqual(value.valence, 0.35)
        self.assertTrue(value.analyzed)
        self.assertEqual(value.tempo, 90)
        self.assertEqual(value.energy_bucket, 4)
        self.assertEqual(value.valence_bucket, 2)


class SimilarityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.seed = Profile()
        self.seed.add(track("seed", artist="Aphex", genres=("ambient", "idm"), year=1995, bpm=110))
        self.seed.add(track("seed2", artist="Aphex", genres=("ambient",), year=1995))

    def test_related_track_scores_higher(self) -> None:
        related = track("r", artist="Aphex", genres=("ambient", "idm"), year=1995)
        distant = track("d", artist="Metal", genres=("black metal",), year=2015)
        self.assertGreater(similarity(related, self.seed), similarity(distant, self.seed))

    def test_empty_profile_has_no_similarity(self) -> None:
        self.assertIsNone(similarity(track("x"), Profile()))

    def test_combine_degrades_to_available_side(self) -> None:
        self.assertAlmostEqual(combine(0.8, None, 0.65, 0.35), 0.8)
        self.assertAlmostEqual(combine(None, 0.4, 0.65, 0.35), 0.4)
        self.assertAlmostEqual(combine(0.5, 0.5, 0.65, 0.35), 0.5)

    def test_profile_serialisation_round_trip(self) -> None:
        restored = Profile.from_dict(self.seed.to_dict())
        self.assertEqual(restored.genres, self.seed.genres)
        self.assertEqual(restored.eras, self.seed.eras)

    def test_acoustic_features_affect_similarity(self) -> None:
        seed = Profile()
        seed.add(track("s", genres=("rock",), energy=0.9, valence=0.8))
        close = track("c", genres=("rock",), energy=0.85, valence=0.75)
        far = track("f", genres=("rock",), energy=0.1, valence=0.1)
        self.assertGreater(similarity(close, seed), similarity(far, seed))
        restored = Profile.from_dict(seed.to_dict())
        self.assertEqual(restored.energies, seed.energies)
        self.assertEqual(restored.valences, seed.valences)


class PlannerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.seed = Profile()
        self.seed.add(track("seed", artist="Seed", genres=("rock",), year=2000))
        self.trajectory = Profile()
        self.trajectory.add(track("t", artist="Taste", genres=("rock",), year=2005))

    def test_excludes_recent_ids_and_artists(self) -> None:
        pool = [track(f"s{i}", artist=f"A{i}") for i in range(10)]
        planner = RadioPlanner(RadioConfig(batch_size=5), random.Random(1))
        picked = planner.plan(
            pool,
            self.seed,
            self.trajectory,
            exclude_ids={"s0"},
            recent_ids={"s1"},
            recent_artists={"a2"},
        )
        ids = {item.track.id for item in picked}
        self.assertNotIn("s0", ids)
        self.assertNotIn("s1", ids)
        self.assertFalse(any(item.track.artist == "A2" for item in picked))
        self.assertEqual(len(picked), 5)
        self.assertEqual(len(ids), 5)

    def test_artist_cap_per_batch(self) -> None:
        pool = [track(f"s{i}", artist="Same", artist_id="same") for i in range(6)]
        planner = RadioPlanner(RadioConfig(batch_size=6, artist_cooldown=0), random.Random(2))
        picked = planner.plan(pool, self.seed, self.trajectory)
        self.assertEqual(len(picked), 2)

    def test_avoids_previous_album_when_possible(self) -> None:
        pool = [
            track("a1", artist="A", album="Same", album_id="same"),
            track("b1", artist="B", album="Other", album_id="other"),
        ]
        planner = RadioPlanner(RadioConfig(batch_size=1), random.Random(3))
        picked = planner.plan(pool, self.seed, self.trajectory, previous_album_id="same")
        self.assertEqual([item.track.id for item in picked], ["b1"])

    def test_relaxes_rules_instead_of_returning_nothing(self) -> None:
        pool = [track("only", artist="Same", album="Same", album_id="same")]
        planner = RadioPlanner(RadioConfig(batch_size=1), random.Random(4))
        picked = planner.plan(
            pool,
            self.seed,
            self.trajectory,
            recent_artists={"same"},
            previous_album_id="same",
        )
        self.assertEqual(len(picked), 1)

    def test_deterministic_for_same_seed(self) -> None:
        pool = [track(f"s{i}", artist=f"A{i % 4}") for i in range(30)]
        first = RadioPlanner(RadioConfig(batch_size=6), random.Random(7)).plan(pool, self.seed, self.trajectory)
        second = RadioPlanner(RadioConfig(batch_size=6), random.Random(7)).plan(pool, self.seed, self.trajectory)
        self.assertEqual([i.track.id for i in first], [i.track.id for i in second])

    def test_surprise_increases_exploration_without_changing_seed(self) -> None:
        calm = RadioPlanner(RadioConfig(exploration=0.0), random.Random(9))
        wild = RadioPlanner(RadioConfig(exploration=1.0), random.Random(9))
        probe = track("probe", artist="A1")
        calm_score = calm.score(probe, self.seed, self.trajectory)
        wild_score = wild.score(probe, self.seed, self.trajectory)
        # Exploration only adds a jitter term; profile components stay equal.
        self.assertEqual(calm_score.seed_score, wild_score.seed_score)
        self.assertEqual(calm_score.trajectory_score, wild_score.trajectory_score)
        self.assertGreaterEqual(wild_score.score, calm_score.score - 1.0)
        self.assertNotEqual(calm_score.score, wild_score.score)


class FeedbackTests(unittest.TestCase):
    def test_classify_play(self) -> None:
        self.assertEqual(classify_play(10, 200), "early_skip")
        self.assertEqual(classify_play(100, 200), "skip")
        self.assertEqual(classify_play(150, 200), "late_skip")
        self.assertEqual(classify_play(195, 200), "complete")
        self.assertEqual(classify_play(0, 0), "complete")
        # A long track skipped at 40% is not an early skip.
        self.assertEqual(classify_play(200, 600), "skip")

    def test_feedback_moves_profile_mass(self) -> None:
        profile = Profile()
        value = track("x", artist="A", genres=("rock",))
        self.assertGreater(apply_feedback(profile, value, "closer"), 0)
        self.assertLess(apply_feedback(profile, value, "later"), 0)
        self.assertEqual(apply_feedback(profile, value, "unknown"), 0)

    def test_decay_halves_mass(self) -> None:
        profile = Profile()
        profile.add(track("x", genres=("rock",)), 2.0)
        before = sum(profile.genres.values())
        decay_profile(profile, 7 * 86400, half_life_days=7)
        after = sum(profile.genres.values())
        self.assertAlmostEqual(after, before / 2, places=3)


class ConfigTests(unittest.TestCase):
    def test_clamps_out_of_range_values(self) -> None:
        value = RadioConfig(seed_weight=2.0, batch_size=0, exploration=-1).clamped()
        self.assertEqual(value.seed_weight, 1.0)
        self.assertEqual(value.batch_size, 1)
        self.assertEqual(value.exploration, 0.0)

    def test_defaults_match_specification(self) -> None:
        value = RadioConfig()
        self.assertEqual(value.target_size, 12)
        self.assertEqual(value.generation_threshold, 4)
        self.assertEqual(value.minimum_ready_tracks, 4)
        self.assertEqual(value.batch_size, 8)
        self.assertEqual(value.artist_cooldown, 5)
        self.assertAlmostEqual(value.seed_weight, 0.65)
        self.assertAlmostEqual(value.trajectory_weight, 0.35)


if __name__ == "__main__":
    unittest.main()
