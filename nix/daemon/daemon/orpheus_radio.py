"""Mood Radio: pure recommendation logic for the Orpheus coordinator.

No I/O, no network, no mpv: only feature extraction, profiles, scoring and
diversity rules. The daemon owns persistence and playback; this module can be
unit-tested in isolation.

Design constraints (see Documents/ALN "Orpheus Mood Radio — аудит и план"):

* The library has genres for ~33% of tracks, BPM for <1%, and no mood tags.
  Therefore similarity is metadata + behaviour first, acoustics optional.
* The seed profile is immutable; the trajectory profile drifts with feedback.
* Final score = seed_weight * sim(seed) + trajectory_weight * sim(trajectory).
* Hard diversity rules: no repeats in a window, artist cooldown, no album
  back-to-back, at most two tracks per artist in one batch.
"""

from __future__ import annotations

import math
import random
import re
from dataclasses import dataclass, field
from typing import Any, Iterable, Mapping, Sequence

# Genre tags in the library are messy: "new wave"/"New wave", concatenated
# values like "Rock | Indie Rock | ...". Split on the same separators the
# ecosystem uses, then normalise.
_GENRE_SPLIT = re.compile(r"\s*(?:\||;|/|,)\s*")
_MAX_GENRES_PER_TRACK = 6
_ERA_BUCKET = 5
_TEMPO_BUCKET = 10
_MOOD_BUCKET = 5

# Component weights inside one similarity score. Missing components are
# dropped and the remaining weights renormalised, so a track without BPM or
# acoustic features is not penalised against a profile that has them.
_FEATURE_WEIGHTS = {
    "genre": 0.38,
    "artist": 0.27,
    "era": 0.08,
    "tempo": 0.09,
    "energy": 0.10,
    "valence": 0.08,
}

_FEEDBACK_WEIGHTS = {
    "complete": 0.25,
    "early_skip": -0.75,
    "late_skip": 0.10,
    "repeat": 1.0,
    "favorite": 1.5,
    "manual_add": 0.5,
    "closer": 2.0,
    "later": -1.5,
}


def _clean_text(value: Any) -> str:
    if value is None:
        return ""
    return re.sub(r"\s+", " ", str(value)).strip()


def _optional_float(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    return number


def normalize_genre(value: Any) -> list[str]:
    """Split one genre value into lowercase, deduplicated tokens."""
    text = _clean_text(value).lower()
    if not text:
        return []
    tokens: list[str] = []
    for part in _GENRE_SPLIT.split(text):
        token = part.strip(" .")
        if not token or len(token) > 48:
            continue
        if token not in tokens:
            tokens.append(token)
    return tokens


def normalize_genres(values: Any) -> tuple[str, ...]:
    """Normalise an API genre list (``[{"name": ...}]``) or a raw string."""
    if values is None:
        return ()
    if isinstance(values, str):
        items: Iterable[Any] = [values]
    elif isinstance(values, Mapping):
        items = [values.get("name") or values.get("value") or ""]
    else:
        items = values
    result: list[str] = []
    for item in items:
        if isinstance(item, Mapping):
            item = item.get("name") or item.get("value") or ""
        for token in normalize_genre(item):
            if token not in result:
                result.append(token)
            if len(result) >= _MAX_GENRES_PER_TRACK:
                return tuple(result)
    return tuple(result)


def era_bucket(year: Any) -> int | None:
    try:
        value = int(year)
    except (TypeError, ValueError):
        return None
    if value < 1900 or value > 2100:
        return None
    return value // _ERA_BUCKET * _ERA_BUCKET


def tempo_bucket(bpm: Any) -> int | None:
    try:
        value = float(bpm)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(value) or value < 40 or value > 240:
        return None
    return int(value // _TEMPO_BUCKET * _TEMPO_BUCKET)


def mood_bucket(value: Any) -> int | None:
    """Map an acoustic 0..1 feature to a small integer bucket."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    return int(round(max(0.0, min(1.0, number)) * _MOOD_BUCKET))


@dataclass(frozen=True)
class Track:
    """The subset of a song needed for recommendation and playback."""

    id: str
    title: str = ""
    artist: str = ""
    album: str = ""
    artist_id: str = ""
    album_id: str = ""
    year: int | None = None
    duration: float = 0.0
    genres: tuple[str, ...] = ()
    bpm: float = 0.0
    energy: float | None = None
    valence: float | None = None
    acoustic_tempo: float = 0.0
    analyzed: bool = False
    play_count: int = 0
    starred: bool = False
    path: str = ""
    cover_art: str = ""

    @classmethod
    def from_song(cls, song: Mapping[str, Any]) -> "Track":
        genres = normalize_genres(song.get("genres"))
        if not genres:
            genres = normalize_genres(song.get("genre"))
        artists = song.get("artists") or []
        artist_id = _clean_text(song.get("artistId") or song.get("artist_id"))
        if not artist_id and isinstance(artists, Sequence) and artists:
            first = artists[0]
            if isinstance(first, Mapping):
                artist_id = _clean_text(first.get("id"))
        try:
            year = int(song.get("year") or 0) or None
        except (TypeError, ValueError):
            year = None
        try:
            bpm = float(song.get("bpm") or 0.0)
        except (TypeError, ValueError):
            bpm = 0.0
        energy = _optional_float(song.get("energy"))
        valence = _optional_float(song.get("valence"))
        acoustic_tempo = _optional_float(
            song.get("acousticTempo") or song.get("acoustic_tempo")
        ) or 0.0
        analyzed = bool(song.get("analyzed")) or (energy is not None and valence is not None)
        try:
            duration = float(song.get("duration") or 0.0)
        except (TypeError, ValueError):
            duration = 0.0
        try:
            play_count = int(song.get("playCount") or song.get("play_count") or 0)
        except (TypeError, ValueError):
            play_count = 0
        return cls(
            id=_clean_text(song.get("id")),
            title=_clean_text(song.get("title")),
            artist=_clean_text(song.get("artist") or song.get("displayArtist")),
            album=_clean_text(song.get("album")),
            artist_id=artist_id,
            album_id=_clean_text(song.get("albumId") or song.get("album_id")),
            year=year,
            duration=duration,
            genres=genres,
            bpm=bpm,
            energy=energy,
            valence=valence,
            acoustic_tempo=acoustic_tempo,
            analyzed=analyzed,
            play_count=play_count,
            starred=bool(song.get("starred")),
            path=_clean_text(song.get("path")),
            cover_art=_clean_text(song.get("coverArt") or song.get("cover_art")),
        )

    @property
    def era(self) -> int | None:
        return era_bucket(self.year)

    @property
    def tempo(self) -> int | None:
        return tempo_bucket(self.bpm or self.acoustic_tempo)

    @property
    def energy_bucket(self) -> int | None:
        return mood_bucket(self.energy)

    @property
    def valence_bucket(self) -> int | None:
        return mood_bucket(self.valence)

    def as_song(self) -> dict[str, Any]:
        """Minimal Navidrome-shaped dict, enough for queue/playback/UI."""
        song: dict[str, Any] = {
            "id": self.id,
            "title": self.title,
            "artist": self.artist,
            "album": self.album,
            "duration": self.duration,
            "isDir": False,
        }
        if self.artist_id:
            song["artistId"] = self.artist_id
        if self.album_id:
            song["albumId"] = self.album_id
        if self.year:
            song["year"] = self.year
        if self.genres:
            song["genres"] = [{"name": g} for g in self.genres]
            song["genre"] = self.genres[0]
        if self.bpm:
            song["bpm"] = self.bpm
        if self.energy is not None:
            song["energy"] = round(self.energy, 3)
        if self.valence is not None:
            song["valence"] = round(self.valence, 3)
        if self.acoustic_tempo:
            song["acousticTempo"] = round(self.acoustic_tempo, 1)
        if self.cover_art:
            song["coverArt"] = self.cover_art
        if self.starred:
            song["starred"] = True
        return song


@dataclass
class Profile:
    """A weighted taste distribution over sparse features."""

    genres: dict[str, float] = field(default_factory=dict)
    artists: dict[str, float] = field(default_factory=dict)
    eras: dict[int, float] = field(default_factory=dict)
    tempos: dict[int, float] = field(default_factory=dict)
    energies: dict[int, float] = field(default_factory=dict)
    valences: dict[int, float] = field(default_factory=dict)
    updated_at: float = 0.0

    def add(self, track: Track, weight: float = 1.0) -> None:
        if weight == 0.0:
            return
        if track.genres:
            share = weight / len(track.genres)
            for genre in track.genres:
                self.genres[genre] = self.genres.get(genre, 0.0) + share
        key = track.artist_id or track.artist.lower()
        if key:
            self.artists[key] = self.artists.get(key, 0.0) + weight
        if track.era is not None:
            self.eras[track.era] = self.eras.get(track.era, 0.0) + weight
        if track.tempo is not None:
            self.tempos[track.tempo] = self.tempos.get(track.tempo, 0.0) + weight
        if track.energy_bucket is not None:
            self.energies[track.energy_bucket] = self.energies.get(track.energy_bucket, 0.0) + weight
        if track.valence_bucket is not None:
            self.valences[track.valence_bucket] = self.valences.get(track.valence_bucket, 0.0) + weight

    def decay(self, factor: float) -> None:
        if not 0.0 < factor <= 1.0:
            raise ValueError("decay factor must be in (0, 1]")
        for mapping in (
            self.genres, self.artists, self.eras, self.tempos,
            self.energies, self.valences,
        ):
            for key in list(mapping):
                mapping[key] *= factor
                if abs(mapping[key]) < 1e-4:
                    del mapping[key]

    @property
    def empty(self) -> bool:
        return not (
            self.genres or self.artists or self.eras or self.tempos
            or self.energies or self.valences
        )

    def summary(self, limit: int = 5) -> dict[str, Any]:
        def top(mapping: Mapping[Any, float]) -> list[dict[str, Any]]:
            ranked = sorted(
                ((key, value) for key, value in mapping.items() if value > 0),
                key=lambda item: item[1],
                reverse=True,
            )
            return [{"key": key, "weight": round(value, 3)} for key, value in ranked[:limit]]

        return {
            "genres": top(self.genres),
            "artists": top(self.artists),
            "eras": top(self.eras),
            "tempos": top(self.tempos),
            "energies": top(self.energies),
            "valences": top(self.valences),
            "empty": self.empty,
        }

    # -- serialisation ---------------------------------------------------
    def to_dict(self) -> dict[str, Any]:
        return {
            "genres": self.genres,
            "artists": self.artists,
            "eras": {str(k): v for k, v in self.eras.items()},
            "tempos": {str(k): v for k, v in self.tempos.items()},
            "energies": {str(k): v for k, v in self.energies.items()},
            "valences": {str(k): v for k, v in self.valences.items()},
            "updated_at": self.updated_at,
        }

    @classmethod
    def from_dict(cls, data: Mapping[str, Any] | None) -> "Profile":
        if not isinstance(data, Mapping):
            return cls()
        def numeric(mapping: Any) -> dict[Any, float]:
            result: dict[Any, float] = {}
            if isinstance(mapping, Mapping):
                for key, value in mapping.items():
                    try:
                        result[key] = float(value)
                    except (TypeError, ValueError):
                        continue
            return result
        return cls(
            genres=numeric(data.get("genres")),
            artists=numeric(data.get("artists")),
            eras={int(k): v for k, v in numeric(data.get("eras")).items() if str(k).lstrip("-").isdigit()},
            tempos={int(k): v for k, v in numeric(data.get("tempos")).items() if str(k).isdigit()},
            energies={int(k): v for k, v in numeric(data.get("energies")).items() if str(k).isdigit()},
            valences={int(k): v for k, v in numeric(data.get("valences")).items() if str(k).isdigit()},
            updated_at=float(data.get("updated_at") or 0.0),
        )


def _mass(mapping: Mapping[Any, float]) -> float:
    return sum(abs(value) for value in mapping.values())


def _distribution_score(mapping: Mapping[Any, float], keys: Sequence[Any]) -> float | None:
    """How much of the profile's mass the given keys cover (0..1)."""
    mass = _mass(mapping)
    if mass <= 0.0 or not keys:
        return None
    covered = sum(mapping.get(key, 0.0) for key in keys)
    return max(0.0, min(1.0, covered / mass))


def _bucket_score(mapping: Mapping[int, float], bucket: int | None, tolerance: int = 2) -> float | None:
    if not mapping or bucket is None:
        return None
    mass = _mass(mapping)
    if mass <= 0.0:
        return None
    score = 0.0
    for centre, weight in mapping.items():
        distance = abs(centre - bucket)
        if distance == 0:
            factor = 1.0
        elif distance <= tolerance:
            factor = 0.6 if distance == 1 else 0.25
        else:
            continue
        score += weight * factor
    return max(0.0, min(1.0, score / mass))


def similarity(track: Track, profile: Profile) -> float | None:
    """Component-weighted similarity; ``None`` when the profile is empty."""
    if profile.empty:
        return None
    artist_key = track.artist_id or track.artist.lower()
    parts = {
        "genre": _distribution_score(profile.genres, track.genres),
        "artist": _distribution_score(profile.artists, [artist_key] if artist_key else []),
        "era": _bucket_score(profile.eras, track.era),
        "tempo": _bucket_score(profile.tempos, track.tempo, tolerance=1),
        "energy": _bucket_score(profile.energies, track.energy_bucket, tolerance=1),
        "valence": _bucket_score(profile.valences, track.valence_bucket, tolerance=1),
    }
    total = 0.0
    weight_sum = 0.0
    for name, value in parts.items():
        if value is None:
            continue
        weight = _FEATURE_WEIGHTS[name]
        total += value * weight
        weight_sum += weight
    if weight_sum <= 0.0:
        return None
    return total / weight_sum


def combine(seed: float | None, trajectory: float | None, seed_weight: float, trajectory_weight: float) -> float:
    """Blend seed and trajectory scores, degrading to whichever exists."""
    if seed is None and trajectory is None:
        return 0.0
    if seed is None:
        return float(trajectory or 0.0)
    if trajectory is None:
        return float(seed)
    total = seed_weight + trajectory_weight
    if total <= 0:
        return float(seed)
    return (seed * seed_weight + trajectory * trajectory_weight) / total


@dataclass
class RadioConfig:
    target_size: int = 12
    generation_threshold: int = 4
    minimum_ready_tracks: int = 4
    batch_size: int = 8
    artist_cooldown: int = 5
    seed_weight: float = 0.65
    trajectory_weight: float = 0.35
    exploration: float = 0.20
    temperature: float = 0.25
    history_exclude: int = 50
    pool_top: int = 60

    def clamped(self) -> "RadioConfig":
        def clamp(value: float, low: float, high: float) -> float:
            return max(low, min(high, value))

        return RadioConfig(
            target_size=int(clamp(self.target_size, 2, 100)),
            generation_threshold=int(clamp(self.generation_threshold, 0, 50)),
            minimum_ready_tracks=int(clamp(self.minimum_ready_tracks, 1, 50)),
            batch_size=int(clamp(self.batch_size, 1, 50)),
            artist_cooldown=int(clamp(self.artist_cooldown, 0, 50)),
            seed_weight=clamp(self.seed_weight, 0.0, 1.0),
            trajectory_weight=clamp(self.trajectory_weight, 0.0, 1.0),
            exploration=clamp(self.exploration, 0.0, 1.0),
            temperature=clamp(self.temperature, 0.01, 1.0),
            history_exclude=int(clamp(self.history_exclude, 0, 500)),
            pool_top=int(clamp(self.pool_top, 10, 500)),
        )


@dataclass
class Candidate:
    track: Track
    score: float
    seed_score: float
    trajectory_score: float


def _softmax_pick(items: Sequence[Candidate], count: int, temperature: float, rng: random.Random) -> list[Candidate]:
    """Weighted sampling without replacement."""
    remaining = list(items)
    picked: list[Candidate] = []
    while remaining and len(picked) < count:
        peak = max(item.score for item in remaining)
        weights = [math.exp((item.score - peak) / max(temperature, 1e-6)) for item in remaining]
        total = sum(weights)
        if total <= 0.0:
            picked.extend(remaining[: count - len(picked)])
            break
        target = rng.random() * total
        cursor = 0.0
        chosen = len(remaining) - 1
        for index, weight in enumerate(weights):
            cursor += weight
            if target <= cursor:
                chosen = index
                break
        picked.append(remaining.pop(chosen))
    return picked


class RadioPlanner:
    """Stateless scorer + diversity filter with an injectable RNG."""

    def __init__(self, config: RadioConfig | None = None, rng: random.Random | None = None) -> None:
        self.config = (config or RadioConfig()).clamped()
        self.rng = rng or random.Random()

    def score(
        self,
        track: Track,
        seed: Profile,
        trajectory: Profile,
        exploration: float | None = None,
    ) -> Candidate:
        seed_score = similarity(track, seed)
        traj_score = similarity(track, trajectory) if not trajectory.empty else None
        base = combine(
            seed_score,
            traj_score,
            self.config.seed_weight,
            self.config.trajectory_weight,
        )
        noise = (self.config.exploration if exploration is None else exploration) * self.rng.random()
        return Candidate(
            track=track,
            score=base + noise,
            seed_score=float(seed_score or 0.0),
            trajectory_score=float(traj_score or 0.0),
        )

    def plan(
        self,
        pool: Iterable[Track],
        seed: Profile,
        trajectory: Profile,
        exclude_ids: Iterable[str] = (),
        recent_ids: Iterable[str] = (),
        recent_artists: Iterable[str] = (),
        previous_album_id: str = "",
        limit: int | None = None,
        exploration: float | None = None,
    ) -> list[Candidate]:
        """Pick up to ``limit`` tracks honouring hard diversity rules.

        If the strict pool is too small the album and artist rules are relaxed
        one by one rather than returning a short batch (silence is worse than
        a slightly weaker batch).
        """
        count = int(limit or self.config.batch_size)
        blocked = set(exclude_ids) | set(recent_ids)
        recent_order = [str(a) for a in recent_artists if str(a)]
        cooldown = max(0, self.config.artist_cooldown)
        window: list[str] = recent_order[-cooldown:] if cooldown else []

        scored: list[Candidate] = []
        for track in pool:
            if not track.id or track.id in blocked:
                continue
            scored.append(self.score(track, seed, trajectory, exploration))
        scored.sort(key=lambda item: item.score, reverse=True)

        picked: list[Candidate] = []
        used_ids: set[str] = set()
        used_artists: dict[str, int] = {}

        def artist_key(track: Track) -> str:
            return track.artist_id or track.artist.lower()

        def take(pool_items: Sequence[Candidate], respect_album: bool, respect_cooldown: bool) -> None:
            # Pick one at a time so the artist window and the per-batch cap
            # apply to picks made inside this batch, not only to the initial
            # candidate list.
            while len(picked) < count:
                available: list[Candidate] = []
                for item in pool_items:
                    track = item.track
                    key = artist_key(track)
                    if track.id in used_ids:
                        continue
                    if respect_album and previous_album_id and track.album_id == previous_album_id:
                        continue
                    if respect_cooldown and key and key in window:
                        continue
                    if key and used_artists.get(key, 0) >= 2:
                        continue
                    available.append(item)
                    if len(available) >= self.config.pool_top:
                        break
                if not available:
                    return
                item = _softmax_pick(available, 1, self.config.temperature, self.rng)[0]
                key = artist_key(item.track)
                picked.append(item)
                used_ids.add(item.track.id)
                if key:
                    used_artists[key] = used_artists.get(key, 0) + 1
                    window.append(key)
                    if cooldown and len(window) > cooldown:
                        window.pop(0)

        # Relax rules progressively instead of returning a short batch: a
        # slightly weaker next track is better than silence.
        take(scored, respect_album=True, respect_cooldown=True)
        if len(picked) < count:
            take(scored, respect_album=False, respect_cooldown=True)
        if len(picked) < count:
            take(scored, respect_album=False, respect_cooldown=False)
        return picked


def classify_play(position: float, duration: float) -> str:
    """Turn a finished or skipped play into a feedback action.

    Early skip means both a low share and a short wall-clock listen (<45 s),
    so skipping a 10-minute track at 40% is not treated as a rejection.
    """
    if duration <= 0:
        return "complete"
    ratio = max(0.0, min(1.0, position / duration))
    if ratio >= 0.90:
        return "complete"
    if position < 45.0 and ratio < 0.30:
        return "early_skip"
    if ratio >= 0.70:
        return "late_skip"
    return "skip"


def apply_feedback(profile: Profile, track: Track, action: str, scale: float = 1.0) -> float:
    """Update a profile from a feedback action; returns the applied weight."""
    weight = _FEEDBACK_WEIGHTS.get(action)
    if weight is None:
        return 0.0
    profilable = action in {"complete", "early_skip", "late_skip", "repeat", "favorite", "manual_add", "closer", "later"}
    if not profilable:
        return 0.0
    applied = weight * scale
    profile.add(track, applied)
    return applied


def decay_profile(profile: Profile, elapsed_seconds: float, half_life_days: float = 7.0) -> None:
    """Exponential forgetting so old taste does not dominate forever."""
    if elapsed_seconds <= 0 or half_life_days <= 0:
        return
    half_life = half_life_days * 86400.0
    factor = 0.5 ** (elapsed_seconds / half_life)
    profile.decay(max(factor, 1e-6))
