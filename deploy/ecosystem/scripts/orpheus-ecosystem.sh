#!/usr/bin/env bash
# Orpheus music ecosystem automation: inbox import, read-only library scan,
# tag-sync and Navidrome notification. All actions are journald-logged.
set -euo pipefail

CONF=/home/artlaus/.config/orpheus/ecosystem
DATA=/home/artlaus/.local/share/orpheus/ecosystem
STATE=/home/artlaus/.local/state/orpheus/ecosystem
SECRETS="$CONF/secrets"
INBOX=/mnt/Юркин-1ТА/Inbox
LIBRARY=/mnt/Юркин-1ТА/Library
QUEUE="$STATE/queue"
RETRIES="$QUEUE/retries"
REPORTS="$STATE/reports"
LOGS="$STATE/logs"
GEN="$DATA/beets/generated"
LOCK="$STATE/locks/ecosystem.lock"
DEBOUNCE_SEC="${ORPHEUS_DEBOUNCE_SEC:-10}"
STABLE_SEC="${ORPHEUS_STABLE_SEC:-3}"
MAX_RETRY="${ORPHEUS_MAX_RETRY:-3}"
IMPORT_TIMEOUT_SEC="${ORPHEUS_IMPORT_TIMEOUT_SEC:-180}"

mkdir -p "$QUEUE/processed" "$QUEUE/failed" "$RETRIES" "$REPORTS" "$LOGS" "$GEN" "$(dirname "$LOCK")"

ACTION="${1:-status}"
LOG_FILE="$LOGS/orpheus-ecosystem.log"
REPORT_FILE="$REPORTS/ecosystem.jsonl"

log() {
  local line
  line="$(date -Is) [$ACTION] $*"
  printf '%s\n' "$line" >>"$LOG_FILE"
  if command -v systemd-cat >/dev/null 2>&1; then
    printf '%s\n' "$line" | systemd-cat -t orpheus-ecosystem -p info >/dev/null 2>&1 || true
  fi
}

report() {
  local status="$1" message="$2" extra="${3:-}"
  python3 - "$ACTION" "$status" "$message" "$extra" "$REPORT_FILE" <<'PY'
import datetime, json, sys
action, status, message, extra, path = sys.argv[1:6]
rec = {
    "ts": datetime.datetime.now().astimezone().isoformat(),
    "action": action,
    "status": status,
    "message": message,
}
if extra:
    try:
        rec["extra"] = json.loads(extra)
    except Exception:
        rec["extra"] = extra
with open(path, "a", encoding="utf-8") as fh:
    fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
PY
}

take_lock() {
  exec 9>"$LOCK"
  if ! flock -n 9; then
    log "another ecosystem operation holds the lock; skipping $ACTION"
    report skipped "lock busy"
    exit 0
  fi
}

image_from_versions() {
  local key="$1"
  awk -F= -v k="$key" '$1 == k {sub(/^[^=]*=/, ""); print; exit}' "$CONF/versions.env"
}

load_secret() {
  # Parse KEY=VALUE files without executing their contents as shell code.
  local file="$1" line key val
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" == \#* || "$line" != *=* ]] && continue
    key="${line%%=*}"
    val="${line#*=}"
    val="${val#\"}"; val="${val%\"}"
    val="${val#\'}"; val="${val%\'}"
    export "$key=$val"
  done < "$file"
}

render_beets_configs() {
  local key="${ACOUSTID_API_KEY:-}"
  {
    cat "$CONF/beets/base.yaml"
    printf '\n'
    cat "$CONF/beets/inbox.yaml"
    printf '\nacoustid:\n  apikey: '
    python3 -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$key"
  } >"$GEN/inbox.yaml"
  {
    cat "$CONF/beets/base.yaml"
    printf '\n'
    cat "$CONF/beets/legacy-readonly.yaml"
  } >"$GEN/legacy.yaml"
  chmod 600 "$GEN/inbox.yaml" "$GEN/legacy.yaml"
}

beet_run() {
  local libmode="$1"
  shift
  local image a
  local -a args=()
  image="$(image_from_versions BEETS_IMAGE)"
  # Translate host paths into the container mount points.
  for a in "$@"; do
    case "$a" in
      "$INBOX"/*) args+=("/inbox/${a#"$INBOX/"}") ;;
      "$LIBRARY"/*) args+=("/library/${a#"$LIBRARY/"}") ;;
      *) args+=("$a") ;;
    esac
  done
  local -a cmd=(
    podman run --rm --pull=never --log-driver journald --userns=keep-id
    --user "$(id -u):$(id -g)"
    -v "$GEN:/config:ro"
    -v "$DATA/beets:/data"
    -v "$INBOX:/inbox"
    -v "$LIBRARY:/library:$libmode"
    -e "ACOUSTID_API_KEY=${ACOUSTID_API_KEY:-}"
    "$image" "${args[@]}"
  )
  if [[ -n "${BEET_TIMEOUT:-}" ]]; then
    timeout "$BEET_TIMEOUT" "${cmd[@]}"
  else
    "${cmd[@]}"
  fi
}

files_stable() {
  local f before after
  (($#)) || return 0
  for f in "$@"; do
    before="$(stat -c '%s %Y' "$f" 2>/dev/null || printf 'missing')"
    [[ "$before" != missing ]] || return 1
  done
  sleep "$STABLE_SEC"
  for f in "$@"; do
    after="$(stat -c '%s %Y' "$f" 2>/dev/null || printf 'missing')"
    [[ "$after" == "$before" ]] || return 1
  done
}

collect_files() {
  # Bash 5 nameref: collect all files under the given paths into an array.
  local -n out="$1"
  shift
  local p f
  out=()
  for p in "$@"; do
    [[ -d "$p" ]] || continue
    while IFS= read -r -d '' f; do out+=("$f"); done < <(find "$p" -type f -print0 2>/dev/null)
  done
}

move_markers() {
  local dest="$1"
  shift
  local m target
  for m in "$@"; do
    target="$dest/$(basename "$m")"
    if [[ "$dest" == */failed ]]; then target="${target%.marker}.failed.marker"; fi
    if [[ -e "$target" ]]; then target="${target%.marker}-$(date +%s%N).marker"; fi
    mv -- "$m" "$target"
  done
}

notify_navidrome() {
  load_secret "$SECRETS/navidrome.env"
  local base="${NAVIDROME_BASE_URL:-}"
  local key="${NAVIDROME_API_KEY:-}"
  local password="${NAVIDROME_PASSWORD:-}"
  local user="${NAVIDROME_USER:-}"
  base="${base%/}"
  key="${key//[[:space:]]/}"
  password="${password//[[:space:]]/}"

  if [[ -z "$base" ]]; then
    log "Navidrome notification skipped: NAVIDROME_BASE_URL is empty"
    report skipped "Navidrome base URL empty"
    return 0
  fi

  local response=''
  local -a curl_args=(--get --fail-with-body --silent --show-error --max-time 30)
  if [[ -n "$key" ]]; then
    log "requesting Navidrome full scan with API key"
    response="$(curl "${curl_args[@]}" \
      --data-urlencode "apiKey=$key" \
      --data-urlencode 'v=1.16.1' \
      --data-urlencode 'c=orpheus-ecosystem' \
      --data-urlencode 'f=json' \
      --data-urlencode 'fullScan=true' \
      "$base/rest/startScan.view")"
  elif [[ -n "$password" && -n "$user" ]]; then
    local salt token
    salt="$(python3 -c 'import secrets; print(secrets.token_hex(16))')"
    token="$(python3 - "$password" "$salt" <<'PY'
import hashlib, sys
print(hashlib.md5((sys.argv[1] + sys.argv[2]).encode()).hexdigest())
PY
)"
    log "requesting Navidrome full scan with Subsonic token for user $user"
    response="$(curl "${curl_args[@]}" \
      --data-urlencode "u=$user" \
      --data-urlencode "t=$token" \
      --data-urlencode "s=$salt" \
      --data-urlencode 'v=1.16.1' \
      --data-urlencode 'c=orpheus-ecosystem' \
      --data-urlencode 'f=json' \
      --data-urlencode 'fullScan=true' \
      "$base/rest/startScan.view")"
    unset password token salt
  else
    log "Navidrome notification skipped: no API key and no password configured; existing 5-minute scan remains the fallback"
    report skipped "no Navidrome credentials configured"
    return 0
  fi

  log "Navidrome scan response: ${response:0:200}"
  report ok "Navidrome full scan requested" "$(python3 -c 'import json,sys; print(json.dumps({"response": sys.argv[1][:200]}))' "$response")"
}

process_inbox() {
  take_lock
  load_secret "$SECRETS/acoustid.key"
  render_beets_configs

  local now
  now="$(date +%s)"
  local -a markers=() fresh=() sources=() valid_markers=()
  local m src age rel
  while IFS= read -r -d '' m; do
    age=$((now - $(stat -c %Y "$m")))
    if ((age < DEBOUNCE_SEC)); then
      fresh+=("$m")
    else
      markers+=("$m")
    fi
  done < <(find "$INBOX/ready" -maxdepth 1 -type f -name '*.marker' -print0 2>/dev/null | sort -z)

  if ((${#fresh[@]})); then
    log "debouncing ${#fresh[@]} fresh marker(s); they will be handled by a later trigger"
  fi
  if ((${#markers[@]} == 0)); then
    log "no ready markers to process"
    report ok "no ready markers"
    return 0
  fi

  for m in "${markers[@]}"; do
    src="$(head -n 1 "$m" || true)"
    # Older markers may contain Copyparty's container path.
    case "$src" in
      /inbox/*) src="$INBOX${src#/inbox}" ;;
    esac
    case "$src" in
      "$INBOX/staging/"*) ;;
      "$INBOX/incoming/"*)
        rel="${src#"$INBOX/incoming/"}"
        if [[ -z "$rel" || "$rel" == /* || "$rel" == *../* ]]; then
          log "ignoring marker with unsafe relative path: $m ($rel)"
          mv -- "$m" "$QUEUE/failed/$(basename "$m").invalid"
          continue
        fi
        ;;
      *)
        log "ignoring marker with invalid source: $m ($src)"
        mv -- "$m" "$QUEUE/failed/$(basename "$m").invalid"
        continue
        ;;
    esac
    if [[ ! -f "$src" ]]; then
      log "source no longer exists, discarding marker: $src"
      mv -- "$m" "$QUEUE/processed/$(basename "$m").gone"
      continue
    fi
    valid_markers+=("$m")
    sources+=("$src")
  done
  markers=("${valid_markers[@]}")

  if ((${#sources[@]} == 0)); then
    log "no valid sources after marker validation"
    return 0
  fi

  if ! files_stable "${sources[@]}"; then
    log "one or more uploads are still changing; leaving markers for retry"
    report deferred "upload files not stable"
    return 0
  fi

  local stamp staging rel dest p q seen
  local -a import_paths=() staged=() staged_by_marker=() unique_paths=()
  stamp="$(date +%Y%m%dT%H%M%S)-$$"
  staging="$INBOX/staging/$stamp"

  for i in "${!sources[@]}"; do
    src="${sources[i]}"
    if [[ "$src" == "$INBOX/staging/"* ]]; then
      import_paths+=("${src%/*}")
      staged_by_marker+=("$src")
      continue
    fi
    mkdir -p "$staging"
    rel="${src#"$INBOX/incoming/"}"
    dest="$staging/$rel"
    if [[ -e "$dest" ]]; then
      log "staging destination already exists: $dest; aborting batch"
      report failed "staging destination exists"
      return 1
    fi
    mkdir -p "$(dirname "$dest")"
    mv -- "$src" "$dest"
    staged+=("$dest")
    staged_by_marker+=("$dest")
    import_paths+=("$staging")
  done

  for p in "${import_paths[@]}"; do
    seen=0
    for q in "${unique_paths[@]}"; do [[ "$q" == "$p" ]] && seen=1; done
    ((seen)) || unique_paths+=("$p")
  done

  log "importing ${#staged[@]} new file(s) from ${#unique_paths[@]} path(s)"
  local import_rc=0 fallback_used=0 skipped=0
  local -a leftovers=()
  BEET_TIMEOUT="$IMPORT_TIMEOUT_SEC" beet_run rw -c /config/inbox.yaml import -q -i -l /data/inbox-import.log "${unique_paths[@]}" || import_rc=$?
  collect_files leftovers "${unique_paths[@]}"
  if ((import_rc != 0 || ${#leftovers[@]} > 0)); then
    log "autotagged import skipped/failed (rc=$import_rc, leftovers=${#leftovers[@]}); importing as-is"
    import_rc=0
    BEET_TIMEOUT="$IMPORT_TIMEOUT_SEC" beet_run rw -c /config/inbox.yaml import -A -q -i -l /data/inbox-import.log "${unique_paths[@]}" || import_rc=$?
    collect_files leftovers "${unique_paths[@]}"
    fallback_used=1
  fi
  if ((import_rc == 0)); then
    if ((${#leftovers[@]})); then
      skipped=${#leftovers[@]}
      local failed_dir="$INBOX/failed/$stamp"
      mkdir -p "$failed_dir"
      for f in "${leftovers[@]}"; do
        mv -f -- "$f" "$failed_dir/$(basename "$f")"
      done
      log "beets skipped $skipped file(s); moved to $failed_dir"
    fi
    move_markers "$QUEUE/processed" "${markers[@]}"
    for m in "${markers[@]}"; do rm -f -- "$RETRIES/$(basename "$m").attempts"; done
    find "$INBOX/staging" -depth -type d -empty -delete 2>/dev/null || true
    log "inbox import succeeded${fallback_used:+ (as-is fallback)}"
    report "$([[ $fallback_used -eq 1 || $skipped -gt 0 ]] && printf deferred || printf ok)" \
      "inbox import succeeded${fallback_used:+ without autotag}" \
      "$(python3 -c 'import json,sys; print(json.dumps({"staged": sys.argv[3:], "fallback": sys.argv[1], "skipped": sys.argv[2]}))' "$fallback_used" "$skipped" "${staged[@]}")"
    notify_navidrome
  else
    local -a exhausted=()
    for i in "${!markers[@]}"; do
      m="${markers[i]}"
      local attempt_file="$RETRIES/$(basename "$m").attempts"
      local attempt=0
      [[ -f "$attempt_file" ]] && attempt="$(cat "$attempt_file")"
      attempt=$((attempt + 1))
      printf '%s\n' "$attempt" >"$attempt_file"
      if ((attempt >= MAX_RETRY)); then
        exhausted+=("$m")
      else
        # Point the marker at the staged copy so the next retry can find it.
        printf '%s\n' "${staged_by_marker[i]}" >"$m.tmp"
        mv -f -- "$m.tmp" "$m"
      fi
    done
    if ((${#exhausted[@]})); then
      move_markers "$QUEUE/failed" "${exhausted[@]}"
      for m in "${exhausted[@]}"; do rm -f -- "$RETRIES/$(basename "$m").attempts"; done
      log "inbox import exhausted retries; markers moved to failed; staged files kept"
      report failed "inbox import exhausted retries" "$(python3 -c 'import json,sys; print(json.dumps({"attempts": sys.argv[1]}))' "$MAX_RETRY")"
    else
      log "inbox import FAILED; markers kept for retry; staged files kept"
      report failed "inbox import failed; retry scheduled"
    fi
    return 1
  fi
}

initial_import() {
  take_lock
  load_secret "$SECRETS/acoustid.key"
  render_beets_configs
  local dry_run="${1:-}"
  log "starting read-only beets scan of existing Library"
  if [[ "$dry_run" == "--dry-run" ]]; then
    beet_run ro -c /config/legacy.yaml --plugins= import --pretend /library
  else
    beet_run ro -c /config/legacy.yaml --plugins= import -A -C -M -W -q -i -l /data/legacy-import.log /library
  fi
  log "read-only beets scan finished"
  report ok "read-only library scan finished" "$(python3 -c 'import json,sys; print(json.dumps({"dry_run": sys.argv[1] == "--dry-run"}))' "$dry_run")"
}

sync_tags() {
  take_lock
  load_secret "$SECRETS/acoustid.key"
  render_beets_configs
  log "syncing on-disk Library tags into beets DB (no file writes)"
  beet_run ro -c /config/legacy.yaml --plugins= update -M
  log "beets DB tag sync finished"
  report ok "beets DB tag sync finished"
  notify_navidrome
}

status() {
  printf '== systemd units ==\n'
  systemctl --user list-units --all --no-pager --plain 2>/dev/null | grep -E 'orpheus-ecosystem' || true
  printf '\n== containers ==\n'
  podman ps -a --filter 'name=orpheus-ecosystem' --format '{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}' || true
  printf '\n== queue counts ==\n'
  printf 'ready markers: %s\n' "$(find "$INBOX/ready" -maxdepth 1 -type f -name '*.marker' 2>/dev/null | wc -l)"
  printf 'processed: %s\n' "$(find "$QUEUE/processed" -maxdepth 1 -type f 2>/dev/null | wc -l)"
  printf 'failed: %s\n' "$(find "$QUEUE/failed" -maxdepth 1 -type f 2>/dev/null | wc -l)"
  printf '\n== recent log ==\n'
  tail -n 20 "$LOG_FILE" 2>/dev/null || true
}

case "$ACTION" in
  process-inbox) process_inbox ;;
  initial-import) initial_import "${2:-}" ;;
  sync-tags) sync_tags ;;
  notify-navidrome) notify_navidrome ;;
  status) status ;;
  *)
    printf 'usage: %s {process-inbox|initial-import [--dry-run]|sync-tags|notify-navidrome|status}\n' "$0" >&2
    exit 2
    ;;
esac
