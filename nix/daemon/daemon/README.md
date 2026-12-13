# Orpheus music subsystem

Orpheus is the single persistent music engine for this desktop. It has no launcher,
dock icon, or standalone window: the Quickshell bar is the only UI.

## Shape

- `orpheus-daemon.service` (user systemd) starts with `hyprland-session.target`.
- The daemon owns exactly one `mpv` process with ReplayGain enabled.
- Quickshell is a thin IPC client (`OrpheusClient.qml` → `orpheus-ipc`).
- Navidrome is the only library source; all reads/writes go through its Subsonic API.
- MPRIS name: `org.mpris.MediaPlayer2.orpheus`.
- There is no browser bridge: Quickshell is the only music user interface.

Runtime paths:

- IPC: `$XDG_RUNTIME_DIR/orpheus/coordinator.sock` (mode `0600`, peer UID checked)
- mpv IPC: `$XDG_RUNTIME_DIR/orpheus/mpv.sock`
- state: `$XDG_STATE_HOME/orpheus/state.sqlite`
- logs: `journalctl --user -u orpheus-daemon.service`

## Secrets

Navidrome credentials live in `~/.config/orpheus/daemon/navidrome.env`, outside
the Nix store. The daemon reads the current `ORPHEUS_*` keys and falls back to the
historical `CARPPHEUS_*` spelling during migration:

- `ORPHEUS_NAVIDROME_URL`
- `ORPHEUS_NAVIDROME_USER`
- `ORPHEUS_NAVIDROME_PASSWORD`

Signed stream URLs and JWTs are never written to logs. Service logs contain only
endpoint names and exception type names.

## Common operations

```sh
systemctl --user status orpheus-daemon.service
systemctl --user restart orpheus-daemon.service

orpheus-ipc call "$XDG_RUNTIME_DIR/orpheus/coordinator.sock" getState '{}'
orpheus-ipc subscribe "$XDG_RUNTIME_DIR/orpheus/coordinator.sock"

busctl --user list | grep orpheus
playerctl -p org.mpris.MediaPlayer2.orpheus status
```

Migrations and build/switch:

```sh
cd ~/nixos-config
sudo nixos-rebuild switch --flake .#newbox
# or, for the standalone Home Manager profile:
home-manager switch --flake .#artlaus
```

## Playback behavior

- The coordinator owns the queue, shuffle history, repeat policy and saved state.
- `reportPlayback` and `savePlayQueue` keep Navidrome up to date for `orpheus`.
- Queue order, shuffle, repeat, position, volume, and favourite state are persisted.
- `previous` restarts the current track when position is over four seconds,
  otherwise it uses the persisted `historyIds`, which survives queue trimming.
- If mpv exits unexpectedly it is restarted and the saved session restored.
- Radio generation appends to the mpv playlist; it never clears or reloads it, so
  the current track is not interrupted. Manual queue edits remain authoritative.

## Mood Radio

Three modes share the same player, queue and mpv process:

| Mode | Selection |
|---|---|
| `queue` | classic user-owned queue |
| `shuffle` | coordinator shuffle over the existing queue |
| `radio` | infinite queue generated from the seed and feedback profiles |

Starting radio stores an immutable **seed profile**. Feedback updates a decaying
**trajectory profile**; the final score is
`0.65 * similarity(seed) + 0.35 * similarity(trajectory)` by default. Both are
stored in `state.sqlite` (`radio_profile`) and survive daemon restarts.

Queue generation defaults:

- `target_size: 12`, `generation_threshold: 4`, `batch_size: 8`
- `minimum_ready_tracks: 4`
- artist cooldown 5, no immediate repeats, no back-to-back album
- at most two tracks per artist in one batch; rules relax progressively rather
  than returning a short batch

The candidate pool is a local SQLite index (`radio_index`) built from paged
`search3` calls and refreshed every six hours. That makes generation tolerant to
a Navidrome outage while the index is fresh. Feedback is stored in
`radio_feedback` for diagnosis and future tuning.

### Optional acoustic enrichment

If `ORPHEUS_MUSIC_ROOT` points at the same library that Navidrome indexes, the
daemon analyses two unanalysed tracks at a time while radio is active. It runs
`ffmpeg` at low CPU priority for a 60-second excerpt and stores `energy`,
`valence` and a fallback tempo in `radio_index`. Enrichment is strictly
best-effort: playback, generation and mode switching never wait for it, and
missing files are marked failed instead of being retried forever.

Subsonic `path` values can lag behind file renames. Before analysis the daemon
also reads the real paths from Navidrome's native `/api/song` collection and
stores them in `radio_index.file_path`; a metadata refresh never overwrites
that column. If the native API is unavailable, radio keeps working without
acoustic features.

Set `ORPHEUS_ACOUSTIC=0` to disable the worker. The NixOS service sets
`ORPHEUS_MUSIC_ROOT` to the mounted library; on another machine point it at the
`ND_MUSICFOLDER` path visible to the daemon.

### Useful checks

```sh
orpheus-ipc call "$XDG_RUNTIME_DIR/orpheus/coordinator.sock" getRadioState '{}'
orpheus-ipc call "$XDG_RUNTIME_DIR/orpheus/coordinator.sock" setMode '{"mode":"radio"}'
journalctl --user -u orpheus-daemon.service -n 50 --no-pager
```

See `PROTOCOL.md` for the exact IPC contract.
