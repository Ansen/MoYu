import React from 'react';
import { useI18n } from '../../i18n';

/**
 * Sub-component for export pages and paragraph marker settings
 */
export default function ExportSettingsSection({
  exportPages,
  setExportPages
}) {
  const { t } = useI18n();

  return (
    <div className="space-y-2 pt-2 border-t border-line-default">
      <label className="font-bold text-ink-primary flex items-center gap-2">
        <span className="w-1.5 h-3.5 bg-emerald-500 rounded-full inline-block"></span>
        {t('generator.exportOptions')}
      </label>
      <div className="space-y-2">
        <div className="flex items-center justify-between p-2.5 rounded-xl bg-surface-subtle border border-line-default">
          <div className="flex flex-col">
            <span className="text-[15px] text-ink-base font-medium">
              {t('generator.exportPages')}
            </span>
            <span className="text-[12px] text-ink-muted">
              {t('generator.pdfExport.desc')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min="1"
              max="1000"
              value={exportPages}
              onChange={(e) => setExportPages(Math.max(1, parseInt(e.target.value) || 1))}
              className="w-24 h-8 px-2.5 text-[15px] font-mono text-right bg-surface-input border border-line-strong rounded-lg text-ink-primary focus:outline-hidden focus:border-indigo-400 dark:focus:border-indigo-500 transition-colors shadow-2xs"
            />
            <span className="text-[13px] text-ink-secondary">{t('reader.pages.unit', '页')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
