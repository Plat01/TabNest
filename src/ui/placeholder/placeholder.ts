// Вкладка-заглушка (FR-SES-12): показывает адрес, который браузер не открыл при
// восстановлении, и кнопку «Открыть адрес» для ручного открытия.

import { getAdapter } from '../../platform/adapter.ts';
import { STRINGS } from '../common/i18n.ts';

const adapter = getAdapter();

const promptEl = document.getElementById('prompt') as HTMLElement;
const addrEl = document.getElementById('addr') as HTMLElement;
const openBtn = document.getElementById('open-addr') as HTMLButtonElement;

promptEl.textContent = STRINGS.placeholderPrompt;
openBtn.textContent = STRINGS.openAddress;

const url = new URLSearchParams(location.search).get('url') ?? '';
addrEl.textContent = url;

openBtn.addEventListener('click', () => {
  void (async () => {
    const tabs = await adapter.queryTabs({ active: true, lastFocusedWindow: true });
    const self = tabs.find((tb) => tb.url === location.href) ?? tabs[0];
    if (self?.id !== null && self?.id !== undefined) {
      await adapter.updateTab(self.id, { url });
    }
  })().catch((err: unknown) => {
    console.error('TabNest: не удалось открыть адрес', err);
  });
});
