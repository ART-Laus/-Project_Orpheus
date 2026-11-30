#!/bin/sh
# Called by Copyparty's xau hook after an upload completes.
# Copyparty passes the container-side destination as the final argument.
set -eu

src=""
for arg in "$@"; do
  src="$arg"
done

[ -n "$src" ] || exit 0
case "$src" in
  *.part|*.PART|*.tmp|*.TMP|.*) exit 0 ;;
esac

# The automation runs on the host, so translate Copyparty's container path.
case "$src" in
  /inbox/*) src="/mnt/Юркин-1ТА/Inbox${src#/inbox}" ;;
esac

mkdir -p /inbox/ready
base=$(basename "$src")
safe=$(printf '%s' "$base" | tr -c 'A-Za-z0-9._-' '_')
marker="/inbox/ready/$(date +%s)-$$-${safe}.marker"
printf '%s\n' "$src" > "$marker"
printf '%s marker created: %s -> %s\n' "$(date -Is)" "$marker" "$src" >> /data/ready-hook.log 2>/dev/null || true
