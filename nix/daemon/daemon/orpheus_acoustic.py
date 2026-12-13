"""Low-cost acoustic features for Mood Radio.

The library has almost no BPM or mood tags, so the radio can optionally look
at the audio itself. This module intentionally stays small and has no Python
audio dependencies: ``ffmpeg`` decodes a short mono excerpt and prints EBU
R128 loudness plus spectral statistics, which are then reduced to three
numbers the planner understands:

* ``energy``  — perceived intensity from loudness and onset flux (0..1),
* ``valence`` — a deliberately simple brightness/tonality proxy (0..1),
* ``tempo``   — spectral-flux autocorrelation, used only when no BPM tag
  exists and the estimate is confident.

It is a *background* enrichment step. Playback never waits for it; any
failure is reported to the caller and the track simply keeps its metadata
score.
"""

from __future__ import annotations

import math
import os
import re
import statistics
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

ANALYSIS_SECONDS = 60
SAMPLE_RATE = 22050
# aspectralstats reports one frame per 1024 samples (50 % overlap).
FRAME_RATE = SAMPLE_RATE / 1024.0

_FLUX_PREFIX = "lavfi.aspectralstats.1.flux="
_CENTROID_PREFIX = "lavfi.aspectralstats.1.centroid="
_FLATNESS_PREFIX = "lavfi.aspectralstats.1.flatness="
_LOUDNESS_PREFIX = "lavfi.r128.I="
_FRAME_RE = re.compile(r"pts_time:([0-9eE+\-.]+)")

_FILTER = (
    f"aformat=channel_layouts=mono,aresample={SAMPLE_RATE},"
    "ebur128=metadata=1,aspectralstats=win_size=2048,"
    "ametadata=mode=print:file=-"
)


def _clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def _finite(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


@dataclass(frozen=True)
class AudioFeatures:
    energy: float
    valence: float
    tempo: float | None
    confidence: float
    lufs: float
    centroid: float
    flatness: float
    flux: float
    seconds: float


def parse_metadata(text: str) -> dict[str, Any]:
    """Extract the few series we need from ``ametadata`` output.

    ``frame:`` lines carry the timestamp; the following ``lavfi.*`` lines
    belong to that frame. Only channel 1 is read because the filter graph
    downmixes to mono first.
    """
    times: list[float] = []
    flux: list[float] = []
    centroid: list[float] = []
    flatness: list[float] = []
    loudness: float | None = None
    current = 0.0
    for line in text.splitlines():
        if line.startswith("frame:"):
            match = _FRAME_RE.search(line)
            if match:
                value = _finite(match.group(1))
                if value is not None:
                    current = value
            continue
        if line.startswith(_FLUX_PREFIX):
            value = _finite(line[len(_FLUX_PREFIX):])
            if value is not None:
                flux.append(value)
                times.append(current)
        elif line.startswith(_CENTROID_PREFIX):
            value = _finite(line[len(_CENTROID_PREFIX):])
            if value is not None:
                centroid.append(value)
        elif line.startswith(_FLATNESS_PREFIX):
            value = _finite(line[len(_FLATNESS_PREFIX):])
            if value is not None:
                flatness.append(value)
        elif line.startswith(_LOUDNESS_PREFIX):
            value = _finite(line[len(_LOUDNESS_PREFIX):])
            if value is not None:
                loudness = value
    return {
        "times": times,
        "flux": flux,
        "centroid": centroid,
        "flatness": flatness,
        "loudness": loudness,
    }


def _correlation(series: list[float], lag: int) -> float:
    if lag <= 0 or lag >= len(series) - 16:
        return 0.0
    left = series[:-lag]
    right = series[lag:]
    numerator = sum(a * b for a, b in zip(left, right))
    left_norm = math.sqrt(sum(a * a for a in left))
    right_norm = math.sqrt(sum(b * b for b in right))
    if left_norm <= 0.0 or right_norm <= 0.0:
        return 0.0
    return numerator / (left_norm * right_norm)


def estimate_tempo(
    flux: list[float], frame_rate: float,
    low_bpm: float = 55.0, high_bpm: float = 185.0,
) -> tuple[float | None, float]:
    """Estimate BPM from spectral flux.

    The strongest normalised autocorrelation in the musical tempo range wins.
    Harmonic summing was tried but systematically preferred double-time, so
    the estimator deliberately keeps the raw fundamental. Returns
    ``(bpm, confidence)``.
    """
    if len(flux) < 48 or frame_rate <= 0:
        return None, 0.0
    mean = statistics.fmean(flux)
    series = [max(0.0, value - mean) for value in flux]
    if not any(series):
        return None, 0.0
    first = max(1, int(round(frame_rate * 60.0 / high_bpm)))
    last = min(len(series) // 2, int(round(frame_rate * 60.0 / low_bpm)))
    if last <= first:
        return None, 0.0
    best_corr = -1.0
    best_lag = 0
    for lag in range(first, last + 1):
        corr = _correlation(series, lag)
        if corr > best_corr:
            best_corr = corr
            best_lag = lag
    if best_lag == 0 or best_corr < 0.12:
        return None, max(0.0, best_corr)
    tempo = 60.0 * frame_rate / best_lag
    # Flux autocorrelation often locks onto the off-beat. If the winner is
    # very fast and the half-tempo lag is nearly as strong, prefer the
    # perceptually slower pulse (160 -> 80), which matches how most tracks
    # are tagged and keeps generated queues from feeling frantic.
    if tempo >= 150.0:
        slower = best_lag * 2
        if slower < len(series) - 16:
            slower_corr = _correlation(series, slower)
            if slower_corr >= 0.75 * best_corr:
                best_lag = slower
                best_corr = slower_corr
                tempo = 60.0 * frame_rate / best_lag
    return tempo, best_corr


def features_from_metadata(text: str) -> AudioFeatures:
    """Reduce ffmpeg metadata to energy/valence/tempo."""
    data = parse_metadata(text)
    flux: list[float] = data["flux"]
    centroid: list[float] = data["centroid"]
    flatness: list[float] = data["flatness"]
    times: list[float] = data["times"]
    loudness = data["loudness"]

    frame_rate = FRAME_RATE
    if len(times) > 2:
        deltas = [b - a for a, b in zip(times, times[1:]) if b > a]
        if deltas:
            median = statistics.median(deltas)
            if median > 0:
                frame_rate = 1.0 / median

    flux_mean = statistics.fmean(flux) if flux else 0.0
    centroid_mean = statistics.fmean(centroid) if centroid else 0.0
    flatness_mean = statistics.fmean(flatness) if flatness else 0.5
    seconds = times[-1] if times else 0.0

    loud = 0.5
    if loudness is not None and loudness > -69.0:
        loud = _clamp((loudness + 32.0) / 28.0)
    pulse = _clamp(flux_mean / 0.12)
    energy = _clamp(0.70 * loud + 0.30 * pulse)

    brightness = _clamp((centroid_mean - 600.0) / 4000.0)
    tonality = _clamp(1.0 - flatness_mean)
    valence = _clamp(
        0.30 + 0.55 * brightness + 0.35 * (tonality - 0.5)
        + 0.10 * (energy - 0.5)
    )

    tempo, confidence = estimate_tempo(flux, frame_rate)
    return AudioFeatures(
        energy=round(energy, 4),
        valence=round(valence, 4),
        tempo=round(tempo, 1) if tempo is not None else None,
        confidence=round(confidence, 4),
        lufs=round(float(loudness), 2) if loudness is not None else -70.0,
        centroid=round(centroid_mean, 1),
        flatness=round(flatness_mean, 4),
        flux=round(flux_mean, 6),
        seconds=round(seconds, 2),
    )


def analyze_file(
    path: str | Path,
    *,
    ffmpeg: str = "ffmpeg",
    timeout: float = 120.0,
    seconds: int = ANALYSIS_SECONDS,
    nice: int = 10,
) -> AudioFeatures:
    """Decode a bounded excerpt and return acoustic features.

    The process runs at a lower CPU priority so an analysis batch can never
    make playback stutter. Any decode failure is raised to the caller.
    """
    source = Path(path)
    if not source.is_file():
        raise FileNotFoundError(str(source))
    command = [
        ffmpeg,
        "-hide_banner",
        "-nostdin",
        "-v", "error",
        "-i", str(source),
        "-t", str(max(5, int(seconds))),
        "-map", "0:a:0",
        "-af", _FILTER,
        "-f", "null",
        "-",
    ]

    def _lower_priority() -> None:
        try:
            os.nice(nice)
        except OSError:
            pass

    try:
        process = subprocess.run(
            command,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=timeout,
            preexec_fn=_lower_priority,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("acoustic analysis timed out") from exc
    if process.returncode != 0:
        detail = (process.stderr or "").strip().splitlines()[-1:] or ["ffmpeg failed"]
        raise RuntimeError(f"acoustic analysis failed: {detail[0][:160]}")
    return features_from_metadata(process.stdout)
