// Боковая панель — полный менеджер сессий. Заглушка этапа 0; наполнение — этап 2.
import { STRINGS } from '../common/i18n.ts';

const titleEl = document.getElementById('title') as HTMLElement;
const stubEl = document.getElementById('stub') as HTMLElement;

titleEl.textContent = STRINGS.sidebarTitle;
stubEl.textContent = STRINGS.sidebarStub;
