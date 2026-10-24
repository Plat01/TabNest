// Всплывающее окно — быстрые действия. Заглушка этапа 0; полный popup — шаг 1.6.
import { getAdapter } from '../../platform/adapter.ts';
import { STRINGS } from '../common/i18n.ts';

const titleEl = document.getElementById('title') as HTMLElement;
const stubEl = document.getElementById('stub') as HTMLElement;
const openPanelBtn = document.getElementById('open-panel') as HTMLButtonElement;

titleEl.textContent = STRINGS.appName;
stubEl.textContent = STRINGS.popupStub;
openPanelBtn.textContent = STRINGS.openPanel;

openPanelBtn.addEventListener('click', () => {
  getAdapter().openSidebar().catch((err: unknown) => {
    console.error('TabNest: не удалось открыть панель', err);
  });
});
