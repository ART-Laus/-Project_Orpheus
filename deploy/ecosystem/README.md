# Orpheus ecosystem — рабочие конфиги

Копия конфигурации музыкальной экосистемы из `~/.config/orpheus/ecosystem`,
подготовленная для репозитория проекта. Сама система разворачивается Nix-модулями
в репозитории [`ART-Laus/nixos-config`](https://github.com/ART-Laus/nixos-config);
здесь хранятся только файлы, которые редактируются как рабочие конфиги сервисов.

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

- `~/.config/orpheus/ecosystem/secrets/` — настоящие ключи и пароли, режим `0600`;
- `~/.config/orpheus/photos/secrets/db_password` — пароль БД Immich;
- `copyparty.conf.example` — вместо хэша учётки стоит `<COPYPARTY_ADMIN_HASH>`.

Настоящий `copyparty.conf` создаётся локально с режимом `0600`. Секреты не должны
попадать в Git, Nix, env или историю команд.

## Установка

```bash
install -d -m 700 ~/.config/orpheus/ecosystem
cp -a deploy/ecosystem/. ~/.config/orpheus/ecosystem/
chmod 700 ~/.config/orpheus/ecosystem
chmod 600 ~/.config/orpheus/ecosystem/secrets/*
# заполнить secrets/ вручную, затем:
systemctl --user status orpheus-ecosystem.target
bash ~/.config/orpheus/ecosystem/scripts/orpheus-ecosystem.sh status
```

Системные unit'ы, таймеры, монтирования и сетевые настройки описаны в `nixos-config`.
