#!/usr/bin/env python3
"""Restore missing album covers in the Orpheus/Navidrome library.

Only albums that Navidrome has already scanned and recorded as having no
artwork are touched. For each such album we try, in order:

1. an existing cover in the album folder;
2. a real cover from the original downloads/backup (file or embedded art);
3. a high-confidence Deezer/iTunes/Yandex Music album match.

The result is written as ``cover.jpg`` next to the audio files, which is what
Navidrome reads as folder artwork. Audio files are never modified.

Usage:
  python3 -u fix_orpheus_art.py --dry-run
  python3 -u fix_orpheus_art.py
  python3 -u fix_orpheus_art.py --all
"""
from __future__ import annotations

import argparse
import difflib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import unicodedata
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

DB = Path("/home/artlaus/.local/share/orpheus/navidrome/navidrome.db")
LIBRARY = Path("/mnt/Юркин-1ТА/Library")
SOURCE_ROOTS = [
    Path("/home/artlaus/Downloads"),
    Path("/mnt/Юркин-1ТА/.Library-backup-20261124"),
]
DEEZER = "https://api.deezer.com"
UA = "orpheus-artwork-fixer/1.0"
IMAGE_NAMES = {
    "cover.jpg", "folder.jpg", "front.jpg", "album.jpg",
    "cover.jpeg", "folder.jpeg", "front.jpeg", "cover.png", "folder.png",
}
AUDIO_EXT = (".mp3", ".flac", ".m4a", ".ogg", ".opus", ".wav")

CYRILLIC = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
}


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s).lower())
    s = re.sub(r"\s*\([^)]*\)|\s*\[[^\]]*\]", " ", s)
    s = "".join(CYRILLIC.get(c, c) for c in s if c.isalnum() or c in CYRILLIC)
    return s


def clean_title(s: str) -> str:
    s = re.sub(r"\s*\([^)]*\)|\s*\[[^\]]*\]", " ", str(s))
    s = re.sub(r"\s+[-–—:]\s+", " ", s)
    return s.strip()


def similar(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    if a == b or a in b or b in a:
        return 1.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def curl_bytes(url: str, timeout: int = 25, retries: int = 3) -> bytes | None:
    for attempt in range(retries):
        try:
            p = subprocess.run(
                ["curl", "-fsSL", "--connect-timeout", "5", "--max-time", str(timeout), url],
                capture_output=True, timeout=timeout + 5,
            )
            if p.returncode == 0 and p.stdout:
                return p.stdout
        except (subprocess.TimeoutExpired, OSError):
            pass
        if attempt < retries - 1:
            time.sleep(0.4 * (attempt + 1))
    return None


def curl_json(url: str) -> dict | None:
    raw = curl_bytes(url)
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


def db_albums(since: str | None):
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    where = "AND a.created_at > ?" if since else ""
    params = (since,) if since else ()
    rows = con.execute(
        f"""
        SELECT a.id, a.name AS album, a.album_artist AS artist,
               a.min_year AS year, a.song_count, MIN(mf.path) AS sample_path
        FROM album a
        JOIN item_artwork ia
          ON ia.item_id = a.id AND ia.item_kind = 'al' AND ia.hash = ''
        JOIN media_file mf ON mf.album_id = a.id
        WHERE 1=1 {where}
        GROUP BY a.id
        ORDER BY a.album_artist, a.name
        """,
        params,
    ).fetchall()
    con.close()
    return rows


def index_sources():
    covers: list[tuple[str, Path]] = []
    audios: list[tuple[str, Path]] = []
    for root in SOURCE_ROOTS:
        if not root.exists():
            continue
        for dirpath, _dirs, files in os.walk(root):
            base = Path(dirpath)
            for name in files:
                lower = name.lower()
                path = base / name
                key = norm(str(path))
                if lower in IMAGE_NAMES:
                    covers.append((key, path))
                elif lower.endswith(AUDIO_EXT):
                    audios.append((key, path))
    return covers, audios


def valid_image(path: Path) -> bool:
    try:
        if path.stat().st_size < 2048:
            return False
        with path.open("rb") as f:
            head = f.read(8)
        return head.startswith(b"\xff\xd8\xff") or head.startswith(b"\x89PNG\r\n\x1a\n")
    except OSError:
        return False


def extract_embedded(src: Path, dest: Path) -> bool:
    tmp = dest.with_name("._orpheus_embedded.jpg")
    try:
        p = subprocess.run(
            [
                "ffmpeg", "-v", "error", "-y", "-i", str(src),
                "-map", "0:v:0", "-frames:v", "1", "-vcodec", "mjpeg",
                "-f", "image2", str(tmp),
            ],
            capture_output=True, timeout=90,
        )
        if p.returncode == 0 and valid_image(tmp):
            os.replace(str(tmp), str(dest))
            return True
    except (subprocess.TimeoutExpired, OSError):
        pass
    finally:
        if tmp.exists():
            tmp.unlink()
    return False


def local_match(row, covers, audios):
    album = norm(row["album"])
    artist = norm(row["artist"])
    if len(album) < 4:
        return None, "local"
    candidates = []
    # Require the artist in the source path: generic album names such as
    # "Синглы" or "Пепел" otherwise match completely unrelated downloads.
    for key, path in covers:
        if artist and artist not in key:
            continue
        if album in key or similar(album, key) > 0.88:
            candidates.append((similar(album, key), path, "local cover"))
    for key, path in audios:
        if artist and artist not in key:
            continue
        if album in key or similar(album, key) > 0.88:
            candidates.append((similar(album, key) - 0.05, path, "embedded art"))
    if not candidates:
        return None, "local"
    candidates.sort(key=lambda x: x[0], reverse=True)
    return candidates[0][1], candidates[0][2]


def score_item(row, item) -> tuple[float, str]:
    na, nb = norm(row["artist"]), norm(clean_title(row["album"]))
    a = norm(item.get("artist", {}).get("name", ""))
    t = norm(clean_title(item.get("title", "")))
    title_score = similar(nb, t)
    artist_score = similar(na, a)
    if title_score < 0.7 or artist_score < 0.6:
        return 0.0, ""
    score = title_score * 0.72 + artist_score * 0.28
    year, item_year = row["year"], item.get("release_date")
    if year and item_year:
        try:
            if abs(int(item_year[:4]) - int(year)) > 3:
                score *= 0.9
        except ValueError:
            pass
    count, item_count = row["song_count"], item.get("nb_tracks")
    if count and item_count:
        try:
            if abs(int(item_count) - int(count)) > max(4, int(count) // 2):
                score *= 0.96
        except ValueError:
            pass
    return score, f"Deezer score={score:.2f}"


def deezer_cover(row, cache: dict):
    best, best_score, best_info = None, 0.0, ""
    queries = [
        f'{row["artist"]} {clean_title(row["album"])}',
        clean_title(row["album"]),
    ]
    for q in queries:
        if not q:
            continue
        cache_key = "search:" + q
        if cache_key not in cache:
            url = DEEZER + "/search/album?" + urllib.parse.urlencode({"q": q, "limit": "15"})
            cache[cache_key] = curl_json(url) or {}
        data = cache[cache_key]
        for item in data.get("data", []):
            if item.get("record_type") not in (None, "album", "single", "ep"):
                continue
            score, info = score_item(row, item)
            if score > best_score:
                best, best_score, best_info = item, score, info
        if best_score >= 0.93:
            break

    # Artist catalogue is a better fallback for obscure releases whose title
    # search is polluted by other artists.
    if best_score < 0.72:
        artist_q = str(row["artist"])
        cache_key = "artist:" + artist_q
        if cache_key not in cache:
            url = DEEZER + "/search/artist?" + urllib.parse.urlencode({"q": artist_q, "limit": "5"})
            cache[cache_key] = curl_json(url) or {}
        artists = cache[cache_key].get("data", [])
        artist = next(
            (a for a in artists if similar(norm(row["artist"]), norm(a.get("name", ""))) >= 0.8),
            None,
        )
        if artist:
            for index in (0, 100):
                acache = f"artist-albums:{artist['id']}:{index}"
                if acache not in cache:
                    url = f"{DEEZER}/artist/{artist['id']}/albums?limit=100&index={index}"
                    cache[acache] = curl_json(url) or {}
                for item in cache[acache].get("data", []):
                    score, info = score_item(row, item)
                    if score > best_score:
                        best, best_score, best_info = item, score, info
                if best_score >= 0.93:
                    break

    if not best or best_score < 0.72:
        return None, f"no confident Deezer match (best={best_score:.2f})"
    for key in ("cover_xl", "cover_big", "cover_medium"):
        if best.get(key):
            return best[key], best_info
    return None, "Deezer album has no cover"


def itunes_cover(row, cache: dict):
    """Fallback for releases that are absent from Deezer (e.g. old NIGHTMARE)."""
    best, best_score, best_info = None, 0.0, ""
    queries = [f'{row["artist"]} {clean_title(row["album"])}']
    album_only = clean_title(row["album"])
    if len(norm(album_only)) >= 6:
        queries.append(album_only)
    for q in queries:
        if not q:
            continue
        cache_key = "itunes:" + q
        if cache_key not in cache:
            url = "https://itunes.apple.com/search?" + urllib.parse.urlencode(
                {"term": q, "entity": "album", "limit": "15", "country": "RU"}
            )
            cache[cache_key] = curl_json(url) or {}
        for item in cache[cache_key].get("results", []):
            mapped = {
                "artist": {"name": item.get("artistName", "")},
                "title": item.get("collectionName", ""),
                "release_date": (item.get("releaseDate") or "")[:4],
                "nb_tracks": item.get("trackCount"),
            }
            score, info = score_item(row, mapped)
            artwork = item.get("artworkUrl100")
            if artwork and score > best_score:
                best = artwork.replace("100x100bb.jpg", "1000x1000bb.jpg")
                best_score = score
                best_info = "iTunes " + info.replace("Deezer ", "")
        if best_score >= 0.93:
            break
    if not best or best_score < 0.72:
        return None, f"no confident iTunes match (best={best_score:.2f})"
    return best, best_info


def yandex_cover(row, cache: dict):
    """Last resort: parse Yandex Music search results for an album cover."""
    track = re.sub(r"^\d+[\.\s\-]*", "", Path(row["sample_path"]).stem)
    queries = [
        f'{row["artist"]} {clean_title(row["album"])}',
        f'{row["artist"]} {track}',
    ]
    artist = norm(row["artist"])
    best, best_score, best_info = None, 0.0, ""
    for q in queries:
        if not q:
            continue
        cache_key = "yandex:" + q
        if cache_key not in cache:
            url = "https://music.yandex.ru/search?" + urllib.parse.urlencode({"text": q})
            raw = curl_bytes(url, timeout=30, retries=2)
            cache[cache_key] = (raw or b"").decode("utf-8", "ignore")
        html = cache[cache_key].replace('\\"', '"').replace("\\u002F", "/")
        pattern = (
            r'"title":"([^"]{1,100})"[^\[]{0,400}?'
            r'"albums":\[\{"id":\d+,"title":"([^"]{1,100})","coverUri":"([^"]+)"'
        )
        for m in re.finditer(pattern, html):
            chunk = html[m.start():m.start() + 1600]
            if artist and artist not in norm(chunk):
                continue
            track_title, album_title, cover_uri = m.groups()
            titles = {norm(track_title), norm(album_title), norm(clean_title(row["album"])), norm(track)}
            score = max(
                similar(norm(clean_title(row["album"])), t) for t in titles
            )
            score = max(score, max(similar(norm(track), t) for t in titles))
            if score > best_score and score >= 0.8:
                best = "https://" + cover_uri.replace("%%", "1000x1000")
                best_score = score
                best_info = f"Yandex Music score={score:.2f}"
        if best_score >= 0.95:
            break
    if not best:
        return None, f"no confident Yandex Music match (best={best_score:.2f})"
    return best, best_info


def download_cover(url: str, dest: Path) -> bool:
    # The plain cdn-images host is very slow from this machine; the alternate
    # e-cdns host serves the same images quickly.
    url = url.replace("cdn-images.dzcdn.net", "e-cdns-images.dzcdn.net")
    tmp = dest.with_name("._orpheus_download.jpg")
    try:
        raw = curl_bytes(url, timeout=30, retries=3)
        if not raw:
            return False
        if not (raw.startswith(b"\xff\xd8\xff") or raw.startswith(b"\x89PNG\r\n\x1a\n")):
            return False
        if len(raw) < 2048:
            return False
        tmp.write_bytes(raw)
        os.replace(str(tmp), str(dest))
        return True
    finally:
        if tmp.exists():
            tmp.unlink()


def process(row, dry_run, covers_idx, audios_idx, cache):
    album_dir = LIBRARY / Path(row["sample_path"]).parent
    label = f'{row["artist"]} — {row["album"]}'
    # Some albums in the DB point to folders that were renamed after the
    # original scan. Create them so Navidrome can still resolve folder art.
    album_dir.mkdir(parents=True, exist_ok=True)
    cover = album_dir / "cover.jpg"
    if cover.exists() and valid_image(cover):
        return label, "already", "cover.jpg already present"

    src, source_kind = local_match(row, covers_idx, audios_idx)
    if src and src.exists():
        if source_kind == "embedded art":
            if dry_run:
                return label, "local", f"would embed from {src}"
            if extract_embedded(src, cover):
                return label, "local", f"embedded from {src}"
        else:
            if dry_run:
                return label, "local", f"would copy {src}"
            shutil.copy2(str(src), str(cover))
            if valid_image(cover):
                return label, "local", f"copied {src}"

    url, info = deezer_cover(row, cache)
    if not url:
        deezer_reason = info
        url, info = itunes_cover(row, cache)
        if not url:
            itunes_reason = info
            url, info = yandex_cover(row, cache)
            if url:
                info += f" [Deezer: {deezer_reason}; iTunes: {itunes_reason}]"
            else:
                return label, "failed", f"{info}; {itunes_reason}; {deezer_reason}"
        elif url:
            info += f" [Deezer: {deezer_reason}]"
    if dry_run:
        return label, "deezer", info
    if download_cover(url, cover):
        return label, "deezer", f"{info}, {url}"
    return label, "failed", f"download failed: {info}, {url}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--all", action="store_true", help="process every album without artwork")
    ap.add_argument("--since", default="2026-11-20", help="created_at cutoff unless --all")
    ap.add_argument("--concurrency", type=int, default=6)
    args = ap.parse_args()

    since = None if args.all else args.since
    albums = db_albums(since)
    scope = "all albums" if args.all else f"albums created after {since}"
    print(f"Processing {len(albums)} {scope} without artwork", flush=True)

    covers_idx, audios_idx = index_sources()
    print(f"Indexed {len(covers_idx)} local covers and {len(audios_idx)} local audio files", flush=True)

    cache: dict = {}
    results = []
    with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        futures = {
            pool.submit(process, row, args.dry_run, covers_idx, audios_idx, cache): row
            for row in albums
        }
        for n, future in enumerate(as_completed(futures), 1):
            try:
                label, status, info = future.result()
            except Exception as exc:
                row = futures[future]
                label = f'{row["artist"]} — {row["album"]}'
                status, info = "failed", f"exception: {exc}"
            results.append({"album": label, "status": status, "info": info})
            print(f"[{n}/{len(albums)}] {status}: {label} :: {info}", flush=True)

    stats: dict[str, int] = {}
    failures = []
    for r in results:
        stats[r["status"]] = stats.get(r["status"], 0) + 1
        if r["status"] == "failed":
            failures.append(f'{r["album"]}: {r["info"]}')
    print("\nSTATS " + json.dumps(stats, ensure_ascii=False), flush=True)
    if failures:
        print("\nFAILURES:", flush=True)
        for line in failures:
            print(" - " + line, flush=True)

    report = Path("/tmp/opencode/orpheus_art_report.json")
    report.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Report: {report}", flush=True)
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
