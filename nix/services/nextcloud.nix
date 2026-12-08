# home/features/desktop/orpheus/nextcloud.nix — Project Orpheus Nextcloud (files only)
#
# Отдельный rootless-Podman стек: web-приложение, PostgreSQL, Valkey и cron.
# Стек не имеет доступа к каталогам Immich и Navidrome. Наружу порт не
# публикуется: Caddy в сети orpheus-ecosystem проксирует nextcloud:80 по
# пути /nextcloud/ (см. routes/05-nextcloud.caddy).
{ config, pkgs, lib, ... }:
let
  homeDir = config.home.homeDirectory;
  base = "${homeDir}/Orpheus/Nextcloud";
  cfgDir = "${homeDir}/.config/orpheus/nextcloud";
  dbPasswordFile = "${cfgDir}/secrets/db_password";
  redisPasswordFile = "${cfgDir}/secrets/redis_password";
  adminPasswordFile = "${cfgDir}/secrets/admin_password";

  podman = "${pkgs.podman}/bin/podman";

  # Клиент не должен стартовать раньше, чем KeePassXC разблокирует
  # org.freedesktop.secrets: иначе он не прочитает пароль приложения и уйдёт
  # в браузерную реавторизацию. KeePassXC регистрирует сервис сразу, поэтому
  # проверяем не только имя, но и Locked=false у default-коллекции.
  waitForKeyring = pkgs.writeShellScript "nextcloud-wait-keyring" ''
    set -u
    busctl="${pkgs.systemd}/bin/busctl"
    while :; do
      if "$busctl" --user status org.freedesktop.secrets >/dev/null 2>&1; then
        alias_out="$("$busctl" --user call org.freedesktop.secrets /org/freedesktop/secrets \
          org.freedesktop.Secret.Service ReadAlias s default 2>/dev/null || true)"
        coll="''${alias_out#o \"}"
        coll="''${coll%\"}"
        if [ -n "$coll" ]; then
          locked="$("$busctl" --user get-property org.freedesktop.secrets "$coll" \
            org.freedesktop.Secret.Collection Locked 2>/dev/null \
            | ${pkgs.gawk}/bin/awk '{print $2}' || true)"
          if [ "$locked" = "false" ]; then
            exit 0
          fi
        fi
      fi
      ${pkgs.coreutils}/bin/sleep 2
    done
  '';

  # Тег и digest зафиксированы: обновление только осознанно, см. README.
  nextcloudImage = "docker.io/library/nextcloud:35.0.3-apache@sha256:a46ea519c0e1f9ea7d45b9584b012055c0ff8ca5756cd18cebb3d417ee660db7";
  postgresImage = "docker.io/library/postgres:17-alpine@sha256:e80acae3f1109e8e4533618b594918936f2858c63afc7204c4773148a673add8";
  valkeyImage = "docker.io/valkey/valkey:9-alpine@sha256:f43ada56cecf81681fce946efeeab0e9a4105a807e6cb63ca4428b280e582e9d";

  startScript = pkgs.writeShellScript "orpheus-nextcloud-start" ''
    set -euo pipefail

    POD=orpheus-nextcloud
    DB=orpheus-nextcloud-db
    CACHE=orpheus-nextcloud-cache
    APP=orpheus-nextcloud-app
    CRON=orpheus-nextcloud-cron

    BASE="$HOME/Orpheus/Nextcloud"
    CFG="$HOME/.config/orpheus/nextcloud"

    mkdir -p "$BASE/data" "$BASE/config" "$BASE/custom_apps" \
             "$BASE/db" "$BASE/cache" "$BASE/logs"
    chmod 0750 "$BASE"
    chmod 0770 "$BASE/data" "$BASE/config" "$BASE/custom_apps"
    chmod 0700 "$BASE/db" "$BASE/cache"
    chmod 0750 "$BASE/logs"

    for f in db_password redis_password admin_password; do
      if [ ! -r "$CREDENTIALS_DIRECTORY/$f" ]; then
        echo "orpheus-nextcloud: missing credential $f" >&2
        exit 1
      fi
    done
    REDIS_PASS="$(cat "$CREDENTIALS_DIRECTORY/redis_password")"

    # Хэш самого скрипта запуска: любое изменение спецификации контейнеров
    # (образ, env, монтирование) пересоздаёт стек, а обычный stop/start —
    # нет. Это даёт декларативность без минутного простоя на каждый рестарт.
    SPEC_FILE="$BASE/.stack-spec"
    SPEC_HASH="$(${pkgs.coreutils}/bin/sha256sum "$0" | ${pkgs.coreutils}/bin/cut -d' ' -f1)"

    recreate=0
    if ! ${podman} pod exists "$POD"; then
      recreate=1
    elif [ ! -f "$SPEC_FILE" ] || [ "$(cat "$SPEC_FILE")" != "$SPEC_HASH" ]; then
      recreate=1
    elif ! ${podman} container exists "$DB" || ! ${podman} container exists "$CACHE" \
      || ! ${podman} container exists "$APP" || ! ${podman} container exists "$CRON"; then
      recreate=1
    fi
    if [ "$recreate" = 1 ]; then
      # Собираем анонимные тома контейнеров (единственный — копия кода
      # /var/www/html из образа), чтобы не копить мусор при пересоздании.
      vols=""
      if ${podman} pod exists "$POD"; then
        vols="$(${podman} ps -a --filter pod="$POD" --format '{{.Names}}' | while read -r c; do
          ${podman} inspect "$c" --format '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}}{{"\n"}}{{end}}{{end}}' 2>/dev/null || true
        done | sort -u)"
        ${podman} pod rm -f "$POD" >/dev/null 2>&1 || true
      fi
      for v in $vols; do
        ${podman} volume rm "$v" >/dev/null 2>&1 || true
      done
      ${podman} pod create --name "$POD" --infra-name "''${POD}-infra" \
        --userns=keep-id:uid=33,gid=33 \
        --network orpheus-ecosystem --network-alias nextcloud
    fi

    ${podman} pod start "$POD" >/dev/null 2>&1 || true

    ensure_running() {
      local name="$1"
      if [ "$(${podman} inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" = "true" ]; then
        return 0
      fi
      ${podman} start "$name"
    }

    # PostgreSQL: отдельный инстанс, не общая БД с Immich.
    if ! ${podman} container exists "$DB"; then
      ${podman} run -d --name "$DB" --pod "$POD" --restart unless-stopped --pull=never \
        --log-driver journald --shm-size=256mb \
        --health-cmd "pg_isready -U nextcloud -d nextcloud" \
        --health-interval 30s --health-timeout 5s --health-retries 3 --health-start-period 60s \
        -e POSTGRES_DB=nextcloud \
        -e POSTGRES_USER=nextcloud \
        -e POSTGRES_PASSWORD_FILE=/run/secrets/db_password \
        -e POSTGRES_INITDB_ARGS=--data-checksums \
        --mount type=bind,src="$CREDENTIALS_DIRECTORY/db_password",dst=/run/secrets/db_password,ro \
        -v "$BASE/db:/var/lib/postgresql/data" \
        ${postgresImage} postgres -c shared_buffers=256MB -c max_connections=100
    fi
    ensure_running "$DB"

    for _ in $(seq 1 90); do
      ${podman} exec "$DB" pg_isready -U nextcloud -d nextcloud >/dev/null 2>&1 && break
      sleep 1
    done
    ${podman} exec "$DB" pg_isready -U nextcloud -d nextcloud >/dev/null

    # Valkey: кэш, PHP-сессии и файловые блокировки.
    if ! ${podman} container exists "$CACHE"; then
      ${podman} run -d --name "$CACHE" --pod "$POD" --restart unless-stopped --pull=never \
        --log-driver journald \
        --health-cmd "valkey-cli --no-auth-warning -a '$REDIS_PASS' ping || exit 1" \
        --health-interval 30s --health-timeout 5s --health-retries 3 --health-start-period 30s \
        -v "$BASE/cache:/data" \
        ${valkeyImage} valkey-server --save "" --appendonly no \
          --maxmemory 256mb --maxmemory-policy noeviction \
          --requirepass "$REDIS_PASS"
    fi
    ensure_running "$CACHE"

    for _ in $(seq 1 30); do
      ${podman} exec "$CACHE" valkey-cli --no-auth-warning -a "$REDIS_PASS" ping >/dev/null 2>&1 && break
      sleep 1
    done
    ${podman} exec "$CACHE" valkey-cli --no-auth-warning -a "$REDIS_PASS" ping >/dev/null

    # Nextcloud app. keep-id в pod делает uid 33 (www-data) владельцем
    # каталогов на хосте; --user 0:0 нужен entrypoint для записи в /usr/local/etc.
    if ! ${podman} container exists "$APP"; then
      ${podman} run -d --name "$APP" --pod "$POD" --restart unless-stopped --pull=never \
        --log-driver journald --user 0:0 --cap-add=NET_BIND_SERVICE \
        --health-cmd "curl -fsS http://127.0.0.1/status.php || exit 1" \
        --health-interval 30s --health-timeout 5s --health-retries 3 --health-start-period 180s \
        -e POSTGRES_HOST=127.0.0.1 \
        -e POSTGRES_DB=nextcloud \
        -e POSTGRES_USER=nextcloud \
        -e POSTGRES_PASSWORD_FILE=/run/secrets/db_password \
        -e REDIS_HOST=127.0.0.1 \
        -e REDIS_HOST_PASSWORD="$REDIS_PASS" \
        -e NEXTCLOUD_ADMIN_USER=artlaus \
        -e NEXTCLOUD_ADMIN_PASSWORD_FILE=/run/secrets/admin_password \
        -e NEXTCLOUD_TRUSTED_DOMAINS=orpheus.tail5d0ceb.ts.net \
        -e OVERWRITEPROTOCOL=https \
        -e OVERWRITEHOST=orpheus.tail5d0ceb.ts.net \
        -e OVERWRITECLIURL=https://orpheus.tail5d0ceb.ts.net/nextcloud \
        -e OVERWRITEWEBROOT=/nextcloud \
        -e TRUSTED_PROXIES=10.89.50.0/24 \
        -e NEXTCLOUD_INIT_HTACCESS=true \
        -e PHP_MEMORY_LIMIT=512M \
        -e PHP_UPLOAD_LIMIT=16G \
        -e APACHE_BODY_LIMIT=0 \
        -e PHP_OPCACHE_MEMORY_CONSUMPTION=128 \
        -e TZ=Asia/Yekaterinburg \
        --mount type=bind,src="$CREDENTIALS_DIRECTORY/db_password",dst=/run/secrets/db_password,ro \
        --mount type=bind,src="$CREDENTIALS_DIRECTORY/admin_password",dst=/run/secrets/admin_password,ro \
        -v "$BASE/data:/var/www/html/data" \
        -v "$BASE/config:/var/www/html/config" \
        -v "$BASE/custom_apps:/var/www/html/custom_apps" \
        ${nextcloudImage}
    fi
    ensure_running "$APP"

    for _ in $(seq 1 180); do
      if ${podman} exec "$APP" curl -fsS --max-time 3 http://127.0.0.1/status.php >/dev/null 2>&1; then
        break
      fi
      sleep 2
    done
    if ! ${podman} exec "$APP" curl -fsS --max-time 5 http://127.0.0.1/status.php >/dev/null; then
      echo "orpheus-nextcloud: app did not become ready" >&2
      ${podman} logs --tail 40 "$APP" >&2 || true
      exit 1
    fi

    # У свежего пользователя каталога files_trashbin ещё нет, и фоновая
    # задача ExpireTrash один раз пишет NotFound в лог. Создаём каталоги
    # после инициализации пользователя, чтобы не мешать установке skeleton.
    if [ -d "$BASE/data/artlaus" ]; then
      mkdir -p "$BASE/data/artlaus/files_trashbin"/{files,versions,keys}
      chmod 0750 "$BASE/data/artlaus/files_trashbin" \
                 "$BASE/data/artlaus/files_trashbin"/{files,versions,keys}
    fi

    # Фоновые задачи: отдельный контейнер, режим cron (не AJAX).
    # Образ объявляет VOLUME /var/www/html; у app там лежит распакованный код,
    # а у cron был бы пустой том, и cron.php не находился бы. Поэтому cron
    # монтирует тот же том кода, что и app (data/config/custom_apps — отдельно).
    HTML_VOL="$(${podman} inspect "$APP" --format '{{range .Mounts}}{{if eq .Destination "/var/www/html"}}{{.Name}}{{end}}{{end}}')"
    if [ -z "$HTML_VOL" ]; then
      echo "orpheus-nextcloud: app has no /var/www/html volume" >&2
      exit 1
    fi
    if ! ${podman} container exists "$CRON"; then
      ${podman} run -d --name "$CRON" --pod "$POD" --restart unless-stopped --pull=never \
        --log-driver journald --user 0:0 --stop-signal SIGTERM \
        -e REDIS_HOST=127.0.0.1 \
        -e REDIS_HOST_PASSWORD="$REDIS_PASS" \
        -e TZ=Asia/Yekaterinburg \
        -v "$HTML_VOL:/var/www/html" \
        -v "$BASE/data:/var/www/html/data" \
        -v "$BASE/config:/var/www/html/config" \
        -v "$BASE/custom_apps:/var/www/html/custom_apps" \
        --entrypoint /cron.sh \
        ${nextcloudImage}
    fi
    ensure_running "$CRON"

    echo "$SPEC_HASH" > "$SPEC_FILE"
    ${podman} pod ps --filter name="$POD" --format 'pod: {{.Status}}'
  '';

  stopScript = pkgs.writeShellScript "orpheus-nextcloud-stop" ''
    set -u
    POD=orpheus-nextcloud
    # Контейнеры сохраняются: следующий start поднимает их за секунды.
    # Для полного удаления стека: systemctl --user stop, затем
    # podman pod rm -f --volumes orpheus-nextcloud
    # cron — busybox crond как PID 1: SIGTERM он игнорирует, поэтому ждём
    # всего 5 с и не тратим полминуты на каждый stop. Состояния у него нет.
    ${podman} stop --signal SIGTERM -t 5 orpheus-nextcloud-cron >/dev/null 2>&1 || true
    ${podman} stop -t 30 orpheus-nextcloud-app >/dev/null 2>&1 || true
    ${podman} stop --signal SIGTERM -t 30 orpheus-nextcloud-cache >/dev/null 2>&1 || true
    ${podman} stop --signal SIGTERM -t 60 orpheus-nextcloud-db >/dev/null 2>&1 || true
    ${podman} pod stop -t 5 "$POD" >/dev/null 2>&1 || true
  '';

  statusScript = pkgs.writeShellScript "orpheus-nextcloud-status" ''
    set -u
    POD=orpheus-nextcloud
    APP=orpheus-nextcloud-app
    BASE="$HOME/Orpheus/Nextcloud"
    LOG="$BASE/logs/status.log"
    mkdir -p "$BASE/logs"

    {
      echo "=== $(date -Is) ==="
      ${podman} pod ps --filter name="$POD" --format 'pod: {{.Status}}'
      ${podman} ps -a --filter pod="$POD" --format '{{.Names}}: {{.Status}}'
      ${pkgs.coreutils}/bin/df -h "$BASE" | tail -1
      code=$(${podman} exec "$APP" curl -fsS -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1/status.php 2>/dev/null || echo 000)
      echo "http_status: $code"
      if [ "$code" != "200" ]; then
        echo "WARN: Nextcloud HTTP endpoint is not answering with 200"
      fi
      ${podman} exec -u 33 "$APP" php occ status 2>/dev/null || true
      use=$(${pkgs.coreutils}/bin/df -P "$BASE" | tail -1 | ${pkgs.gawk}/bin/awk '{print $5}' | tr -d '%')
      if [ -n "$use" ] && [ "$use" -ge 85 ]; then
        echo "WARN: Nextcloud partition usage is $use%"
      fi
      errs=$(${podman} logs --tail 300 "$APP" 2>&1 | ${pkgs.gnugrep}/bin/grep -E 'FATAL|ERROR|Error' | ${pkgs.coreutils}/bin/tail -5 || true)
      if [ -n "$errs" ]; then
        echo "recent_errors:"
        echo "$errs"
      fi
    } >> "$LOG" 2>&1
  '';
in
{
  systemd.user.services.orpheus-nextcloud = {
    Unit = {
      Description = "Project Orpheus Nextcloud (files)";
      After = [ "network-online.target" "orpheus-ecosystem-network.service" ];
      Wants = [ "network-online.target" "orpheus-ecosystem-network.service" ];
    };
    Service = {
      Type = "oneshot";
      RemainAfterExit = true;
      TimeoutStartSec = 900;
      LoadCredential = [
        "db_password:${dbPasswordFile}"
        "redis_password:${redisPasswordFile}"
        "admin_password:${adminPasswordFile}"
      ];
      ExecStart = "${startScript}";
      ExecStop = "${stopScript}";
    };
    Install = {
      WantedBy = [ "default.target" ];
    };
  };

  systemd.user.services.orpheus-nextcloud-status = {
    Unit = {
      Description = "Project Orpheus Nextcloud status check";
    };
    Service = {
      Type = "oneshot";
      ExecStart = "${statusScript}";
    };
  };

  systemd.user.timers.orpheus-nextcloud-status = {
    Unit = {
      Description = "Daily status check for Orpheus Nextcloud";
    };
    Timer = {
      OnBootSec = "10min";
      OnCalendar = "*-*-* 03:30:00";
      Persistent = true;
      Unit = "orpheus-nextcloud-status.service";
    };
    Install = {
      WantedBy = [ "timers.target" ];
    };
  };

  # Официальный desktop-клиент: фоновая синхронизация, индикатор в трее,
  # уведомления, пауза/возобновление и выборочная синхронизация. Пароль
  # приложения хранится в KeePassXC через FdoSecrets; сервис ждёт, пока
  # пользователь разблокирует базу, и только потом запускает клиент.
  home.packages = [ pkgs.nextcloud-client ];

  systemd.user.services.nextcloud-client = {
    Unit = {
      Description = "Nextcloud desktop client";
      After = [ "graphical-session.target" "keepassxc.service" ];
      Wants = [ "graphical-session.target" "keepassxc.service" ];
      PartOf = [ "graphical-session.target" ];
    };
    Service = {
      ExecStartPre = "${waitForKeyring}";
      ExecStart = "${pkgs.nextcloud-client}/bin/nextcloud --background";
      TimeoutStartSec = "infinity";
      Restart = "on-failure";
      RestartSec = 5;
    };
    Install = {
      WantedBy = [ "graphical-session.target" ];
    };
  };

  home.file.".config/orpheus/nextcloud/README".text = ''
    Orpheus Nextcloud — файловое облако на NixOS newbox
    ===================================================

    Адрес (только внутри tailnet):
      https://orpheus.tail5d0ceb.ts.net/nextcloud/

    Pod: orpheus-nextcloud (rootless Podman, сеть orpheus-ecosystem)
    Контейнеры:
      orpheus-nextcloud-app    — Nextcloud 35.0.3 (Apache/PHP/OPcache)
      orpheus-nextcloud-cron   — фоновые задачи (occ cron, каждые 5 минут)
      orpheus-nextcloud-db     — PostgreSQL 17 (отдельный инстанс)
      orpheus-nextcloud-cache  — Valkey 9 (кэш, сессии, file locking)

    Каталоги:
      ~/Orpheus/Nextcloud/data         — пользовательские файлы, версии, корзина
      ~/Orpheus/Nextcloud/config       — config.php и состояние Nextcloud
      ~/Orpheus/Nextcloud/custom_apps  — только проверенные приложения
      ~/Orpheus/Nextcloud/db           — PostgreSQL; не трогать вручную
      ~/Orpheus/Nextcloud/cache        — Valkey; не трогать вручную
      ~/Orpheus/Nextcloud/logs         — status.log (ежедневная проверка)
      ~/.config/orpheus/nextcloud/secrets — пароли (0600, вне Git)

    Важно:
      - data и config принадлежат artlaus:users; контейнер видит их как www-data.
      - Immich, Navidrome и музыкальный диск к Nextcloud не подключены.
      - Публичные ссылки работают только с устройств в tailnet.
      - Резервное копирование пока НЕ настроено (решение пользователя).
      - Квота пользователя artlaus: 100 GB.
      - Это только файлы: календари, контакты, почта, Talk и офис отключены.
      - В /76E8-CACF перенесена папка 76E8-CACF (74 GB, 1186 файлов).
        На этой машине она исключена из selective sync, чтобы не дублировать
        74 GB в ~/Nextcloud; на других устройствах папку можно включить.
        Исходник в ~/Downloads удалён после проверки контрольных сумм.

    Desktop-клиент (NixOS/Home Manager):
      Установлен официальный nextcloud-client; автозапуск в фоне через
      systemd --user (nextcloud-client.service) при старте graphical-session.
      Пароль приложения клиент хранит в KeePassXC через Secret Service
      (org.freedesktop.secrets). KeePassXC тоже автозапускается свёрнутым
      (keepassxc.service): один раз за сеанс разблокируйте базу. Клиент
      ждёт Locked=false и только потом стартует, поэтому не уходит в
      браузерную реавторизацию.
      Аккаунт: artlaus@orpheus.tail5d0ceb.ts.net, сервер
        https://orpheus.tail5d0ceb.ts.net/nextcloud
      Локальная папка ~/Nextcloud; нужные подпапки выбираются в
      настройках клиента (selective sync).
      Пауза/возобновление и статус — в трее; уведомления приходят через DBus.
      Нужен запущенный Tailscale: без него клиент ждёт сеть.

    Windows/Android:
      Официальный клиент Nextcloud с nextcloud.com/install.
      Адрес сервера: https://orpheus.tail5d0ceb.ts.net/nextcloud
      Доступ только через Tailscale; публичного адреса нет.
      Android: при необходимости включить auto upload камеры.

    Управление:
      systemctl --user status orpheus-nextcloud
      systemctl --user restart orpheus-nextcloud
      systemctl --user stop orpheus-nextcloud
      systemd-cat -t nextcloud podman logs --tail 100 orpheus-nextcloud-app

      stop останавливает контейнеры и pod, но не удаляет их: следующий start
      поднимает стек за секунды. Полное удаление (данные на bind-монтированиях
      при этом сохраняются):
        systemctl --user stop orpheus-nextcloud
        podman pod rm -f orpheus-nextcloud

      При изменении спецификации в nextcloud.nix (образ, env, монтирования)
      начало start-скрипта меняется, и стек пересоздаётся автоматически один
      раз. Признак — файл ~/Orpheus/Nextcloud/.stack-spec.

    Первичная настройка (уже выполнена):
      podman exec -u 33 orpheus-nextcloud-app php occ background:cron
      podman exec -u 33 orpheus-nextcloud-app php occ user:setting artlaus files quota "100 GB"

    Обновление (осознанно, с дампом БД и каталога config):
      1. Остановить cron и app: podman stop orpheus-nextcloud-cron orpheus-nextcloud-app
      2. Сделать pg_dump и копию config/.
      3. Заменить тег+digest в nextcloud.nix, выполнить nixos-rebuild switch.
      4. Проверить: occ status, логи app, вход, WebDAV.
      Откат: вернуть прежний digest и дамп БД.

    Восстановление:
      1. Восстановить data/, config/, custom_apps/ и секреты.
      2. Поднять пустую БД и выполнить pg_restore.
      3. Запустить сервис, затем:
         podman exec -u 33 orpheus-nextcloud-app php occ maintenance:mode --off
         podman exec -u 33 orpheus-nextcloud-app php occ files:scan --all
  '';
}
