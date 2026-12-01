import { describe, it, expect, beforeEach } from 'vitest';
import { STORAGE_KEYS } from '../../src/content/selectors';
import { ensureGlobalMessagesLayoutStyles } from '../../src/content/styles';
import { showProgressModal } from '../../src/content/ui/progressModal';
import { showSettingsModal } from '../../src/content/ui/settingsModal';
import { translations } from '../../src/translations';

describe('UI modals & bug regression tests', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    localStorage.clear();
  });

  it('shows ZIP progress & cancel text accurately in ALL 9 languages (fixes broken substring heuristic)', () => {
    const locales = ['en', 'es', 'pt_BR', 'fr', 'de', 'it', 'ja', 'ko', 'zh_CN'] as const;

    for (const lang of locales) {
      document.body.innerHTML = '';
      localStorage.setItem(STORAGE_KEYS.language, lang);

      const modal = showProgressModal(translations[lang].compressingTitle, 5, 'zip');
      const bodyText = document.body.textContent || '';

      expect(bodyText).toContain(translations[lang].cancelZip);
      expect(bodyText).not.toContain(translations[lang].cancelSeq);

      modal.update(2, 5);
      const expectedProgress = translations[lang].compressingProgress
        .replace('{current}', '2')
        .replace('{total}', '5');
      expect(document.body.textContent).toContain(expectedProgress);

      modal.close();
    }
  });

  it('marks Settings modal with data-tt-exporter-modal so mobile focus guard never blocks its inputs', () => {
    localStorage.setItem(STORAGE_KEYS.language, 'en');
    showSettingsModal({
      onLanguageChanged: () => {},
      onResetIndivButtonsVisual: () => {},
      onRefreshUI: () => {},
    });

    const modalOverlay = document.querySelector('[data-tt-exporter-modal="true"]');
    expect(modalOverlay).not.toBeNull();
    expect(modalOverlay?.querySelector('input[type="number"]')).not.toBeNull();
    expect(modalOverlay?.querySelector('select')).not.toBeNull();
  });

  it('injects global #121212 header and 48px circular avatar rules once without duplicates', () => {
    ensureGlobalMessagesLayoutStyles();
    ensureGlobalMessagesLayoutStyles();

    const styles = document.querySelectorAll('#tt-messages-layout-styles');
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toContain('#121212 !important');
    expect(styles[0].textContent).toContain('width: 48px !important');
    expect(styles[0].textContent).toContain('border-radius: 50% !important');
  });
});
