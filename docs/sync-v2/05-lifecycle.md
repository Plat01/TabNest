# 5. Статусные модели

[Словарь](02-data.md) · [API](03-api.md) · [Сценарии](06-protocol.md).
Существование Session, локальное окно и синхронизация — независимые оси.
У неизменяемой Version нет искусственных состояний.

## Session.state

```mermaid
stateDiagram-v2
  [*] --> active: create
  active --> active: commit или restore
  active --> deleted: delete
  deleted --> active: undelete или apply_candidate
  deleted --> purged: retention
  purged --> [*]
```

| Из → в | Событие / условие | Действие |
|---|---|---|
| отсутствует → active | create, baseRevision=0, ID и имя свободны | Вставить первую Version, currentVersionId, Session event |
| active → active | commit, CAS совпал | Новая Version, новое имя, currentVersionId/revision |
| active → active | restore, CAS и sourceVersionId верны | Копия снимка в новую Version trigger=restore |
| active → deleted | delete, CAS совпал | deletedAt сервера, сохранить current/историю, tombstone event |
| deleted → active | undelete до purge, имя свободно, CAS | Снять deletedAt; версия остаётся прежней |
| deleted → active | resolve apply_candidate с active candidate, CAS, срок корзины не истёк | Явное воскрешение новой версией trigger=conflict |
| deleted → purged | прошло P-01 30 дней | Удалить версии/имя, оставить graveyard, event |
| active/deleted → то же/изменённое | resolve | Действие согласно §6; keep_server не меняет Session |

Начальное состояние — отсутствие; purged — конечное для этого sessionId, кроме
удаления всего аккаунта. Восстановление purged запрещено. commit deleted запрещён:
даже при совпавшей базе создаёт Conflict с active candidate. restore deleted
требует сначала undelete. Повтор delete с новым opId на deleted даёт invalid_transition;
повтор того же opId даёт receipt. Ошибки имени/квоты не меняют Session.

Локальное окно: Binding либо существует и сверяется с browserRunId и живыми
окнами, либо отсутствует. После аварии сомнительная связь снимается; v1
closed-unknown остаётся диагностической пометкой. Эта ось не передаётся API.

## LocalSyncState.status

```mermaid
stateDiagram-v2
  [*] --> disabled
  disabled --> enabled: opt_in и snapshot
  state enabled {
    state resume <<choice>>
    [*] --> resume
    resume --> conflict: есть конфликт
    resume --> error: есть постоянная ошибка
    resume --> pending: есть очередь
    resume --> idle: нет незавершённой работы
    idle --> pending: локальная версия
    idle --> syncing: pull
    pending --> syncing: push
    syncing --> idle: завершено
    syncing --> pending: очередь или backoff
    syncing --> offline: нет сети
    offline --> pending: сеть вернулась
    syncing --> conflict: CAS конфликт
    syncing --> error: постоянная ошибка
    conflict --> pending: решение
    error --> pending: исправление
  }
  enabled --> paused: выход или требуется вход
  paused --> enabled: вход тем же userId
  enabled --> disabled: отключение sync
  paused --> disabled: отключение sync
```

| Из | Событие/условие | Действие | В |
|---|---|---|---|
| disabled | Явный выбор сессий, успешный snapshot | Зафиксировать owner и согласие, выбранные версии поставить в outbox | pending при upload, иначе idle |
| idle | Локальная фиксация | Version+Outbox+baseRevision одной IDB-транзакцией | pending |
| pending | Есть сеть и токен, нет in-flight этой сессии | Послать неизменяемый opId | syncing |
| idle | Настало polling | Получить delta, не отправляя черновик | syncing |
| syncing | Ack accepted или pull завершён | Коммит cache/cursor, удалить подтверждённую запись outbox | pending, если очередь, иначе idle |
| syncing | Conflict сохранён | Удержать локальную ветку, показать выбор | conflict |
| syncing | Сетевая ошибка/429/5xx | Сохранить команду, nextAttemptAt | offline для сети; pending для server backoff |
| offline | Пробуждение/сеть вернулась | Pull, затем повтор того же opId | pending |
| syncing | Невосстановимая ошибка валидации/квоты | lastError, outbox сохраняется | error |
| error | Пользователь исправил/освободил место | Новая команда для изменённого намерения | pending |
| conflict | Выбрано решение | resolve новый opId; дополнительные local версии не удаляются | pending |
| любое enabled | Выход, invalid_grant, отзыв, явная пауза | Прекратить отправку, убрать токены; зафиксировать прежний статус | paused |
| paused | Вход того же userId | Snapshot/delta и reconcile; восстановить conflict/error при наличии | pending/idle/conflict/error |
| любое | Отключение синхронизации | После предупреждения отменить сетевую работу, сохранить local; remote не удалять | disabled |

Начальное состояние disabled; постоянного конечного состояния нет: синхронизацию
можно включать снова. Узел resume — псевдосостояние выбора, не значение status.
Диаграмма показывает основные переходы, таблица также задаёт общие pause/disable
и возврат в conflict/error. offline не доказывает потерю данных. Нельзя переходить
из error в idle путём удаления непринятого снимка, либо из paused в syncing с
токеном другого пользователя. После падения syncing считается pending с тем же
opId. Remote update при dirty сохраняется отдельно как pendingRemoteRevision;
исходная baseRevision не переписывается. Для выбранных, но ещё не опубликованных
сессий init — pending после snapshot.

## RestoreJob.state — локальная операция открытия окна

```mermaid
stateDiagram-v2
  [*] --> planned
  planned --> running: пользователь подтвердил
  running --> succeeded: все шаги завершены
  running --> partial: ошибка или прерывание
  partial --> running: сверка и продолжение
  planned --> cancelled: отмена
  partial --> cancelled: оставить частичное окно
  succeeded --> [*]
  cancelled --> [*]
```

| Из → в | Событие / guard | Действие |
|---|---|---|
| planned → running | Подтверждены снимок и замена открытого окна | Сохранить job, открыть новое временное окно, записать tabKey→tabId после каждого шага |
| running → succeeded | Все вкладки/группы восстановлены или показаны явные placeholders | Привязать новое окно; предложить закрыть старое |
| running → partial | Ошибка API/kill, неясен исход создания вкладки | Сохранить карту шагов и ошибки, не повторять весь job автоматически |
| partial → running | Сверены живые window/tab IDs и пользователь выбрал продолжить | Создавать только отсутствующие шаги |
| planned/partial → cancelled | Пользователь отменил | Оставить старое окно/частичное новое, показать статус, снять provisional binding |

Первое planned, succeeded/cancelled конечные. Нельзя succeeded → running и нельзя
закрывать рабочее окно до успешного создания нового. Browser API и IDB не имеют
общей транзакции: падение между tabs.create и записью карты оставляет неопределённый
результат; partial требует сверки/выбора пользователя, exactly-once открытия
не обещается. Эти состояния локальны и не входят в HTTP.

restore истории через API сначала создаёт новую текущую Version; применение её
к рабочему окну — отдельный RestoreJob после подтверждения. Сбой job не откатывает
облачную историю; повторное открытие использует уже созданную Version.

## Conflict.state

```mermaid
stateDiagram-v2
  [*] --> open: stale base или edit deleted
  open --> resolved: keep_server
  open --> resolved: apply_candidate
  open --> resolved: save_copy
  resolved --> [*]
```

| Из → в | Событие / guard | Действие |
|---|---|---|
| нет → open | Конкурирующая операция | Сохранить Content или намерение delete, base/observed, опубликовать Conflict event |
| open → resolved | keep_server, свежая base | Оставить Session, записать resolution и event |
| open → resolved | apply_candidate, свежая base, сессия не purged, имя свободно | Новая версия/явное удаление, затем resolved event |
| open → resolved | save_copy, active candidate, новый ID/имя свободны | Создать отдельную Session/Version trigger=conflict; затем resolved event |

Начальное open, конечное resolved. Нельзя менять candidate, открывать resolved
повторно либо применять delete candidate как копию. При несовпадении базы/квоте/
имени всё остаётся open. Повтор resolve с тем же opId безопасен; новая команда
к уже resolved даёт invalid_transition. Concurrent решения сериализуются:
только одно завершает конфликт. После прерывания клиент читает receipt/Conflict
через повтор или delta. Неразрешённые candidate не удаляются по таймеру корзины.
