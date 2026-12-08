# home/features/desktop/orpheus/photos.nix — Project Orpheus Photos (Immich)
# Не зависит от музыкальной подсистемы. Использует нативный Podman pod,
# а не docker-compose, так как официальный compose Immich v3 требует docker compose v2.
{ config, pkgs, lib, ... }:
let
  homeDir = config.home.homeDirectory;
  base = "${homeDir}/Orpheus/Photos";
  cfgDir = "${homeDir}/.config/orpheus/photos";
  dbPasswordFile = "${cfgDir}/secrets/db_password";

  podman = "${pkgs.podman}/bin/podman";

  postgresImage = "ghcr.io/immich-app/postgres:14-vectorchord0.4.3-pgvectors0.2.0@sha256:bcf63357191b76a916ae5eb93464d65c07511da41e3bf7a8416db519b40b1c23";
  valkeyImage = "docker.io/valkey/valkey:9@sha256:3add1a336a920ea54770a001ab6feb3da5fceea96a40373a3a2cd469b815f0b7";
  serverImage = "ghcr.io/immich-app/immich-server:v3";

  immichConfig = {
    backup.database = {
      enabled = true;
      cronExpression = "0 02 * * *";
      keepLastAmount = 14;
    };
    machineLearning = {
      enabled = false;
      # Immich требует минимум один URL даже при отключенном ML.
      # Контейнер ML не запускается, поэтому адрес используется только как валидное значение.
      urls = [ "http://immich-machine-learning:3003" ];
    };
    map.enabled = false;
    newVersionCheck.enabled = false;
    reverseGeocoding.enabled = false;
    storageTemplate = {
      enabled = true;
      hashVerificationEnabled = true;
      template = "{{y}}/{{MM}}/{{filename}}";
    };
    trash = {
      enabled = true;
      days = 30;
    };
    user.deleteDelay = 7;
  };

  startScript = pkgs.writeShellScript "orpheus-photos-start" ''
    set -euo pipefail

    POD=orpheus-photos
    DB=orpheus-photos-db
    CACHE=orpheus-photos-valkey
    SERVER=orpheus-photos-server

    BASE="$HOME/Orpheus/Photos"
    CFG="$HOME/.config/orpheus/photos"

    mkdir -p "$BASE/Originals/library" \
             "$BASE/Originals/upload" \
             "$BASE/Originals/profile" \
             "$BASE/Originals/backups" \
             "$BASE/Database" \
             "$BASE/Thumbnails" \
             "$BASE/Cache/encoded-video" \
             "$BASE/Cache/models" \
             "$BASE/Logs" \
             "$CFG/secrets"

    if ! ${podman} pod exists "$POD"; then
      ${podman} pod create --name "$POD" --infra-name "''${POD}-infra" -p 0.0.0.0:2283:2283
    fi
    ${podman} pod start "$POD" >/dev/null 2>&1 || true

    ensure_running() {
      local name="$1"
      if [ "$(${podman} inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" = "true" ]; then
        return 0
      fi
      ${podman} start "$name"
    }

    secret="''${CREDENTIALS_DIRECTORY}/immich-db"
    if [ ! -r "$secret" ]; then
      echo "orpheus-photos: credential file is missing or unreadable" >&2
      exit 1
    fi

    if ! ${podman} container exists "$DB"; then
      ${podman} run -d --name "$DB" --pod "$POD" --restart unless-stopped --pull=never \
        --shm-size=128mb \
        -e POSTGRES_USER=postgres \
        -e POSTGRES_PASSWORD_FILE=/run/secrets/db_password \
        -e POSTGRES_DB=immich \
        -e POSTGRES_INITDB_ARGS=--data-checksums \
        -e DB_STORAGE_TYPE=SSD \
        --mount type=bind,src="$secret",dst=/run/secrets/db_password,ro \
        -v "$BASE/Database:/var/lib/postgresql/data" \
        ${postgresImage}
    fi
    ensure_running "$DB"

    for _ in $(seq 1 60); do
      if ${podman} exec "$DB" pg_isready -U postgres -d immich >/dev/null 2>&1; then
        break
      fi
      sleep 1
    done
    ${podman} exec "$DB" pg_isready -U postgres -d immich >/dev/null

    if ! ${podman} container exists "$CACHE"; then
      ${podman} run -d --name "$CACHE" --pod "$POD" --restart unless-stopped --pull=never \
        ${valkeyImage}
    fi
    ensure_running "$CACHE"

    if ! ${podman} container exists "$SERVER"; then
      ${podman} run -d --name "$SERVER" --pod "$POD" --restart unless-stopped --pull=never \
        -e DB_HOSTNAME=127.0.0.1 \
        -e DB_PORT=5432 \
        -e DB_USERNAME=postgres \
        -e DB_PASSWORD_FILE=/run/secrets/db_password \
        -e DB_DATABASE_NAME=immich \
        -e DB_SKIP_MIGRATIONS=false \
        -e REDIS_HOSTNAME=127.0.0.1 \
        -e REDIS_PORT=6379 \
        -e TZ=Asia/Yekaterinburg \
        -e IMMICH_LOG_LEVEL=log \
        -e IMMICH_CONFIG_FILE=/config/immich-config.json \
        --mount type=bind,src="$secret",dst=/run/secrets/db_password,ro \
        -v "$BASE/Originals:/data" \
        -v "$BASE/Thumbnails:/data/thumbs" \
        -v "$BASE/Cache/encoded-video:/data/encoded-video" \
        -v "$CFG/immich-config.json:/config/immich-config.json:ro" \
        -v /etc/localtime:/etc/localtime:ro \
        ${serverImage}
    fi
    ensure_running "$SERVER"

    ${podman} pod ps --filter name="$POD" --format '{{.Name}} {{.Status}}'
  '';

  stopScript = pkgs.writeShellScript "orpheus-photos-stop" ''
    set -u
    POD=orpheus-photos
    ${podman} stop orpheus-photos-server >/dev/null 2>&1 || true
    ${podman} stop orpheus-photos-valkey >/dev/null 2>&1 || true
    ${podman} stop orpheus-photos-db >/dev/null 2>&1 || true
    ${podman} pod rm -f "$POD" >/dev/null 2>&1 || true
  '';

  statusScript = pkgs.writeShellScript "orpheus-photos-status" ''
    set -u
    POD=orpheus-photos
    BASE="$HOME/Orpheus/Photos"
    LOG="$BASE/Logs/status.log"
    mkdir -p "$BASE/Logs"

    {
      echo "=== $(date -Is) ==="
      ${podman} pod ps --filter name="$POD" --format 'pod: {{.Status}}'
      ${podman} ps -a --filter pod="$POD" --format '{{.Names}}: {{.Status}}'
      ${pkgs.coreutils}/bin/df -h "$BASE" | tail -1
      code=$(${pkgs.curl}/bin/curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:2283/ || true)
      echo "http_status: $code"
      if [ "$code" != "200" ]; then
        echo "WARN: Immich HTTP endpoint is not answering with 200"
      fi
      if ! ${podman} pod exists "$POD"; then
        echo "WARN: pod $POD does not exist"
      fi
      use=$(${pkgs.coreutils}/bin/df -P "$BASE" | tail -1 | awk '{print $5}' | tr -d '%')
      if [ -n "$use" ] && [ "$use" -ge 85 ]; then
        echo "WARN: photo partition usage is $use%"
      fi

      assets=$(${podman} exec orpheus-photos-db psql -U postgres -d immich -tAc 'select count(*) from asset;' 2>/dev/null || echo n/a)
      photos=$(${podman} exec orpheus-photos-db psql -U postgres -d immich -tAc "select count(*) from asset where type='IMAGE';" 2>/dev/null || echo n/a)
      videos=$(${podman} exec orpheus-photos-db psql -U postgres -d immich -tAc "select count(*) from asset where type='VIDEO';" 2>/dev/null || echo n/a)
      last=$(${podman} exec orpheus-photos-db psql -U postgres -d immich -tAc 'select max("createdAt") from asset;' 2>/dev/null || echo n/a)
      orig_bytes=$(${pkgs.findutils}/bin/find "$BASE/Originals/library" -type f ! -name '.immich' -printf '%s\n' 2>/dev/null | ${pkgs.gawk}/bin/awk '{s+=$1} END {print s+0}')
      echo "assets_total: ''${assets}  (photos: ''${photos}, videos: ''${videos})"
      echo "originals_bytes: ''${orig_bytes}"
      echo "last_upload: ''${last}"

      dumps=$(${pkgs.findutils}/bin/find "$BASE/Originals/backups" -type f 2>/dev/null | ${pkgs.coreutils}/bin/wc -l || true)
      echo "immich_db_dumps: ''${dumps}  (встроенные дампы БД, НЕ копия оригиналов)"

      errs=$(${podman} logs --tail 300 orpheus-photos-server 2>&1 | ${pkgs.gnugrep}/bin/grep -E 'ERROR|FATAL|Error:|Invalid system config|api worker exited|Unhandled' | ${pkgs.coreutils}/bin/tail -5 || true)
      if [ -n "$errs" ]; then
        echo "recent_errors:"
        echo "$errs"
      fi
    } >> "$LOG" 2>&1
  '';
in
{
  home.file.".config/orpheus/photos/immich-config.json".text =
    builtins.toJSON immichConfig;

  systemd.user.services.orpheus-photos = {
    Unit = {
      Description = "Project Orpheus Photo Archive (Immich)";
      After = [ "network-online.target" ];
      Wants = [ "network-online.target" ];
    };
    Service = {
      Type = "oneshot";
      RemainAfterExit = true;
      TimeoutStartSec = 600;
      LoadCredential = [ "immich-db:${dbPasswordFile}" ];
      ExecStart = "${startScript}";
      ExecStop = "${stopScript}";
    };
    Install = {
      WantedBy = [ "default.target" ];
    };
  };

  systemd.user.services.orpheus-photos-status = {
    Unit = {
      Description = "Project Orpheus Photo Archive status check";
    };
    Service = {
      Type = "oneshot";
      ExecStart = "${statusScript}";
    };
  };

  systemd.user.timers.orpheus-photos-status = {
    Unit = {
      Description = "Daily status check for Orpheus Photos";
    };
    Timer = {
      OnBootSec = "5min";
      OnCalendar = "*-*-* 03:00:00";
      Persistent = true;
      Unit = "orpheus-photos-status.service";
    };
    Install = {
      WantedBy = [ "timers.target" ];
    };
  };

  home.file.".config/orpheus/photos/README".text = ''
    Orpheus Photos — Immich на NixOS newbox
    =======================================

    Адрес: http://100.92.254.7:2283  (или http://newbox.tail5d0ceb.ts.net через MagicDNS, если включён)
    Pod: orpheus-photos
    Контейнеры: orpheus-photos-db, orpheus-photos-valkey, orpheus-photos-server

    Каталоги:
      ~/Orpheus/Photos/Originals   — оригиналы и metadata (внутри: library, upload, profile, backups)
      ~/Orpheus/Photos/Thumbnails  — миниатюры (/data/thumbs)
      ~/Orpheus/Photos/Cache       — перекодированное видео и кэш моделей
      ~/Orpheus/Photos/Database    — PostgreSQL (только на NVMe); каталог 700 и принадлежит
                                    внутреннему uid PostgreSQL в user namespace Podman — не трогать напрямую
      ~/Orpheus/Photos/Logs        — логи диагностики (pod/контейнеры, диск, HTTP, счётчики,
                                    последняя загрузка, дампы БД, последние ошибки)
      ~/.config/orpheus/photos     — конфиг Immich и секреты

    ВАЖНО: отдельное резервное копирование пока НЕ включено. По решению пользователя
    сначала выполняется загрузка и сверка, бэкап будет добавлен позже.
    Встроенные дампы БД Immich создаются в Originals/backups (раз в сутки, keep 14)
    и НЕ являются копией фотографий. Критерий отдельного бэкапа остаётся НЕВЫПОЛНЕННЫМ.
    ПОКА НЕТ БЭКАПА НЕ УДАЛЯЙТЕ локальные оригиналы: после Free Up Space каждый файл
    будет существовать только в одном экземпляре на этом NVMe.

    Storage Template включён: {{y}}/{{MM}}/{{filename}}
    Даты берутся из EXIF/времени съёмки и отображаются в часовом поясе сервера Asia/Yekaterinburg.
    Файлы внутри Originals не редактировать вручную — только через Immich.

    Управление:
      systemctl --user status orpheus-photos
      systemctl --user restart orpheus-photos
      systemctl --user status orpheus-photos-status.timer
      tail -f ~/Orpheus/Photos/Logs/status.log

    Обновление Immich:
      1) обновить приложения на телефонах ДО обновления сервера;
      2) podman pull ghcr.io/immich-app/immich-server:v3
         podman pull ghcr.io/immich-app/postgres:14-vectorchord0.4.3-pgvectors0.2.0@sha256:bcf63357191b76a916ae5eb93464d65c07511da41e3bf7a8416db519b40b1c23
         podman pull docker.io/valkey/valkey:9@sha256:3add1a336a920ea54770a001ab6feb3da5fceea96a40373a3a2cd469b815f0b7
      3) systemctl --user restart orpheus-photos   (скрипт пересоздаст только отсутствующие контейнеры;
         для принудительного обновления удалить контейнеры пода вручную)

    Секрет БД: ~/.config/orpheus/photos/secrets/db_password (режим 600).
    Передаётся через systemd LoadCredential и монтируется в контейнеры как /run/secrets/db_password.
    Пароль не хранится в конфиге Nix.

    Android (телефон m32) — режим «всё хранится на сервере/диске»:
      1) Зайти на http://100.92.254.7:2283 и создать учётку администратора.
      2) Установить официальное приложение Immich (F-Droid / Google Play / GitHub Releases).
      3) Server URL: http://100.92.254.7:2283
      4) Backup → выбрать ВСЕ альбомы (All) → Enable Backup. По умолчанию только Wi-Fi.
      5) Включить Backup album synchronization: альбомы телефона появятся на сервере.
         Для уже загруженных файлов нажать Reorganize into album.
      6) Apps → Immich → Battery → Unrestricted; мобильную сеть — только при необходимости.
      7) В Settings → Photo Grid включить Show storage indicator on asset tiles:
         значок облака означает, что файл уже на сервере.
      8) СВЕРКА перед удалением: дождаться окончания загрузки и выполнить на сервере
         tail ~/Orpheus/Photos/Logs/status.log
         Сравнить assets_total / assets_photos / assets_videos / originals_bytes / last_upload
         с количеством и объёмом медиа на телефоне. В приложении не должно остаться
         плиток без значка облака.
      9) Только ПОСЛЕ сверки: Backup → Free Up Space → Scan & Review → подтвердить удаление.
         Immich удалит только уже загруженные файлы, не находящиеся в корзине Immich,
         и переместит их в системную корзину Android. НЕ чистить галерею вручную!
     10) В Free Up Space → Keep albums оставить WhatsApp (и избранное), иначе медиа
         в чатах станут размытыми или пропадут. Затем опустошить корзину Android вручную.
     11) Загрузка возобновляется после прерывания, дубли пропускаются по checksum.
         Удаление на телефоне НЕ удаляет файлы на сервере (trash 30 дней).

    Удалённый доступ: тот же адрес http://100.92.254.7:2283 работает при включённом Tailscale
    и вне дома. Публичные порты маршрутизатора и Funnel НЕ используются.

    Важно: это plain HTTP внутри tailnet/LAN, без TLS. Проверки TLS не отключались —
    шифрование просто не используется. Immich не открыт в публичный интернет.
    Порт слушает 0.0.0.0:2283; NixOS firewall доверяет только tailscale0, поэтому
    для доступа обычных LAN-устройств нужно добавить networking.firewall.allowedTCPPorts = [ 2283 ]
    в системной конфигурации (nixos-rebuild с sudo). Проверено с самого сервера: 200.

    Типичные проблемы:
      - сервис не стартует: systemctl --user status orpheus-photos; journalctl --user -u orpheus-photos
      - 503/501 от Immich: подождать миграцию БД при первом запуске, проверить podman logs orpheus-photos-server
      - нет загрузки с телефона: проверить tailscale status на телефоне и Servers URL в приложении
      - мало места: tail ~/Orpheus/Photos/Logs/status.log
  '';
}
