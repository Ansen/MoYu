import React from 'react';
import {
  Printer,
  Download,
  RefreshCw,
  Check,
  ChevronLeft,
  FileText,
  BookOpen,
  Layers,
  Hash,
  Type,
  Music,
  FolderOpen
} from 'lucide-react';
import { useI18n } from '../../i18n';
import ToggleSwitch from '../common/ToggleSwitch';

// 导出格式卡片静态配置（使用完整 Tailwind 类名确保打包保留）
const FORMAT_CARDS = [
  {
    key: 'pdf',
    Icon: Printer,
    shortLabel: 'PDF',
    descKey: 'generator.ready.pdfDesc',
    descFallback: undefined,
    activeCardCls:
      'border-emerald-500/80 dark:border-emerald-600/80 bg-emerald-50/35 dark:bg-emerald-950/20 ring-1 ring-emerald-500/20',
    activeIconCls: 'bg-emerald-500 text-white shadow-xs',
    badgeCls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300',
    activeCheckCls: 'bg-emerald-500 border-emerald-500 text-white shadow-2xs'
  },
  {
    key: 'epub',
    Icon: BookOpen,
    shortLabel: 'EPUB',
    descKey: 'generator.ready.epubDesc',
    descFallback: undefined,
    activeCardCls:
      'border-indigo-500/80 dark:border-indigo-600/80 bg-indigo-50/35 dark:bg-indigo-950/20 ring-1 ring-indigo-500/20',
    activeIconCls: 'bg-indigo-500 text-white shadow-xs',
    badgeCls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300',
    activeCheckCls: 'bg-indigo-500 border-indigo-500 text-white shadow-2xs'
  },
  {
    key: 'audio',
    Icon: Music,
    shortLabel: null,
    descKey: 'generator.ready.audioDesc',
    descFallback: '离线莫尔斯音频，手机/随身听可同步显示电报',
    activeCardCls:
      'border-sky-500/80 dark:border-sky-600/80 bg-sky-50/35 dark:bg-sky-950/20 ring-1 ring-sky-500/20',
    activeIconCls: 'bg-sky-500 text-white shadow-xs',
    badgeCls: 'bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300',
    activeCheckCls: 'bg-sky-500 border-sky-500 text-white shadow-2xs'
  }
];

/**
 * 步骤 2 视图：报底数据集就绪与多格式（PDF / EPUB / WAV+LRC）联合导出
 */
export default function TelegramReadyView({
  dataset,
  selectedFormats = { pdf: true, epub: true, audio: true },
  audioFormat = 'mp3',
  bitrateKbps = 96,
  splitAudioByPage = true,
  activeFormat = null,
  exported = { pdf: false, epub: false, audio: false },
  onToggleFormat,
  onChangeAudioFormat,
  onChangeBitrate,
  onToggleSplitAudioByPage,
  onExportSelected,
  onRegenerate,
  onBackToConfig,
  onClose
}) {
  const { t, activeLang } = useI18n();
  const isEn = activeLang === 'en';

  if (!dataset) return null;

  const { totalPages, totalGroups, totalChars, previewRows = [], title } = dataset;
  const audioLabel = audioFormat.toUpperCase();
  const isAudioEnabled = Boolean(selectedFormats.audio);
  const isGenerating = activeFormat === 'generating';
  const isExporting = activeFormat === 'pdf' || activeFormat === 'epub' || activeFormat === 'audio';
  const isBusy = isGenerating || isExporting;
  const isAudioControlDisabled = !isAudioEnabled || isExporting;

  const selectedKeys = FORMAT_CARDS.map((c) => c.key).filter((key) => Boolean(selectedFormats[key]));
  const hasSelection = selectedKeys.length > 0;
  const allSelectedExported = hasSelection && selectedKeys.every((key) => Boolean(exported[key]));

  const getExportButtonLabel = () => {
    if (isExporting) return t('generator.btn.exporting');
    if (!hasSelection) return isEn ? 'Select Format to Export' : '请勾选导出格式';
    if (selectedKeys.length > 1) {
      return isEn
        ? `Export Selected (${selectedKeys.length} Formats)`
        : `一键导出已勾选 (${selectedKeys.length} 种格式)`;
    }
    if (selectedKeys[0] === 'pdf') return t('generator.btn.exportPdf');
    if (selectedKeys[0] === 'epub') return t('generator.btn.exportEpub');
    return t('generator.btn.exportAudio', { format: audioLabel }, `导出音频 (${audioLabel})`);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col justify-between overflow-hidden animate-in fade-in zoom-in-98 duration-200">
      <div className="flex-1 px-5 py-2.5 space-y-2.5 overflow-y-auto custom-scrollbar select-none">
        {/* 数据集摘要头部 */}
        <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-orange-50/70 dark:bg-orange-500/10 border border-orange-200/80 dark:border-orange-500/30">
          <div className="flex items-center gap-2.5">
            <span className="flex h-2.5 w-2.5 rounded-full bg-orange-500 ring-4 ring-orange-200 dark:ring-orange-500/20" />
            <div>
              <div className="font-bold text-[15px] text-ink-primary flex items-center gap-2">
                <span>{title}</span>
              </div>
              <p className="text-[12px] text-ink-secondary mt-0.5">{t('generator.ready.tip')}</p>
            </div>
          </div>
        </div>

        {/* 三项核心指标 */}
        <div className="grid grid-cols-3 gap-2.5">
          {[
            {
              key: 'pages',
              Icon: Layers,
              iconCls: 'bg-orange-100/70 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400',
              label: t('generator.ready.pages'),
              value: totalPages,
              unit: t('generator.ready.unitPages', '页')
            },
            {
              key: 'groups',
              Icon: Hash,
              iconCls: 'bg-indigo-100/70 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400',
              label: t('generator.ready.groups'),
              value: totalGroups,
              unit: t('generator.ready.unitGroups', '组')
            },
            {
              key: 'chars',
              Icon: Type,
              iconCls: 'bg-emerald-100/70 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
              label: t('generator.ready.chars'),
              value: totalChars,
              unit: t('generator.ready.unitChars', '字')
            }
          ].map(({ key, Icon, iconCls, label, value, unit }) => (
            <div key={key} className="p-2.5 rounded-xl bg-surface-subtle border border-line-default flex items-center gap-2.5">
              <div className={`p-2 rounded-lg ${iconCls}`}>
                <Icon size={16} />
              </div>
              <div>
                <div className="text-[11px] text-ink-muted font-medium">{label}</div>
                <div className="text-[16px] font-bold font-mono text-ink-primary leading-tight">
                  {value} <span className="text-[12px] font-normal text-ink-muted">{unit}</span>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* 首屏报底预览 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[12px] text-ink-secondary font-medium px-0.5">
            <span className="flex items-center gap-1.5">
              <FileText size={13} className="text-orange-500" />
              <span>{t('generator.ready.preview')}</span>
            </span>
            <span className="font-mono text-[11px] text-ink-muted">Page 1 / Line 01-03</span>
          </div>

          <div className="px-3.5 py-2.5 rounded-xl bg-slate-900 dark:bg-surface-input text-slate-200 border border-slate-800 dark:border-line-default shadow-inner font-mono text-[13px] leading-relaxed select-text space-y-0.5">
            {previewRows.map((row, idx) => (
              <div key={idx} className="flex items-center gap-3">
                <span className="text-slate-500 dark:text-slate-600 select-none text-[11px] w-5 text-right font-medium">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <div className="flex-1 flex gap-3 text-slate-200 tracking-wider">
                  {row.map((group, gIdx) => (
                    <span key={gIdx} className="font-bold hover:text-orange-400 transition-colors">
                      {group}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 多格式勾选导出卡片 */}
        <div className="space-y-2 pt-0.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[12px] font-semibold text-ink-secondary uppercase tracking-wider">
              {t('generator.exportOptions')}
            </span>
            <span className="text-[11px] text-ink-muted">
              {isEn ? 'Select formats to export together' : '勾选格式，一键同时生成同名文件'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {FORMAT_CARDS.map((card) => {
              const { key, Icon } = card;
              const isSelected = Boolean(selectedFormats[key]);
              const isDone = Boolean(exported[key]);
              return (
                <div
                  key={key}
                  role="checkbox"
                  aria-checked={isSelected}
                  tabIndex={0}
                  onClick={() => !isExporting && onToggleFormat?.(key)}
                  onKeyDown={(e) => {
                    if ((e.key === ' ' || e.key === 'Enter') && !isExporting) {
                      e.preventDefault();
                      onToggleFormat?.(key);
                    }
                  }}
                  className={`p-2.5 rounded-xl border transition-all cursor-pointer flex flex-col gap-1.5 shadow-xs select-none ${
                    isSelected
                      ? card.activeCardCls
                      : 'border-line-default bg-surface-elevated opacity-70 hover:opacity-100 hover:border-line-strong'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className={`p-1.5 rounded-lg shrink-0 transition-colors ${
                          isSelected ? card.activeIconCls : 'bg-surface-muted text-ink-muted'
                        }`}
                      >
                        <Icon size={15} />
                      </div>
                      <span className="font-bold text-[14px] text-ink-primary truncate">
                        {key === 'audio' ? audioLabel : card.shortLabel}
                      </span>
                      {isDone && (
                        <span
                          className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 ${card.badgeCls}`}
                        >
                          <Check size={9} className="stroke-[3]" />
                          {t('generator.ready.exported', '已导出')}
                        </span>
                      )}
                    </div>

                    <div
                      className={`w-4.5 h-4.5 rounded-md border flex items-center justify-center shrink-0 transition-all ${
                        isSelected ? card.activeCheckCls : 'border-line-strong bg-surface-input'
                      }`}
                    >
                      {isSelected && <Check size={12} className="stroke-[3]" />}
                    </div>
                  </div>

                  <div className="text-[11.5px] text-ink-secondary leading-snug truncate">
                    {key === 'audio'
                      ? audioFormat === 'wav'
                        ? t('generator.ready.wavDescShort', '无损音频 · PCM · 含 LRC')
                        : t('generator.ready.mp3DescShort', { bitrate: bitrateKbps }, `离线音频 · ${bitrateKbps}k · 含 LRC`)
                      : t(card.descKey, card.descFallback)}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 音频导出选项面板：常驻展示防止布局跳动，未勾选音频时置灰禁用 */}
          <div
            className={`rounded-xl border transition-opacity ${
              isAudioEnabled
                ? 'border-sky-200/80 dark:border-sky-800/50 bg-sky-50/40 dark:bg-sky-950/20'
                : 'border-line-default bg-surface-subtle opacity-50'
            }`}
          >
            {/* Row 1：输出格式 & MP3 比特率（复用 BatchMp3Modal 风格） */}
            <div className="px-3.5 py-2 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-ink-base shrink-0">
                  {t('generator.ready.audioFormatLabel', '音频格式')}
                </span>
                <div className="flex items-center p-0.5 rounded-lg bg-surface-muted border border-line-default">
                  {['mp3', 'wav'].map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      disabled={isAudioControlDisabled}
                      onClick={() => onChangeAudioFormat?.(fmt)}
                      className={`px-2.5 py-0.5 rounded-md text-[11.5px] font-mono uppercase transition-all cursor-pointer disabled:cursor-not-allowed ${
                        audioFormat === fmt
                          ? 'bg-surface-elevated text-sky-600 dark:text-sky-300 font-semibold shadow-2xs'
                          : 'text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>

              {audioFormat === 'mp3' ? (
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-medium text-ink-base shrink-0">
                    {t('batchMp3.params.bitrate', 'MP3 比特率')}
                  </span>
                  <div className="flex items-center p-0.5 rounded-lg bg-surface-muted border border-line-default">
                    {[64, 96, 128].map((kbps) => (
                      <button
                        key={kbps}
                        type="button"
                        disabled={isAudioControlDisabled}
                        onClick={() => onChangeBitrate?.(kbps)}
                        className={`px-2 py-0.5 rounded-md text-[11.5px] font-mono transition-all cursor-pointer disabled:cursor-not-allowed ${
                          bitrateKbps === kbps
                            ? 'bg-surface-elevated text-sky-600 dark:text-sky-300 font-semibold shadow-2xs'
                            : 'text-ink-secondary hover:text-ink-primary'
                        }`}
                      >
                        {kbps}k
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <span className="text-[11.5px] font-mono text-ink-secondary px-2 py-0.5 rounded-md bg-surface-muted border border-line-default">
                  {t('batchMp3.params.wavSpec', '16-bit PCM 无损单声道')}
                </span>
              )}
            </div>

            {/* Row 2：多页时按页拆分到同名目录开关 */}
            {totalPages > 1 && (
              <div className="px-3.5 py-2 border-t border-line-subtle flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FolderOpen
                    size={14}
                    className={`shrink-0 ${isAudioEnabled ? 'text-sky-600 dark:text-sky-400' : 'text-ink-muted'}`}
                  />
                  <span className="text-[12px] font-medium text-ink-primary shrink-0">
                    {t('generator.ready.audioSplitLabel', { format: audioLabel }, `按页拆分 ${audioLabel} 到同名目录`)}
                  </span>
                  <span className="text-[11px] text-ink-secondary truncate">
                    {(() => {
                      const padWidth = Math.max(2, String(totalPages).length);
                      return splitAudioByPage
                        ? t('generator.ready.audioSplitOnDesc', {
                            count: totalPages,
                            ext: audioFormat,
                            first: `Page ${String(1).padStart(padWidth, '0')}`,
                            last: `Page ${String(totalPages).padStart(padWidth, '0')}`
                          })
                        : t('generator.ready.audioSplitOffDesc', { ext: audioFormat }, `合并为单个长 .${audioFormat}/.lrc`);
                    })()}
                  </span>
                </div>
                <ToggleSwitch
                  checked={splitAudioByPage}
                  onChange={(next) => onToggleSplitAudioByPage?.(next)}
                  disabled={isAudioControlDisabled}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 底部操作栏 */}
      <div className="shrink-0 px-5 py-3.5 bg-surface-subtle border-t border-line-default flex justify-between gap-3 items-center">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToConfig}
            disabled={isBusy}
            className="px-3 py-2 rounded-xl border border-line-strong text-ink-base hover:bg-surface-hover transition-colors text-[13px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <ChevronLeft size={15} />
            <span>{t('generator.ready.backToConfig')}</span>
          </button>

          <button
            type="button"
            onClick={onRegenerate}
            disabled={isBusy}
            className="px-3 py-2 rounded-xl border border-line-strong text-ink-base hover:bg-surface-hover transition-colors text-[13px] font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={isGenerating ? 'animate-spin text-orange-500' : ''} />
            <span>{t('generator.ready.regenerate')}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {allSelectedExported && (
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="px-4 py-2 rounded-xl border border-line-strong text-ink-base hover:bg-surface-hover transition-colors text-[13px] font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Check size={14} />
              <span>{t('generator.ready.done')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onExportSelected}
            disabled={!hasSelection || isBusy}
            className={`px-5 py-2 rounded-xl transition-all text-[14px] font-medium flex items-center gap-1.5 shadow-xs cursor-pointer ${
              !hasSelection || isExporting
                ? 'bg-surface-muted text-ink-muted cursor-not-allowed'
                : allSelectedExported
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white hover:shadow-md'
                  : 'bg-orange-500 hover:bg-orange-600 text-white hover:shadow-md'
            }`}
          >
            {isExporting ? (
              <RefreshCw size={15} className="animate-spin" />
            ) : allSelectedExported ? (
              <Check size={15} className="stroke-[2.5]" />
            ) : (
              <Download size={15} />
            )}
            <span>
              {allSelectedExported && !isExporting
                ? `${t('generator.ready.exported')} · ${t('generator.ready.reExport')}`
                : getExportButtonLabel()}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
