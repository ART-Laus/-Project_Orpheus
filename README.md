# Orpheus Home

Персональная стартовая страница домашнего сервера Orpheus: каталог сервисов,
мгновенный поиск, редактирование прямо со страницы и необязательный мониторинг
доступности. Интерфейс — «живой терминал»: тёмно-зелёный фон `#001a0d`,
акцент `#66FF99`, вторичный акцент `#C4A0FF`, стеклянные панели и работа
с клавиатуры.

Проект самодостаточен: один npm-пакет, React-клиент и небольшой Express-сервер,
которые собираются в один контейнер. Никаких облачных зависимостей и внешних
баз данных — всё состояние хранится в JSON внутри примонтированного тома.

## Возможности

- **Каталог сервисов.** Категории и плитки приложений: иконка, название,
  необязательное описание, статус, избранное, размер плитки, акцентный цвет,
  открытие в новой вкладке.
- **Мгновенный поиск.** По названию, описанию и категории; навигация стрелками,
  `Enter`, `Esc`, горячие клавиши `/` и `Ctrl/⌘ + K`.
- **Редактирование.** Отдельный режим правки, полноценные формы приложения и
  категории, перетаскивание, сворачивание, защита от случайного удаления.
- **Настройки.** Отдельная страница: внешний вид, раскладка, поведение,
  мониторинг, экспорт/импорт, резервные копии, смена пароля.
- **Мониторинг.** Необязательные проверки доступности на сервере (не из
  браузера), с кэшем, таймаутами и ограничением параллелизма. Статусы
  `online` / `offline` / `unknown` не блокируют интерфейс.
- **Офлайн-кэш.** Последняя конфигурация сохраняется в `localStorage`, чтобы
  страница открывалась даже при недоступном API.
- **Адаптивность и доступность.** Мобильная раскладка, `prefers-reduced-motion`,
  отключаемые анимации, видимый фокус, семантические элементы управления.

## Безопасность

- Чтение конфигурации публично; **все изменения требуют авторизации**.
- Пароль администратора хранится как `scrypt`-хеш (N=16384, r=8, p=1, соль
  16 байт). Сессии — случайные 32-байтные токены в `HttpOnly` cookie.
- Ограничение попыток входа: 6 неудач за 5 минут на IP, затем `429`.
- CSP, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`,
  `Permissions-Policy`; проверка `Origin` для изменяющих запросов в production.
- URL проходят валидацию: разрешены только `http(s)` и корневые относительные
  пути; отклоняются `javascript:`, `data:`, протокол-относительные ссылки,
  учётные данные в URL.
- В конфигурации нет секретов и токенов. Иконки — только курируемый набор
  Lucide, буквы или изображения, проверяемые сервером (включая запрет
  скриптов в SVG). Произвольные файлы и команды не исполняются.
- Контейнер работает без лишних capabilities, с `no-new-privileges` и
  read-only корневой файловой системой; запись — только в том данных.

## Стек

- React 19, TypeScript, Vite 8, Tailwind CSS 4 (через `@tailwindcss/vite`).
- Express 5, Node.js 22+.
- Тесты: Vitest + Supertest.
- Контейнер: Podman/Docker, публикация только на loopback, TLS — на Caddy.

## Быстрый старт (разработка)

Требуется Node.js 22.12+.

```bash
npm install
npm run dev
```

- UI: <http://127.0.0.1:5173>
- API: <http://127.0.0.1:3001> (Vite проксирует `/api`)

При первом запуске пароль не задан: при входе в режим правки или настройки
появится диалог создания пароля администратора (минимум 8 символов).

Полезные команды:

```bash
npm run typecheck   # оба tsconfig
npm test            # Vitest
npm run build       # dist/client + dist/server
npm start           # production-сервер (нужен NODE_ENV=production)
```

### Запуск собранной версии без контейнера

```bash
npm run build
NODE_ENV=production \
DATA_DIR="$PWD/data" \
ORPHEUS_ADMIN_PASSWORD='длинный-пароль' \
ORPHEUS_SECURE_COOKIES=0 \
PORT=3000 npm start
```

`ORPHEUS_SECURE_COOKIES=0` нужен только для локального HTTP. Если пароль не
указан, его можно создать через интерфейс при первом входе.

## Развёртывание в Podman

Образ собирается с `BASE_PATH=/home/`, потому что на шлюзе Orpheus приложение
живёт по адресу `https://orpheus.tail5d0ceb.ts.net/home/`.

```bash
cp .env.example .env    # проверьте ORPHEUS_PUBLIC_ORIGIN и cookie-флаг
podman compose up -d --build
```

Эквивалент без compose:

```bash
podman build -t orpheus-home:latest --build-arg BASE_PATH=/home/ .
podman volume create orpheus-home-data
podman run -d --name orpheus-home --restart unless-stopped \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --network orpheus-ecosystem \
  -p 127.0.0.1:8090:3000 \
  -v orpheus-home-data:/data:Z \
  -e NODE_ENV=production -e DATA_DIR=/data \
  -e ORPHEUS_PUBLIC_ORIGIN=https://orpheus.tail5d0ceb.ts.net \
  -e ORPHEUS_SECURE_COOKIES=1 \
  localhost/orpheus-home:latest
```

Для rootless Podman есть Quadlet-юниты в `deploy/`:

```bash
mkdir -p ~/.config/containers/systemd
cp deploy/orpheus-home.container deploy/orpheus-home.volume ~/.config/containers/systemd/
systemctl --user daemon-reload
systemctl --user enable --now orpheus-home.service
```

Пароль администратора лучше задать через UI при первом запуске либо через
Podman secret и `ORPHEUS_ADMIN_PASSWORD_FILE` (см. комментарии в юните).

Compose можно оставить под управлением systemd, чтобы приложение поднималось
после перезагрузки (нужен включённый linger: `loginctl enable-linger $USER`):

```bash
cp deploy/orpheus-home-compose.service ~/.config/systemd/user/orpheus-home.service
systemctl --user daemon-reload
systemctl --user enable --now orpheus-home.service
```

Не используйте одновременно compose-юнит и Quadlet: оба управляют одним и тем
же именем контейнера. Обновление через юнит:
`systemctl --user restart orpheus-home` после `git pull`; образ
пересобирается командой `podman compose build`.

### Caddy

Добавьте маршрут в существующий сайт (полный пример —
`deploy/Caddyfile.snippet`). Если Caddy тоже работает в контейнере, подключите
его к сети `orpheus-ecosystem` (как в `compose.yaml`) и проксируйте по имени
контейнера:

```caddyfile
redir /home /home/ 308

handle_path /home/* {
	reverse_proxy orpheus-home:3000 {
		header_up X-Forwarded-Proto https
		header_up X-Real-IP {client_ip}
	}
}
```

Если Caddy установлен на хосте, используйте опубликованный loopback-порт:

```caddyfile
handle_path /home/* {
	reverse_proxy 127.0.0.1:8090
}
```

`handle_path` срезает `/home`, а клиент собирается с тем же `BASE_PATH`, поэтому
файлы и `/api` совпадают. Порт `8090` публикуется только на `127.0.0.1` —
отдельный внешний порт не нужен.

Если приложение нужно повесить в корень домена, соберите образ с
`--build-arg BASE_PATH=/` и уберите `handle_path`, сохранив `reverse_proxy`
на `orpheus-home:3000` или `127.0.0.1:8090`.

## Переменные окружения

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `PORT` | `3000` (prod) | Порт приложения внутри контейнера. |
| `HOST` | `0.0.0.0` (prod) | Адрес прослушивания. |
| `DATA_DIR` | `./data` | Каталог `config.json`, `auth.json`, `backups/`. |
| `ORPHEUS_PUBLIC_ORIGIN` | — | Публичный origin для относительных health-URL. |
| `ORPHEUS_SECURE_COOKIES` | `0` | `1` — принудительный `Secure` для cookie. Включайте за HTTPS. |
| `ORPHEUS_COOKIE_PATH` | `/` | Область действия cookie. Для `/home/` задайте `/home`, чтобы сессия не уходила другим сервисам на том же origin. |
| `ORPHEUS_ADMIN_PASSWORD` | — | Первичный пароль администратора (≥ 8 символов). |
| `ORPHEUS_ADMIN_PASSWORD_FILE` | — | Файл с первичным паролем; приоритетнее переменной. |
| `LOG_REQUESTS` | `1` | `0` отключает построчный лог API-запросов. |

Первичный пароль применяется только при создании `auth.json`. Дальнейшие
изменения переменной игнорируются — пароль меняется в настройках. При потере
пароля можно остановить контейнер, удалить `auth.json` в томе и задать новый
(это сбрасывает сессии и пароль, данные каталога не затрагиваются).

## Данные и резервные копии

В томе (`/data`) находятся:

- `config.json` — единственный источник истины: категории, приложения,
  настройки, версия и ревизия;
- `auth.json` — scrypt-хеш пароля и параметры KDF;
- `backups/config-*.json` — резервные копии.

Запись атомарная (временный файл → `fsync` → `rename`), права `0600`.
Каждое изменение увеличивает `revision`; клиент присылает ожидаемую ревизию,
поэтому параллельные сессии не затирают друг друга молча — показывается
диалог конфликта.

Резервные копии создаются в UI (Настройки → Данные), восстановление сначала
делает страховочную копию текущего состояния. Экспорт и импорт — обычный JSON,
пригодный для переноса между установками.

## Обновление

```bash
git pull
podman compose up -d --build
```

Том и данные сохраняются. Перед крупными обновлениями сделайте резервную копию
из UI или скопируйте том:

```bash
podman volume export orpheus-home-data > orpheus-home-data.tar
```

## Тесты

```bash
npm test
```

Покрыты: валидация конфигурации и URL, операции с категориями/приложениями,
поиск, хранилище конфигурации (атомарность, конфликты ревизий, бэкапы,
восстановление после повреждения), API и авторизация (защита записи, лимит
попыток, смена пароля, first-run setup).

## Структура проекта

```
shared/     доменная модель, валидация, операции, поиск (браузер + сервер)
server/     Express API, ConfigStore, AuthService, HealthMonitor
src/        React-клиент: страницы, компоненты, состояние, темы
tests/      Vitest: unit + API-интеграция
deploy/     Caddyfile-сниппет, Quadlet- и systemd-юниты
docs/       архитектура и дизайн-система
```

## Документация

- [Архитектура](docs/architecture.md) — модель данных, API, безопасность,
  потоки состояния и развёртывание.
- [Дизайн-система](docs/design.md) — токены «живого терминала», компоненты,
  движение и адаптивность.

## Принципы

- Никаких выдуманных интеграций: в стартовом каталоге только реальные сервисы
  Orpheus (Navidrome, Tagr, Copyparty, Immich, Nextcloud, Tailscale).
- UI, бизнес-логика и данные разделены; операции чистые и переиспользуются
  формой и API.
- Конфигурация расширяема: новые сервисы добавляются через интерфейс, а не
  правкой кода.
- Существующая инфраструктура Orpheus не изменяется; приложение подключается
  к ней через обратный прокси.
