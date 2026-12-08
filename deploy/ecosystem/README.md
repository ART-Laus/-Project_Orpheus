# Orpheus ecosystem — рабочие конфиги

Рабочая конфигурация музыкальной экосистемы. Каталог является источником истины:
на этой машине `~/.config/orpheus/ecosystem` — симлинк сюда, поэтому правки
сразу попадают в репозиторий (и наоборот).

NixOS-модули сервисов находятся в `~/Orpheus/nix/services`; `nixos-config`
подключает их как flake input `orpheus`.

## Состав

| Путь | Что это |
|---|---|
| `environment.env` | общие пути и сетевое имя Podman |
| `versions.env` | закреплённые версии контейнеров |
| `beets/*.yaml` | базовая конфигурация и режимы импорта |
| `caddy/Caddyfile`, `caddy/routes/*.caddy` | маршруты приватного HTTPS-шлюза |
| `copyparty/copyparty.conf.example` | шаблон Copyparty без пароля |
| `scripts/orpheus-ecosystem.sh` | автоматизация Inbox → Library, tag-sync, уведомление Navidrome |
| `scripts/copyparty-ready.sh` | хук, создающий маркер завершённой загрузки |

## Секреты здесь не хранятся

- `deploy/ecosystem/secrets/` — настоящие ключи и пароли, режим `0600` (в `.gitignore`);
- `config/photos/secrets/db_password` — пароль БД Immich (в `.gitignore`);
- `deploy/ecosystem/copyparty/copyparty.conf` — реальный конфиг с хэшем (в `.gitignore`);
- `copyparty.conf.example` — вместо хэша учётки стоит `<COPYPARTY_ADMIN_HASH>`.

Секреты не должны попадать в Git, Nix, env или историю команд. Резервные копии
конфигов — в `deploy/ecosystem/backups/` (тоже вне Git).

## Установка на другой машине

```bash
git clone git@github.com:ART-Laus/-Project_Orpheus.git ~/Orpheus
install -d -m 700 ~/Orpheus/deploy/ecosystem/secrets
# скопировать секреты из защищённого хранилища, выставить 0600
chmod 600 ~/Orpheus/deploy/ecosystem/secrets/*
# при необходимости сохранить старые пути:
mkdir -p ~/.config/orpheus
ln -sfn ~/Orpheus/deploy/ecosystem ~/.config/orpheus/ecosystem
systemctl --user status orpheus-ecosystem.target
bash ~/Orpheus/deploy/ecosystem/scripts/orpheus-ecosystem.sh status
```

Системные unit'ы, таймеры и монтирования описаны в `~/Orpheus/nix/services`;
их подключает `nixos-config` через flake input.
