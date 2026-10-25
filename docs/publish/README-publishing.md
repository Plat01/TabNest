# Публикация TabNest — инструкция владельцу (шаг 7.2)

- Дата: 2026-10-25. Материалы этапа 7.1 согласованы владельцем 2026-10-25.
- Подпись и отправка в магазины выполняются владельцем: требуются аккаунты CWS (разовый взнос 5 USD) и AMO (API-ключи).

## Что готово

- `build/tabnest-chrome-0.1.0.zip` — пакет для Chrome Web Store (пересобирается: `npm run build:chrome`, затем zip содержимого `build/chrome`).
- `build/firefox/` — каталог для подписи AMO.
- `docs/publish/store-descriptions.md` — описания и декларации для магазинов (одобрены).
- `docs/publish/privacy-policy.md` — политика конфиденциальности (разместить по постоянному URL до отправки в CWS).
- `docs/publish/screenshot-popup.png`, `docs/publish/screenshot-sidebar.png` — снимки интерфейса.
- Иконки 16/32/48/128 в `assets/icons/` (новый дизайн), исходники дизайна в `assets/new_icons/`.

## Проверки перед отправкой (выполнены 2026-10-25)

- `web-ext lint`: 0 ошибок, 0 замечаний, 21 предупреждение — среди них INCOMPATIBLE_API tabGroups.query/update для minimum Firefox 138 (web-ext считает API не реализованным в 138; расширение построено с деградацией: при отсутствии tabGroups API группы сохраняются в данных, но не восстанавливаются — поведение соответствует ТЗ 2.2).
- Отсутствие сетевых вызовов: grep по src/ чист (К-13, автоматическая часть).

## Chrome Web Store

1. Загрузить `build/tabnest-chrome-0.1.0.zip` в консоль разработчика CWS.
2. Заполнить декларацию использования данных по `docs/publish/store-descriptions.md` (раздел «Декларация использования данных»).
3. Указать URL страницы политики конфиденциальности.
4. Приложить снимки экрана из `docs/publish/`.
5. Описания — из `docs/publish/store-descriptions.md`.

## Firefox (AMO, самостоятельное распространение без листинга)

1. Получить API-ключи: addons.mozilla.org — Управление API-ключами (api-key и api-secret).
2. Подписать unlisted-сборку:
   `npx web-ext sign --source-dir build/firefox --api-key <KEY> --api-secret <SECRET> --channel unlisted`
   (запускать с env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY).
3. Полученный `*.xpi` (подписанный) установить в чистый профиль Firefox для проверки; для личного использования — постоянная установка подписанного xpi.
4. Листинг на AMO (публичная публикация) — по желанию владельца; материалы те же.

## Обновление версии

При выпуске новой версии: поднять `version` в обоих манифестах (`manifests/chrome.json`, `manifests/firefox.json`), пересобрать обе цели, пересоздать zip, повторить подпись.
