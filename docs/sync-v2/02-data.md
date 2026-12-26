# 2. ERD и словарь данных

[Обзор и решения](01-overview.md) · [DDL](data/model.sql) ·
[Точные типы wire](contracts/model.schema.json) · [Протокол](06-protocol.md).

## Логическая модель

```mermaid
erDiagram
  User ||--o{ ExtensionInstance : registers
  User ||--o{ Session : owns
  Session ||--o{ SessionVersion : history
  Session o|--o| LocalWindowBinding : local_only
  Session ||--o{ Conflict : preserves
  Session ||--o| Tombstone : deletion_projection
  SessionVersion ||--o{ Tab : ordered_json
  SessionVersion ||--o{ Group : json
  Group o|--o{ Tab : groups
  ExtensionInstance ||--o{ LocalSyncState : local_only
  Session ||--o{ LocalSyncState : per_instance
```

У Session 1..N версий в active/deleted и 0 после purged. Ровно одна текущая
версия принадлежит той же сессии. Mermaid `o{` отражает минимум для объединения
этих состояний. У Tab группа необязательна, у группы 0..N вкладок. Tab/Group
принадлежат ровно одному снимку, не отдельным SQL-таблицам. LocalWindowBinding
0..1 на сессию в одном экземпляре; на разных экземплярах окна независимы.
Tombstone — проекция Session с deletedAt/state/revision, отдельной таблицы нет.

## Физическая модель

```mermaid
erDiagram
  app_user ||--o{ extension_instance : user_id
  app_user ||--o{ session : user_id
  session ||--o{ session_version : user_id_session_id
  session_version o|--o| session : current_version_id
  session ||--o{ conflict : user_id_session_id
  extension_instance ||--o{ operation_receipt : user_id_instance_id
  app_user ||--o{ change_event : user_id
  app_user ||--o{ sync_snapshot : user_id
  sync_snapshot ||--o{ sync_snapshot_item : snapshot_id
  app_user {
    uuid user_id PK
    text issuer
    text subject
    bigint sequence
  }
  account_erasure {
    text identity_hash PK
    timestamptz erased_at
    timestamptz token_deny_until
    timestamptz backup_replay_until
  }
  session {
    uuid user_id PK,FK
    uuid session_id PK
    text name_key
    text state
    bigint revision
    uuid current_version_id FK
  }
  session_version {
    uuid user_id PK,FK
    uuid session_id PK,FK
    uuid version_id PK
    jsonb snapshot
  }
```

Нормализованы владение, жизненный цикл, указатель актуальности, история, receipts
и поток. Внутри версии полный JSONB: вкладки не редактируются по отдельности на
сервере. Поэтому не нужны таблицы Tab/Group и искусственные статусы версии.
Транзакция create вставляет Session и Version с отложенным FK к текущей версии.

## Словарь полей

Все wire-поля обязательны, если явно не обозначено иначе; nullable означает
обязательное поле со значением null. В БД им соответствует snake_case.
Схемы содержат полный перечень полей, типов, required и ограничений; таблицы ниже
объясняют назначение и ограничения, которые нельзя выразить одной JSON Schema.

| Объект / поля | Тип, ключ, назначение |
|---|---|
| User.userId | UUID PK, внутренний ID; API не принимает userId из тела |
| issuer, subject | text NOT NULL, UNIQUE вместе; отображают подтверждённый IdP subject |
| displayName | string ≤120, только отображение; не идентификатор входа |
| User.sequence | bigint 0..2^53−1, последний номер события пользователя |
| ExtensionInstance.instanceId | UUID PK, случайный для установки; не device fingerprint |
| userId, browser, label | FK владельца, chrome/firefox, имя ≤120 |
| registeredAt, revokedAt | серверные timestamptz; revokedAt nullable, отозванный ID не активируется повторно |
| Session.sessionId | UUID, PK вместе с userId; тот же ID на устройствах одного пользователя |
| name, nameKey | имя 1..120 после trim/NFC; nameKey = Unicode NFC(casefold(trim(name))) по фиксированной версии Unicode сервиса |
| state | active / deleted / purged; имя уникально по userId,nameKey только среди active |
| revision | bigint 1..2^53−1; последняя sequence события Session; не номер локальной версии |
| currentVersionId | FK к Version этой же сессии/владельца; nullable только purged |
| deletedAt, updatedAt | серверные timestamps, deletedAt null только active; это не часы конкуренции |
| Version.versionId | UUID, UNIQUE(userId,versionId); предложен клиентом, данные после принятия неизменяемы |
| createdAt, clientSavedAt | время сервера и информационное время клиента; ни одно не выбирает победителя |
| trigger | manual / auto / window-close / browser-exit / restore / migration / conflict |
| restoredFromVersionId | UUID FK той же сессии, обязательный non-null только trigger=restore |
| snapshot | объект tabs/groups/activeTabKey, JSONB, валидируется сервисом по общей схеме |
| Snapshot.tabs | упорядоченный массив 0..500; индекс массива — единственный порядок |
| Tab.tabKey | UUID, уникален внутри снимка; стабильный при обычном редактировании вкладки; не browser.tabId |
| Tab.url, title | URL ≤8192, title ≤1024; политика разрешённых URL в §7 |
| Tab.pinned, groupKey | boolean; nullable UUID группы внутри снимка |
| Tab.containerLabel | nullable string ≤128; семантическая метка, не cookieStoreId |
| Snapshot.groups | массив ≤100; уникальные groupKey; title ≤256, color enum, collapsed boolean |
| activeTabKey | nullable UUID; ровно одна ссылка на tabs, null только при пустом tabs |
| Conflict.conflictId | UUID PK вместе с userId, одна запись на исходный opId |
| sessionId, opId | FK сессии и UNIQUE(userId,opId); исходная отклонённая операция |
| baseRevision, observedRevision | база клиента и серверная ревизия при обнаружении; later head может отличаться |
| state, resolution | open/resolved; null либо keep_server/apply_candidate/save_copy |
| intendedState, candidate | active + Content(name,snapshot), либо deleted + null; исходное намерение не меняется |
| createdAt, resolvedAt | серверное время создания; resolvedAt — только внутреннее поле SQL для retention, null у open |
| Receipt.opId, instanceId | PK(userId,opId), FK экземпляра; повторы проверяются до ревизии |
| payloadHash, result | SHA-256 канонического дерева операции (сортировка ключей, порядок массивов сохранён) и исходный Result |
| Event.sequence, payload | PK(userId,sequence), immutable Event из контракта; без broker |
| Snapshot.highWater | значение User.sequence в MVCC-снимке; вместе с материализованными записями фиксирует начальное состояние |
| SnapshotItem.ordinal | устойчивый порядок пагинации; payload = Session или Conflict |

## Ограничения и транзакции

DDL обеспечивает FK владельца, currentVersion принадлежность, state/null,
уникальность активных имён, идентификаторы, enum, блокировку UPDATE Version.
Индексы: session_name_active для имён; version_history для истории; conflict_open
для списка; PK change_event для delta; session_trash/event_retention для очистки.

Сервис дополнительно проверяет уникальные tabKey/groupKey, ссылки группы и active,
отсутствие pinned внутри группы, непрерывный pinned-префикс, размер JSON/квоту,
имя после нормализации, URL-политику, принадлежность прочитанных объектов и
запрет изменения candidate/содержимого receipts/events. JSONB CHECK проверяет лишь
тип объекта, а не весь контракт. Прямой доступ к БД клиентам запрещён.
Runtime-роль не получает UPDATE session_version; DELETE разрешён только отдельной
роли retention/account deletion. Триггер блокирует UPDATE и у владельца таблицы.

Каждая операция блокирует app_user FOR UPDATE, затем проверяет receipt, CAS,
вставляет версию или конфликт, инкрементирует sequence для каждого события,
добавляет event и receipt в одной транзакции. Не используется bigserial с
неупорядоченными commit. Ошибка ограничения откатывается до savepoint и
фиксируется rejected receipt. Серверные 500/503 не фиксируются как окончательный
receipt. Клиентские versionId повторно использовать для другого снимка нельзя.

Purged сохраняет только идентичность, deletedAt, updatedAt и revision;
name/nameKey/currentVersionId обнуляются, версии удаляются. Graveyard хранится
до удаления аккаунта. Открытый Conflict удерживает candidate до явного решения;
это предотвращает потерю автономной ветки даже после очистки корзины.

## Локальные структуры и переход с v1

| Структура IndexedDB | Ключ и состав |
|---|---|
| Account | userId; instanceId, cursor, enabled, schemaVersion |
| SessionCache / VersionCache | [userId,sessionId] / [userId,versionId], wire-объекты |
| Outbox | [userId,opId]; Change, порядковый localSequence, immutable после отправки, попытки/nextAttemptAt |
| LocalSyncState | [userId,sessionId]; status, baseRevision, pendingRemoteRevision, lastError, outbox refs |
| LocalWindowBinding | [instanceId,sessionId]; windowId, browserRunId, локальная tabKey→tabId/groupKey→groupId карта |
| Draft / Stats | owner namespace + sessionId; локальные данные v1, не включаются в HTTP |
| RestoreJob | jobId; sessionId, versionId, state, windowId?, tabKey→tabId, completedSteps, error? |
| Migration | sourceLocalId; target userId/sessionId, source digest, список versionId/opId, lastAck, phase |

IDB-транзакция записывает локальную версию, изменение и статус вместе. В v1
storage.local несколько ключей не образуют общей транзакции; поэтому миграция
создаёт staging-копию с журналом, проверяет digest и только затем переключает
локальный индекс. Исходные ключи не удаляются до сверки и подтверждения пользователем.

v1 sessionId/versionId сохраняются, если нет чужой облачной идентичности;
совпавший ID не объединяется автоматически: пользователь выбирает облачную
сессию либо копию с новым ID. v1 state open/closed/closed-unknown становится
локальной диагностикой Binding; trashedAt → deleted только после отдельного
выбора корзины (по умолчанию она не публикуется). currentVersion/history
загружаются от старой к текущей, create затем commit trigger=migration,
каждая следующая операция строится после ack предыдущей. Падение продолжает
с lastAck с тем же opId. Сессия помечается migrated только после текущей версии.

v1 tabs сортируются по orderIndex, activeTabIndex → activeTabKey; лишние active
флаги не переносятся. groupKey преобразуется в UUID с сохранением соответствия
на весь импорт; title null → пустая строка, неизвестный color → grey с предупреждением.
favIconUrl, cookieStoreId, restricted и исходные спецадреса сохраняются локально;
непередаваемый URL заменяется в облачном снимке на about:blank после предпросмотра.
Неизвестные платформенные сведения хранятся локально в sidecar, а облачные
containerLabel/groups не удаляются адаптером браузера без поддержки этих функций.

Вспомогательные поля SQL: sync_snapshot.snapshotId/userId — составной PK,
expiresAt — срок снимка; sync_snapshot_item userId/snapshotId/ordinal — PK и FK,
kind — session/conflict, payload — wire-объект. change_event.createdAt — только
серверный retention clock. account_erasure — отдельный инфраструктурный журнал
без FK к уже удалённому User: identityHash = HMAC-SHA256(issuer+разделитель+subject,
ключ сервера), erasedAt, tokenDenyUntil и backupReplayUntil обязательны; точная
политика §7. Других неописанных серверных объектов протокол не требует.

### Типы и обязательность локальных полей

Ниже все поля обязательны, кроме помеченных `?`; null разрешён только явно.
Все временные отметки — RFC 3339 UTC string, все durable ID — UUID string.

| Запись / поля | Типы и ограничения |
|---|---|
| Account | userId/instanceId: UUID; cursor: string|null; enabled: boolean; schemaVersion: integer≥1 |
| Outbox | userId/opId: UUID; change: Change из общей схемы; localSequence: integer≥0; attempts: integer≥0; nextAttemptAt: timestamp|null |
| LocalSyncState | userId/sessionId: UUID; status: enum §5; baseRevision: integer 0..2^53−1; pendingRemoteRevision: integer 1..2^53−1 или null; lastError: Error или null; outboxRefs: UUID[] |
| Binding | instanceId/sessionId/browserRunId: UUID; windowId: native integer; tabIds: map UUID→native integer; groupIds: map UUID→native integer; все native ID только в текущем запуске |
| RestoreJob | jobId/sessionId/versionId: UUID; state: planned/running/partial/succeeded/cancelled; windowId?: native integer; tabIds: map UUID→native integer; completedSteps: string[]; error?: string без URL/токенов |
| Migration | sourceLocalId/targetSessionId/targetUserId: UUID; sourceDigest: SHA-256 hex; versionIds/opIds: UUID[] с одинаковой длиной; lastAck: integer≥−1 (−1 до первого); phase: staged/uploading/complete/error |
| Draft | namespace: local либо user UUID; sessionId: UUID; updatedAt: timestamp; snapshot: Snapshot; baseRevision: integer 0..2^53−1; emptySuspicious: boolean; local URL/metadata sidecar не выходит в API |
| Stats | namespace/sessionId как Draft; sites: массив SiteStat v1 (siteKey string, switches integer≥0, activeMs number≥0, lastActiveAt timestamp, pages PageStat[] с url string и теми же счётчиками); лимиты и формула v1 не объявляются новыми утверждёнными параметрами v2 |

Account generation — локальный integer≥0, увеличивается при входе/выходе и
прикладывается к контексту каждого запроса. После несовпадения generation ответ
не применяется к активному namespace. Инвариант ключей: userId внутри записи
равен userId составного ключа, opId в Outbox совпадает с Change.opId. На дисковую
ошибку IDB-транзакция откатывается целиком, UI не показывает успешную фиксацию.
