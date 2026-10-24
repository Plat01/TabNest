// Раздел «Топ сайтов» (4.3, С-Б6): рейтинг сайта (переключения, время, очки),
// раскрытие «Страницы сайта», сброс статистики с подтверждением.

import { sendCommand } from '../common/rpc.ts';
import { STRINGS } from '../common/i18n.ts';
import { scoreOf } from '../../core/stats.ts';
import { SiteStat } from '../../core/types.ts';

export interface StatsActions {
  onError: (message: string) => void;
}

function formatMinutes(activeMs: number): number {
  return Math.round(activeMs / 60_000);
}

export async function renderStatsBox(
  container: HTMLElement,
  sessionId: string,
  actions: StatsActions,
): Promise<void> {
  const stats = await sendCommand<SiteStat[]>('stats', { sessionId });
  container.textContent = '';

  const resetBtn = document.createElement('button');
  resetBtn.textContent = STRINGS.resetStats;
  resetBtn.addEventListener('click', () => {
    if (!window.confirm(STRINGS.confirmResetStats)) return;
    sendCommand('reset-stats', { sessionId })
      .then(() => void renderStatsBox(container, sessionId, actions))
      .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
  });
  const btnRow = document.createElement('div');
  btnRow.className = 'btn-row';
  btnRow.append(resetBtn);
  container.append(btnRow);

  if (stats.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'meta';
    empty.textContent = 'Статистики пока нет.';
    container.append(empty);
    return;
  }

  stats.forEach((site, position) => {
    const details = document.createElement('details');
    details.className = 'version';
    const summary = document.createElement('summary');
    summary.textContent = `${position + 1}. ${site.siteKey} — ${STRINGS.statsSwitches(site.switches)}, ${STRINGS.statsMinutes(formatMinutes(site.activeMs))}, ${STRINGS.statsScore(Math.round(scoreOf(site.switches, site.activeMs) * 10) / 10)}`;
    details.append(summary);

    const body = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'section-title';
    title.textContent = STRINGS.sitePages;
    body.append(title);
    for (const page of site.pages) {
      const line = document.createElement('div');
      line.className = 'tab-line';
      const label = document.createElement('span');
      label.className = 'tab-url';
      label.textContent = page.url;
      const agg = document.createElement('span');
      agg.className = 'meta';
      agg.textContent = `${page.switches} / ${formatMinutes(page.activeMs)} мин`;
      line.append(label, agg);
      body.append(line);
    }
    details.append(body);
    container.append(details);
  });
}
