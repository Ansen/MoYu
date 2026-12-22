import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { save } from '@tauri-apps/plugin-dialog';
import {
  X,
  Sparkles,
  CheckCircle2,
  Dices,
  CaseSensitive,
  Shuffle,
  Radio,
  Check,
  Layers,
  Play,
  RefreshCw
} from 'lucide-react';
import { useI18n } from '../i18n';
import Modal from './common/Modal';
import GroupLengthSelector from './generator/GroupLengthSelector';
import TelegramReadyView from './generator/TelegramReadyView';
import { generateTelegramPages } from '../utils/morse/structuredRandom';
import { MORSE_AUDIO_CONFIG, clampWpm, clampFreq } from '../config/morseAudio';
import { sanitizeFilename, runConcurrent } from '../utils/runtime';
import { joinPath } from '../utils/batchNaming';

// 组长与组数统一边界（与 GroupLengthSelector 共用）
const GROUP_LENGTH_MIN = 2;
const GROUP_LENGTH_MAX = 10;
const MAX_CUSTOM_GROUP_COUNT = 2000;

const INITIAL_CONFIG = {
  presetMode: 'mixed', // 'numbers' | 'letters' | 'mixed' | 'callsigns'
  includeSymbols: false,
  includeCallsignSuffix: false,
  groupLength: 5,
  isCustomLength: false,
  customLengthInput: '5',
  maxDigitsPerGroup: 1,
  isCustomMaxDigits: false,
  customMaxDigitsInput: '3',
  groupCount: 100,
  isCustomCount: false,
  customCountInput: '200',
  noAdjacentDup: true,
  selectedDigitSlots: [], // 0-based
  digitSlotsInput: '',
  exportPages: 40
};

const INITIAL_EXPORT_STATE = {
  selectedFormats: { pdf: true, epub: true, audio: true },
  audioFormat: 'mp3', // 'mp3' | 'wav'
  bitrateKbps: 96,
  splitAudioByPage: true,
  activeFormat: null, // null | 'generating' | 'pdf' | 'epub' | 'audio'
  progressType: 'pdf', // 'pdf' | 'epub' | 'audio'
  exported: { pdf: false, epub: false, audio: false },
  progress: null // null | { current, total, percent, text }
};

const MODE_OPTIONS = [
  { id: 'numbers', Icon: Dices, iconSize: 15 },
  { id: 'letters', Icon: CaseSensitive, iconSize: 16 },
  { id: 'mixed', Icon: Shuffle, iconSize: 14 },
  { id: 'callsigns', Icon: Radio, iconSize: 14 }
];

const SAVE_DIALOG_FILTERS = {
  pdf: { name: 'PDF Document', ext: 'pdf' },
  epub: { name: 'EPUB eBook', ext: 'epub' },
  mp3: { name: 'MP3 Audio', ext: 'mp3' },
  wav: { name: 'WAV Audio', ext: 'wav' }
};

function buildPreviewRows(pageGroups = []) {
  const first15 = pageGroups.slice(0, 15).map((g) => (Array.isArray(g) ? g.join('') : g));
  const rows = [];
  for (let i = 0; i < first15.length; i += 5) {
    rows.push(first15.slice(i, i + 5));
  }
  return rows;
}

function readAudioExportPrefs() {
  const rawSpeed = localStorage.getItem('pref_morse_speed');
  const rawFreq = localStorage.getItem('pref_morse_freq');
  return {
    wpm: rawSpeed ? clampWpm(rawSpeed) : MORSE_AUDIO_CONFIG.WPM.DEFAULT,
    freq: rawFreq ? clampFreq(rawFreq) : MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT,
    numberMode: localStorage.getItem('pref_number_mode') || 'long'
  };
}

export default function GeneratorModal({ isOpen, onClose, onGenerate }) {
  const { t, activeLang } = useI18n();
  const isEn = activeLang === 'en';

  const [config, setConfig] = useState(INITIAL_CONFIG);
  const [generatedDataset, setGeneratedDataset] = useState(null);
  const [exportState, setExportState] = useState(INITIAL_EXPORT_STATE);

  const progressTimerRef = useRef(null);
  const yieldTimerRef = useRef(null);
  const mountedRef = useRef(true);

  const clearTimers = useCallback(() => {
    if (progressTimerRef.current !== null) {
      clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    if (yieldTimerRef.current !== null) {
      clearTimeout(yieldTimerRef.current);
      yieldTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
    };
  }, [clearTimers]);

  const updateConfig = useCallback((patch) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const effectiveGroupCount = config.isCustomCount
    ? Math.min(MAX_CUSTOM_GROUP_COUNT, Math.max(1, parseInt(config.customCountInput, 10) || 100))
    : config.groupCount;

  // 推荐字长：纯字母与混合默认 5 位，纯数字与呼号默认 4 位
  const recommendedLength = config.presetMode === 'letters' || config.presetMode === 'mixed' ? 5 : 4;

  const effectiveLength = useMemo(() => {
    if (config.isCustomLength) {
      const parsed = parseInt(config.customLengthInput, 10);
      const fallback = recommendedLength;
      return Math.max(GROUP_LENGTH_MIN, Math.min(GROUP_LENGTH_MAX, Number.isNaN(parsed) ? fallback : parsed));
    }
    return config.groupLength;
  }, [config.isCustomLength, config.customLengthInput, config.groupLength, recommendedLength]);

  const maxAllowedDigits = Math.max(1, effectiveLength - 2);

  const effectiveMaxDigits = useMemo(() => {
    const raw = config.isCustomMaxDigits
      ? parseInt(config.customMaxDigitsInput, 10) || 1
      : config.maxDigitsPerGroup;
    return Math.min(Math.max(1, raw), maxAllowedDigits);
  }, [config.isCustomMaxDigits, config.customMaxDigitsInput, config.maxDigitsPerGroup, maxAllowedDigits]);

  const effectiveDigitSlots = useMemo(() => {
    if (config.presetMode !== 'mixed' || !config.selectedDigitSlots.length) return [];
    return config.selectedDigitSlots
      .filter((s) => s >= 0 && s < effectiveLength)
      .slice(0, effectiveMaxDigits);
  }, [config.presetMode, config.selectedDigitSlots, effectiveLength, effectiveMaxDigits]);

  const pool = useMemo(() => {
    const chars =
      config.presetMode === 'numbers'
        ? '0123456789'.split('')
        : config.presetMode === 'letters'
          ? 'abcdefghijklmnopqrstuvwxyz'.split('')
          : '0123456789abcdefghijklmnopqrstuvwxyz'.split('');
    if (config.includeSymbols) {
      chars.push('/', '?', ',', '.', '=');
    }
    return chars;
  }, [config.presetMode, config.includeSymbols]);

  const isGenerating = exportState.activeFormat === 'generating';
  const isBusy = exportState.activeFormat !== null;

  // 切换主模式时自动恢复推荐字长并清空固定数字槽位
  const handleSelectPresetMode = (mode) => {
    updateConfig({
      presetMode: mode,
      isCustomLength: false,
      groupLength: mode === 'letters' || mode === 'mixed' ? 5 : 4,
      selectedDigitSlots: [],
      digitSlotsInput: ''
    });
  };

  // 重置预览与导出状态并关闭
  const handleClose = useCallback(() => {
    if (isBusy) return;
    clearTimers();
    setGeneratedDataset(null);
    setExportState((prev) => ({
      ...INITIAL_EXPORT_STATE,
      selectedFormats: prev.selectedFormats
    }));
    onClose();
  }, [isBusy, clearTimers, onClose]);

  // 统一标题构建（单页直练与批量导出共用）
  const buildDatasetTitle = (includePages) => {
    const typeMap = {
      numbers: t('generator.title.numbers'),
      letters: t('generator.title.letters'),
      mixed: t('generator.title.mixed'),
      callsigns: t('generator.title.callsigns')
    };
    const typeDesc = typeMap[config.presetMode] || t('generator.title.mixed');

    if (config.presetMode === 'callsigns') {
      const suffixTag = config.includeCallsignSuffix ? ` ${t('generator.title.withSymbols')}` : '';
      return `${typeDesc} (${effectiveGroupCount} ${t('generator.title.groups')}${suffixTag})`;
    }

    const suffix = config.includeSymbols ? ` ${t('generator.title.withSymbols')}` : '';
    const digitsInfo =
      config.presetMode === 'mixed' ? ` · ${t('generator.title.maxDigits', { count: effectiveMaxDigits })}` : '';
    const slotInfo =
      config.presetMode === 'mixed' && effectiveDigitSlots.length > 0
        ? ` ${t('generator.title.slotInfo', { slots: effectiveDigitSlots.map((s) => s + 1).join(',') })}`
        : '';
    const countPart = includePages
      ? `${config.exportPages} ${t('reader.pages.unit', '页')}`
      : `${effectiveGroupCount} ${t('generator.title.groups')}`;

    return `${typeDesc} (${effectiveLength} ${t('generator.title.chars')}${digitsInfo}${slotInfo} · ${countPart}${suffix})`;
  };

  // 调用统一多页报底生成器
  const buildPages = (pageCount, onPageProgress) =>
    generateTelegramPages({
      pageCount,
      presetMode: config.presetMode,
      charsPerGroup: effectiveLength,
      maxDigitsPerGroup: config.presetMode === 'mixed' ? effectiveMaxDigits : null,
      groupCount: effectiveGroupCount,
      includeCallsignSuffix: config.includeCallsignSuffix,
      pool,
      noAdjacentDup: config.noAdjacentDup,
      digitSlots: config.presetMode === 'mixed' && effectiveDigitSlots.length > 0 ? effectiveDigitSlots : null,
      onPageProgress
    });

  // 直接进入 1 页快速练习
  const handleStartPracticeDirect = () => {
    const title = buildDatasetTitle(false);
    if (config.presetMode === 'callsigns') {
      onGenerate({
        mode: 'callsigns',
        groupCount: effectiveGroupCount,
        includeCallsignSuffix: config.includeCallsignSuffix,
        title
      });
    } else {
      onGenerate({
        mode: 'custom',
        pool,
        charsPerGroup: effectiveLength,
        maxDigitsPerGroup: config.presetMode === 'mixed' ? effectiveMaxDigits : null,
        digitSlots: config.presetMode === 'mixed' && effectiveDigitSlots.length > 0 ? effectiveDigitSlots : null,
        groupCount: effectiveGroupCount,
        allowAdjacentDuplicate: !config.noAdjacentDup,
        customProfile: true,
        title
      });
    }
    handleClose();
  };

  // 步骤 1 -> 步骤 2：仅即时生成首页用于轻量预览，全量多页在用户确认保存路径后再生成
  const handlePrepareExportView = () => {
    clearTimers();
    const firstPageGroups = buildPages(1)[0] || [];
    const totalGroups = config.exportPages * effectiveGroupCount;
    const avgLen = config.presetMode === 'callsigns' ? 6 : effectiveLength;

    setGeneratedDataset({
      firstPageGroups,
      pages: null,
      totalPages: config.exportPages,
      totalGroups,
      totalChars: totalGroups * avgLen,
      previewRows: buildPreviewRows(firstPageGroups),
      title: buildDatasetTitle(true)
    });
    setExportState((prev) => ({
      ...prev,
      activeFormat: null,
      exported: { pdf: false, epub: false, audio: false },
      progress: null
    }));
  };

  const handleToggleFormat = (fmt) => {
    setExportState((prev) => ({
      ...prev,
      selectedFormats: {
        ...prev.selectedFormats,
        [fmt]: !prev.selectedFormats[fmt]
      }
    }));
  };

  const handleChangeAudioFormat = (fmt) => {
    setExportState((prev) => ({
      ...prev,
      audioFormat: fmt === 'wav' ? 'wav' : 'mp3',
      exported: { ...prev.exported, audio: false }
    }));
  };

  const handleChangeBitrate = (kbps) => {
    setExportState((prev) => ({
      ...prev,
      bitrateKbps: kbps,
      exported: { ...prev.exported, audio: false }
    }));
  };

  const handleToggleSplitAudioByPage = (next) => {
    setExportState((prev) => ({
      ...prev,
      splitAudioByPage: Boolean(next),
      exported: { ...prev.exported, audio: false }
    }));
  };

  // 确认保存路径后按需生成（或复用）全量多页报底数据
  const ensureFullPagesGenerated = async (progressScale = 0.7) => {
    if (generatedDataset?.pages && generatedDataset.pages.length === config.exportPages) {
      return generatedDataset.pages;
    }

    if (config.exportPages === 1 && generatedDataset?.firstPageGroups) {
      const singlePages = [generatedDataset.firstPageGroups];
      const actualChars = generatedDataset.firstPageGroups.reduce((s, g) => s + g.length, 0);
      setGeneratedDataset((prev) => (prev ? { ...prev, pages: singlePages, totalChars: actualChars } : prev));
      return singlePages;
    }

    setExportState((prev) => ({
      ...prev,
      activeFormat: 'generating',
      progress: {
        current: 1,
        total: config.exportPages,
        percent: 5,
        text: (t('generator.pdfExport.generating') || '正在生成第 {current} / {total} 页报底...')
          .replace('{current}', 1)
          .replace('{total}', config.exportPages)
      }
    }));

    // 让出一次渲染机会以便进度条可见
    await new Promise((resolve) => {
      yieldTimerRef.current = setTimeout(() => {
        yieldTimerRef.current = null;
        resolve();
      }, 0);
    });

    const pages = buildPages(config.exportPages, (current, total) => {
      if (!mountedRef.current) return;
      if (current === total || current % 2 === 0) {
        const percent = Math.max(5, Math.round((current / Math.max(1, total)) * 100 * progressScale));
        setExportState((prev) => ({
          ...prev,
          progress: {
            current,
            total,
            percent,
            text: (t('generator.pdfExport.generating') || '正在生成第 {current} / {total} 页报底...')
              .replace('{current}', current)
              .replace('{total}', total)
          }
        }));
      }
    });

    const actualChars = pages.reduce((sum, p) => sum + p.reduce((s, g) => s + g.length, 0), 0);
    if (mountedRef.current) {
      setGeneratedDataset((prev) =>
        prev
          ? {
              ...prev,
              firstPageGroups: pages[0] || prev.firstPageGroups,
              previewRows: buildPreviewRows(pages[0] || prev.firstPageGroups),
              pages,
              totalChars: actualChars
            }
          : prev
      );
    }
    return pages;
  };

  // 统一导出流程：先弹单次保存对话框，再生成全量数据，最后按勾选项写入同名多格式文件
  const handleExportSelected = async () => {
    if (!generatedDataset) return;
    const selectedList = ['pdf', 'epub', 'audio'].filter((fmt) => exportState.selectedFormats[fmt]);
    if (selectedList.length === 0) return;

    clearTimers();
    const safeFilename = sanitizeFilename(generatedDataset.title, 'Telegram');
    const audioFormat = exportState.audioFormat === 'wav' ? 'wav' : 'mp3';
    const audioLabel = audioFormat.toUpperCase();
    const primaryFormat = selectedList[0];
    const filterKey = primaryFormat === 'audio' ? audioFormat : primaryFormat;
    const filter = SAVE_DIALOG_FILTERS[filterKey];

    try {
      const chosenPath = await save({
        filters: [{ name: filter.name, extensions: [filter.ext] }],
        defaultPath: `${safeFilename}.${filter.ext}`
      });
      if (!chosenPath) return;

      const basePath = String(chosenPath).replace(/\.(pdf|epub|wav|mp3)$/i, '');
      const targetPaths = {
        pdf: `${basePath}.pdf`,
        epub: `${basePath}.epub`,
        audio: `${basePath}.${audioFormat}`
      };

      const prepShare = selectedList.length > 1 ? 0.45 : 0.7;
      setExportState((prev) => ({ ...prev, progressType: primaryFormat }));

      const pages = await ensureFullPagesGenerated(prepShare);
      if (!mountedRef.current) return;

      const prepBasePercent = Math.round(prepShare * 100);
      const perFormatSpan = (99 - prepBasePercent) / Math.max(1, selectedList.length);
      const getFormatPercent = (fmtKey, rawPercent) => {
        const idx = selectedList.indexOf(fmtKey);
        const start = prepBasePercent + idx * perFormatSpan;
        return Math.min(99, Math.round(start + ((Number(rawPercent) || 0) / 100) * perFormatSpan));
      };

      const commonPracticeParams = {
        exportPages: generatedDataset.totalPages,
        presetMode: config.presetMode,
        effectiveLength,
        effectiveMaxDigits,
        effectiveGroupCount,
        includeCallsignSuffix: config.includeCallsignSuffix,
        pool,
        noAdjacentDup: config.noAdjacentDup,
        digitSlots: config.presetMode === 'mixed' && effectiveDigitSlots.length > 0 ? effectiveDigitSlots : null,
        title: generatedDataset.title,
        t,
        generatedPages: pages
      };

      for (const fmt of selectedList) {
        if (!mountedRef.current) return;
        setExportState((prev) => ({ ...prev, activeFormat: fmt, progressType: fmt }));

        if (fmt === 'pdf') {
          const { exportPdfPractice } = await import('../services/pdfExportService');
          await exportPdfPractice({
            ...commonPracticeParams,
            onProgress: (prog) => {
              setExportState((prev) => ({
                ...prev,
                progress: { ...prog, percent: getFormatPercent('pdf', prog?.percent ?? 90) }
              }));
            },
            targetFilePath: targetPaths.pdf
          });
        } else if (fmt === 'epub') {
          const { exportEpubPractice } = await import('../services/epubExportService');
          await exportEpubPractice({
            ...commonPracticeParams,
            onProgress: (prog) => {
              setExportState((prev) => ({
                ...prev,
                progress: { ...prog, percent: getFormatPercent('epub', prog?.percent ?? 90) }
              }));
            },
            targetFilePath: targetPaths.epub
          });
        } else if (fmt === 'audio') {
          const audioPrefs = readAudioExportPrefs();
          const { exportMorseAudio, exportMorseMp3File } = await import('../services/audioExportService');
          const exportAudioFn = audioFormat === 'wav' ? exportMorseAudio : exportMorseMp3File;
          const shouldSplit = exportState.splitAudioByPage && pages.length > 1;

          if (shouldSplit) {
            const padWidth = Math.max(2, String(pages.length).length);
            const pageJobs = pages.map((pageGroups, idx) => {
              const pageLabel = `Page ${String(idx + 1).padStart(padWidth, '0')}`;
              return {
                pageLabel,
                text: pageGroups.map((g) => (Array.isArray(g) ? g.join('') : String(g))).join(' '),
                targetFilePath: joinPath(basePath, `${pageLabel}.${audioFormat}`)
              };
            });
            let done = 0;
            const total = pageJobs.length;
            setExportState((prev) => ({
              ...prev,
              progress: {
                current: 0,
                total,
                percent: getFormatPercent('audio', 5),
                text: t('generator.audioExport.splitting', { format: audioLabel, current: 0, total })
              }
            }));

            await runConcurrent(pageJobs, 4, async (job) => {
              await exportAudioFn({
                text: job.text,
                wpm: audioPrefs.wpm,
                freq: audioPrefs.freq,
                numberMode: audioPrefs.numberMode,
                title: `${generatedDataset.title} - ${job.pageLabel}`,
                includeLrc: true,
                bitrateKbps: exportState.bitrateKbps,
                targetFilePath: job.targetFilePath
              });
              done += 1;
              if (mountedRef.current) {
                setExportState((prev) => ({
                  ...prev,
                  progress: {
                    current: done,
                    total,
                    percent: getFormatPercent('audio', Math.round((done / total) * 100)),
                    text: t('generator.audioExport.splitting', { format: audioLabel, current: done, total })
                  }
                }));
              }
            });
          } else {
            const fullPracticeText = pages
              .map((p) => p.map((g) => (Array.isArray(g) ? g.join('') : String(g))).join(' '))
              .join('\n\n');
            await exportAudioFn({
              text: fullPracticeText,
              wpm: audioPrefs.wpm,
              freq: audioPrefs.freq,
              numberMode: audioPrefs.numberMode,
              title: generatedDataset.title,
              includeLrc: true,
              bitrateKbps: exportState.bitrateKbps,
              onProgress: (prog) => {
                setExportState((prev) => ({
                  ...prev,
                  progress: { ...prog, percent: getFormatPercent('audio', prog?.percent ?? 70) }
                }));
              },
              targetFilePath: targetPaths.audio
            });
          }
        }

        if (mountedRef.current) {
          setExportState((prev) => ({
            ...prev,
            exported: { ...prev.exported, [fmt]: true }
          }));
        }
      }

      const exportedLabels = selectedList.map((f) => (f === 'audio' ? audioLabel : f.toUpperCase()));
      let successText = '';
      if (exportedLabels.length > 1) {
        successText = isEn
          ? `Successfully exported ${exportedLabels.join(' & ')} files!`
          : `已同时导出同名 ${exportedLabels.join('、')} 文件！`;
      } else if (selectedList[0] === 'audio') {
        successText = exportState.splitAudioByPage && pages.length > 1
          ? t('generator.audioExport.splitSuccessToast', { format: audioLabel, count: pages.length })
          : isEn
            ? `Morse ${audioLabel} audio & synced LRC lyrics exported successfully!`
            : `${audioLabel} 音频与同步歌词导出成功！`;
      } else if (selectedList[0] === 'pdf') {
        successText = t('generator.pdfExport.successToast');
      } else {
        successText = t('generator.epubExport.successToast');
      }

      if (mountedRef.current) {
        setExportState((prev) => ({
          ...prev,
          activeFormat: null,
          progress: {
            current: config.exportPages,
            total: config.exportPages,
            percent: 100,
            text: successText
          }
        }));
        progressTimerRef.current = setTimeout(() => {
          progressTimerRef.current = null;
          if (mountedRef.current) {
            setExportState((prev) => ({ ...prev, progress: null }));
          }
        }, 2600);
      }
    } catch (e) {
      console.error('Export error:', e);
      if (mountedRef.current) {
        setExportState((prev) => ({ ...prev, activeFormat: null, progress: null }));
      }
    }
  };

  const handleBackToConfig = () => {
    clearTimers();
    setGeneratedDataset(null);
    setExportState((prev) => ({ ...prev, activeFormat: null, progress: null }));
  };

  const activePillCls =
    'border-orange-400 dark:border-orange-500/60 bg-orange-50/70 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400 font-semibold shadow-xs';
  const inactivePillCls = 'border-line-default hover:bg-surface-hover text-ink-secondary';

  const progressBarGradient =
    exportState.progressType === 'pdf'
      ? 'bg-gradient-to-r from-emerald-500 via-teal-600 to-emerald-600'
      : exportState.progressType === 'audio'
        ? 'bg-gradient-to-r from-sky-500 via-cyan-600 to-sky-600'
        : 'bg-gradient-to-r from-indigo-500 via-indigo-600 to-purple-600';

  const header = (
    <div className="shrink-0 h-12 flex items-center justify-between px-5 bg-surface-subtle border-b border-line-default">
      <div className="flex items-center gap-2 font-bold text-[16px] text-ink-primary">
        {generatedDataset ? (
          <>
            <CheckCircle2 size={16} className="text-emerald-500" />
            <span>{t('generator.ready.modalTitle')}</span>
          </>
        ) : (
          <>
            <Sparkles size={16} className="text-orange-500" />
            <span>{t('generator.modal.title')}</span>
          </>
        )}
      </div>
      <button
        type="button"
        onClick={handleClose}
        disabled={isBusy}
        className="p-1 rounded-md text-ink-muted hover:text-ink-primary hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <X size={17} />
      </button>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      header={header}
      disableEsc={isBusy}
      widthClass="w-[600px] max-w-[94vw] h-[640px] max-h-[calc(100vh-4rem)]"
      className="rounded-2xl animate-in zoom-in-95 duration-200"
      bodyClassName="flex-1 flex flex-col overflow-hidden"
    >
      {generatedDataset ? (
        <TelegramReadyView
          dataset={generatedDataset}
          selectedFormats={exportState.selectedFormats}
          audioFormat={exportState.audioFormat}
          bitrateKbps={exportState.bitrateKbps}
          splitAudioByPage={exportState.splitAudioByPage}
          activeFormat={exportState.activeFormat}
          exported={exportState.exported}
          onToggleFormat={handleToggleFormat}
          onChangeAudioFormat={handleChangeAudioFormat}
          onChangeBitrate={handleChangeBitrate}
          onToggleSplitAudioByPage={handleToggleSplitAudioByPage}
          onExportSelected={handleExportSelected}
          onRegenerate={handlePrepareExportView}
          onBackToConfig={handleBackToConfig}
          onClose={handleClose}
        />
      ) : (
        <>
          <div className="flex-1 p-6 space-y-5 text-[15px] text-ink-base overflow-y-auto custom-scrollbar">
            {/* 报底类型选择 */}
            <div className="space-y-2">
              <label className="font-bold text-ink-primary flex items-center gap-2">
                <span className="w-1.5 h-3.5 bg-orange-500 rounded-full inline-block" />
                {t('generator.mode.type')}
              </label>
              <div className="grid grid-cols-2 gap-3">
                {MODE_OPTIONS.map(({ id, Icon, iconSize }) => {
                  const isSelected = config.presetMode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSelectPresetMode(id)}
                      className={`h-[80px] px-3.5 rounded-xl border flex flex-col justify-center gap-1 transition-all cursor-pointer ${
                        isSelected ? activePillCls : inactivePillCls
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <div className="flex items-center gap-2 min-w-0">
                          <Icon size={iconSize} className="shrink-0" />
                          <span className="truncate text-[15px]">{t(`generator.mode.${id}`)}</span>
                        </div>
                        {isSelected && <Check size={14} className="stroke-[2.5] shrink-0" />}
                      </div>
                      <span className="text-[15px] text-ink-muted font-mono text-left">
                        {t(`generator.mode.${id}.sub`)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 组长与混合模式数字位置 */}
            <GroupLengthSelector
              config={config}
              onUpdate={updateConfig}
              bounds={{
                minLength: GROUP_LENGTH_MIN,
                maxLength: GROUP_LENGTH_MAX,
                recommendedLength,
                effectiveLength,
                maxAllowedDigits,
                effectiveMaxDigits,
                effectiveDigitSlots
              }}
            />

            {/* 每页组数 */}
            <div className="space-y-2">
              <label className="font-bold text-ink-primary flex items-center gap-2">
                <span className="w-1.5 h-3.5 bg-orange-500 rounded-full inline-block" />
                {t('generator.groupCount')}
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                {[50, 100].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => updateConfig({ groupCount: cnt, isCustomCount: false })}
                    className={`h-12 px-3 rounded-xl border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      !config.isCustomCount && config.groupCount === cnt ? activePillCls : inactivePillCls
                    }`}
                  >
                    <span>{t(`generator.groupCount.${cnt}`)}</span>
                  </button>
                ))}

                <div
                  onClick={() => updateConfig({ isCustomCount: true })}
                  className={`h-12 px-3 rounded-xl border flex items-center justify-between gap-1.5 transition-all cursor-pointer ${
                    config.isCustomCount ? activePillCls : inactivePillCls
                  }`}
                >
                  <span className="text-[16px]">{t('generator.groupLength.custom')}</span>
                  <input
                    type="number"
                    min={1}
                    max={MAX_CUSTOM_GROUP_COUNT}
                    value={config.customCountInput}
                    onFocus={() => updateConfig({ isCustomCount: true })}
                    onChange={(e) => updateConfig({ isCustomCount: true, customCountInput: e.target.value })}
                    className="w-16 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none text-center bg-surface-input border border-line-strong rounded px-1 py-0.5 text-[16px] font-mono text-ink-primary focus:outline-hidden"
                  />
                </div>
              </div>
            </div>

            {/* 高级选项 */}
            <div className="space-y-2.5">
              <label className="font-bold text-ink-primary flex items-center gap-2">
                <span className="w-1.5 h-3.5 bg-orange-500 rounded-full inline-block" />
                {t('generator.options')}
              </label>
              <div className="space-y-2 bg-surface-subtle p-3 rounded-xl border border-line-default">
                {config.presetMode === 'callsigns' ? (
                  <label className="flex items-center justify-between text-ink-base cursor-pointer select-none py-0.5">
                    <span className="text-[16px]">{t('generator.options.includeCallsignSuffix')}</span>
                    <input
                      type="checkbox"
                      checked={config.includeCallsignSuffix}
                      onChange={(e) => updateConfig({ includeCallsignSuffix: e.target.checked })}
                      className="w-4 h-4 rounded text-orange-600 accent-orange-500 cursor-pointer"
                    />
                  </label>
                ) : (
                  <>
                    <label className="flex items-center justify-between text-ink-base cursor-pointer select-none py-0.5">
                      <span className="text-[16px]">{t('generator.options.includeSymbols')}</span>
                      <input
                        type="checkbox"
                        checked={config.includeSymbols}
                        onChange={(e) => updateConfig({ includeSymbols: e.target.checked })}
                        className="w-4 h-4 rounded text-orange-600 accent-orange-500 cursor-pointer"
                      />
                    </label>
                    <div className="h-px bg-line-subtle" />
                    <label className="flex items-center justify-between text-ink-base cursor-pointer select-none py-0.5">
                      <span className="text-[16px]">{t('generator.options.noAdjacentDup')}</span>
                      <input
                        type="checkbox"
                        checked={config.noAdjacentDup}
                        onChange={(e) => updateConfig({ noAdjacentDup: e.target.checked })}
                        className="w-4 h-4 rounded text-orange-600 accent-orange-500 cursor-pointer"
                      />
                    </label>
                  </>
                )}
              </div>
            </div>

            {/* 导出页数设置 */}
            <div className="space-y-2 pt-2 border-t border-line-default">
              <label className="font-bold text-ink-primary flex items-center gap-2">
                <span className="w-1.5 h-3.5 bg-emerald-500 rounded-full inline-block" />
                {t('generator.exportOptions')}
              </label>
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-surface-subtle border border-line-default">
                <div className="flex flex-col">
                  <span className="text-[15px] text-ink-base font-medium">{t('generator.exportPages')}</span>
                  <span className="text-[12px] text-ink-muted">{t('generator.pdfExport.desc')}</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={config.exportPages}
                    onChange={(e) =>
                      updateConfig({ exportPages: Math.max(1, Math.min(1000, parseInt(e.target.value, 10) || 1)) })
                    }
                    className="w-24 h-8 px-2.5 text-[15px] font-mono text-right bg-surface-input border border-line-strong rounded-lg text-ink-primary focus:outline-hidden focus:border-indigo-400 dark:focus:border-indigo-500 transition-colors shadow-2xs"
                  />
                  <span className="text-[13px] text-ink-secondary">{t('reader.pages.unit', '页')}</span>
                </div>
              </div>
            </div>
          </div>

          {/* 底部操作栏 */}
          <div className="shrink-0 px-5 py-3.5 bg-surface-subtle border-t border-line-default flex justify-between gap-3 items-center">
            <button
              type="button"
              onClick={handleClose}
              disabled={isGenerating}
              className="px-4 py-2 rounded-xl border border-line-strong text-ink-base hover:bg-surface-hover transition-colors text-[14px] font-medium cursor-pointer"
            >
              {t('generator.btn.cancel')}
            </button>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handlePrepareExportView}
                disabled={isGenerating}
                title={t('generator.btn.generateBatchTip')}
                className="px-4 py-2 rounded-xl border border-orange-300 dark:border-orange-500/50 bg-orange-50/60 dark:bg-orange-500/10 text-orange-600 dark:text-orange-400 hover:bg-orange-100/80 dark:hover:bg-orange-500/20 transition-all text-[14px] font-medium flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
              >
                {isGenerating ? <RefreshCw size={14} className="animate-spin" /> : <Layers size={14} />}
                <span>{isGenerating ? t('generator.btn.exporting') : t('generator.btn.generateBatch')}</span>
              </button>

              <button
                type="button"
                onClick={handleStartPracticeDirect}
                disabled={isGenerating}
                title={t('generator.btn.startPracticeTip')}
                className="px-5 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white transition-all text-[14px] font-medium flex items-center gap-1.5 shadow-xs hover:shadow-md cursor-pointer disabled:opacity-50"
              >
                <Play size={14} className="fill-current" />
                <span>{t('generator.btn.startPracticeDirect')}</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* 导出进度条横幅 */}
      {exportState.progress && (
        <div className="shrink-0 px-5 py-2.5 bg-indigo-50/90 dark:bg-indigo-950/50 border-t border-indigo-200/80 dark:border-indigo-800/80 space-y-1.5 animate-in fade-in duration-150 select-none">
          <div className="flex items-center justify-between text-[13px] font-medium text-indigo-900 dark:text-indigo-200">
            <span className="flex items-center gap-2 min-w-0">
              <RefreshCw size={13} className="animate-spin text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="truncate">{exportState.progress.text}</span>
            </span>
            <span className="font-mono text-indigo-600 dark:text-indigo-400 font-bold shrink-0">
              {exportState.progress.percent}%
            </span>
          </div>
          <div className="w-full h-2 bg-surface-muted rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-150 ease-out shadow-xs ${progressBarGradient}`}
              style={{ width: `${exportState.progress.percent}%` }}
            />
          </div>
        </div>
      )}
    </Modal>
  );
}
