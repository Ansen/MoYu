import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import {
  X,
  FileAudio,
  FileText,
  Folder,
  FolderOpen,
  FolderOutput,
  Activity,
  Music,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  Square
} from 'lucide-react';
import { useI18n } from '../i18n';
import Modal from './common/Modal';
import NumberStepper from './common/NumberStepper';
import ToggleSwitch from './common/ToggleSwitch';
import { MORSE_AUDIO_CONFIG, clampWpm, clampFreq } from '../config/morseAudio';
import { scanBatchSources, runBatchMp3Export } from '../services/batchMp3Service';
import { getEpubChapterMeta } from '../utils/epubHelper';
import { parseSelectionRange } from '../utils/rangeParser';
import {
  buildBatchMp3Stem,
  getParentDir,
  getPathBasename
} from '../utils/batchNaming';

const INITIAL_SOURCE_STATE = {
  inputPaths: [], // 统一保存选中的文件列表或单个目录路径
  inputType: 'file', // 'file' | 'folder'
  recursive: false, // 默认关闭
  sources: [],
  epubChapterMeta: [],
  rangeInput: '',
  isScanning: false,
  scanError: ''
};

const INITIAL_CONFIG = {
  outputDir: '',
  isCustomOutputDir: false,
  outputFormat: 'mp3', // 'mp3' | 'wav'
  wpm: MORSE_AUDIO_CONFIG.WPM.DEFAULT,
  freq: MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT,
  numberMode: 'long',
  enableMarkers: true,
  prefixMarker: '===',
  suffixMarker: 'iii',
  bitrateKbps: 96,
  includeLrc: true
};

const INITIAL_EXPORT_STATE = {
  isExporting: false,
  progress: null,
  result: null,
  error: ''
};

export default function BatchMp3Modal({ isOpen, onClose }) {
  const { t, activeLang } = useI18n();
  const isEn = activeLang === 'en';

  const [sourceState, setSourceState] = useState(INITIAL_SOURCE_STATE);
  const [config, setConfig] = useState(INITIAL_CONFIG);
  const [exportState, setExportState] = useState(INITIAL_EXPORT_STATE);
  const cancelRequestedRef = useRef(false);

  const { inputPaths, inputType, recursive, sources, epubChapterMeta, rangeInput, isScanning, scanError } = sourceState;
  const { outputDir, isCustomOutputDir, outputFormat, wpm, freq, numberMode, enableMarkers, prefixMarker, suffixMarker, bitrateKbps, includeLrc } = config;
  const formatLabel = outputFormat.toUpperCase();
  const { isExporting, progress, result: exportResult, error: exportError } = exportState;

  const primaryInputPath = inputPaths[0] || '';

  const updateSource = useCallback((patch) => {
    setSourceState((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateConfig = useCallback((patch) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetExportStatus = useCallback(() => {
    setExportState((prev) => ({ ...prev, result: null, error: '', progress: null }));
  }, []);

  // 打开弹窗时同步本地偏好参数
  useEffect(() => {
    if (!isOpen) return;
    try {
      const savedSpeed = localStorage.getItem('pref_morse_speed');
      const savedFreq = localStorage.getItem('pref_morse_freq');
      const savedNumberMode = localStorage.getItem('pref_number_mode');
      const savedEnableMarkers = localStorage.getItem('pref_reader_enable_markers');
      const savedPrefix = localStorage.getItem('pref_reader_prefix_marker');
      const savedSuffix = localStorage.getItem('pref_reader_suffix_marker');

      setConfig((prev) => ({
        ...prev,
        wpm: savedSpeed ? clampWpm(savedSpeed) : MORSE_AUDIO_CONFIG.WPM.DEFAULT,
        freq: savedFreq ? clampFreq(savedFreq) : MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT,
        numberMode: ['long', 'short5', 'short10'].includes(savedNumberMode) ? savedNumberMode : 'long',
        enableMarkers: savedEnableMarkers !== 'false',
        prefixMarker: savedPrefix !== null ? savedPrefix : '===',
        suffixMarker: savedSuffix !== null ? savedSuffix : 'iii'
      }));
    } catch {
      // 忽略 localStorage 读取异常
    }
    resetExportStatus();
  }, [isOpen, resetExportStatus]);

  const handleClose = useCallback(() => {
    if (isExporting) return;
    onClose();
  }, [isExporting, onClose]);

  const performScan = useCallback(async (targetPaths, targetType, isRecursive) => {
    if (!Array.isArray(targetPaths) || targetPaths.length === 0) return;
    setSourceState((prev) => ({
      ...prev,
      isScanning: true,
      scanError: '',
      epubChapterMeta: []
    }));
    try {
      const list = await scanBatchSources({
        inputPath: targetPaths[0],
        inputPaths: targetType === 'file' ? targetPaths : null,
        inputType: targetType,
        recursive: isRecursive
      });
      let chapterMeta = [];
      let nextScanError = '';
      if (list.length === 0) {
        nextScanError = isEn ? 'No .txt or .epub files found in this folder.' : '该目录中未找到 .txt 或 .epub 文件';
      } else if (targetType === 'file' && list.length === 1 && list[0]?.ext === 'epub') {
        try {
          chapterMeta = await getEpubChapterMeta(list[0].path);
        } catch {
          chapterMeta = [];
        }
      }
      setSourceState((prev) => ({
        ...prev,
        sources: list,
        epubChapterMeta: chapterMeta,
        scanError: nextScanError
      }));
    } catch (err) {
      setSourceState((prev) => ({
        ...prev,
        sources: [],
        scanError: err?.message || String(err)
      }));
    } finally {
      setSourceState((prev) => ({ ...prev, isScanning: false }));
    }
  }, [isEn]);

  const handlePickFile = async () => {
    try {
      const selected = await open({
        multiple: true,
        filters: [{ name: 'TXT / EPUB', extensions: ['txt', 'epub'] }]
      });
      const filePaths = (Array.isArray(selected) ? selected : selected ? [selected] : [])
        .map((p) => String(p || '').trim())
        .filter(Boolean);
      if (filePaths.length === 0) return;

      updateSource({ inputPaths: filePaths, inputType: 'file', rangeInput: '' });
      resetExportStatus();
      if (!isCustomOutputDir || !outputDir) {
        updateConfig({ outputDir: getParentDir(filePaths[0]) });
      }
      await performScan(filePaths, 'file', false);
    } catch (err) {
      updateSource({ scanError: err?.message || String(err) });
    }
  };

  const handlePickFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false
      });
      if (!selected) return;
      const dirPath = String(selected);
      updateSource({ inputPaths: [dirPath], inputType: 'folder', rangeInput: '' });
      resetExportStatus();
      if (!isCustomOutputDir || !outputDir) {
        updateConfig({ outputDir: dirPath });
      }
      await performScan([dirPath], 'folder', recursive);
    } catch (err) {
      updateSource({ scanError: err?.message || String(err) });
    }
  };

  const handleToggleRecursive = async (next) => {
    if (inputType !== 'folder' || !primaryInputPath) return;
    updateSource({ recursive: next, rangeInput: '' });
    resetExportStatus();
    await performScan([primaryInputPath], 'folder', next);
  };

  const handlePickOutputDir = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: outputDir || undefined
      });
      if (selected) {
        updateConfig({ outputDir: String(selected), isCustomOutputDir: true });
        resetExportStatus();
      }
    } catch (err) {
      setExportState((prev) => ({ ...prev, error: err?.message || String(err) }));
    }
  };

  const rootDirName = useMemo(
    () => (inputType === 'folder' ? getPathBasename(primaryInputPath) : ''),
    [primaryInputPath, inputType]
  );

  const sourceStats = useMemo(() => {
    let txtCount = 0;
    let epubCount = 0;
    for (const s of sources) {
      if (s.ext === 'epub') epubCount += 1;
      else txtCount += 1;
    }
    return { total: sources.length, txtCount, epubCount };
  }, [sources]);

  const multiFileDisplay = useMemo(() => {
    if (inputType !== 'file') return null;
    const activePaths = sources.length > 1 ? sources.map((s) => s.path) : inputPaths;
    if (activePaths.length <= 1) return null;
    const parent = getParentDir(activePaths[0]);
    const names = sources.length > 1 ? sources.map((s) => s.name) : activePaths.map(getPathBasename);
    return {
      title: activePaths.join('\n'),
      text: `${parent ? `${parent} · ` : ''}${names.join(', ')}`
    };
  }, [inputType, sources, inputPaths]);

  const rangeInfo = useMemo(() => {
    if (inputType === 'file' && sources.length === 1 && sources[0]?.ext === 'epub' && epubChapterMeta.length > 1) {
      return {
        mode: 'chapter',
        totalCount: epubChapterMeta.length,
        ...parseSelectionRange(rangeInput, epubChapterMeta.length)
      };
    }
    if (sources.length > 1) {
      return {
        mode: 'file',
        totalCount: sources.length,
        ...parseSelectionRange(rangeInput, sources.length)
      };
    }
    return null;
  }, [inputType, sources, epubChapterMeta, rangeInput]);

  const previewFilenames = useMemo(() => {
    if (sources.length === 0) return [];
    if (inputType === 'file' && sources.length === 1 && sources[0]?.ext === 'epub' && epubChapterMeta.length > 0) {
      const targetIndices =
        rangeInfo && !rangeInfo.error
          ? rangeInfo.indices.slice(0, 3)
          : epubChapterMeta.slice(0, 3).map((m) => m.index);
      return targetIndices.map((idx) => {
        const ch = epubChapterMeta[idx];
        const stem = buildBatchMp3Stem({
          inputType,
          rootDirName,
          relativeDirs: sources[0].relativeDirs,
          fileName: sources[0].name,
          chapterName: ch?.label || `第 ${idx + 1} 章`
        });
        return `${stem}.${outputFormat}`;
      });
    }

    const selectedFiles =
      rangeInfo?.mode === 'file' && !rangeInfo.error
        ? rangeInfo.indices.slice(0, 3).map((idx) => sources[idx]).filter(Boolean)
        : sources.slice(0, 3);

    return selectedFiles.map((s) => {
      const stem = buildBatchMp3Stem({
        inputType,
        rootDirName,
        relativeDirs: s.relativeDirs,
        fileName: s.name,
        chapterName: s.ext === 'epub' ? (isEn ? 'ChapterName' : '章节名') : ''
      });
      return `${stem}.${outputFormat}`;
    });
  }, [sources, inputType, rootDirName, isEn, epubChapterMeta, rangeInfo, outputFormat]);

  const handleStartExport = async () => {
    if (isExporting || sources.length === 0 || rangeInfo?.error) return;
    const sourcesToExport =
      rangeInfo?.mode === 'file'
        ? rangeInfo.indices.map((idx) => sources[idx]).filter(Boolean)
        : sources;
    if (sourcesToExport.length === 0) return;

    let resolvedOutputDir = outputDir;
    if (!resolvedOutputDir) {
      const picked = await open({ directory: true, multiple: false });
      if (!picked) return;
      resolvedOutputDir = String(picked);
      updateConfig({ outputDir: resolvedOutputDir });
    }

    cancelRequestedRef.current = false;
    setExportState({
      isExporting: true,
      result: null,
      error: '',
      progress: {
        percent: 0,
        fileIndex: 0,
        totalFiles: sourcesToExport.length,
        currentItem: '',
        succeededCount: 0,
        skippedCount: 0,
        failedCount: 0
      }
    });

    try {
      const res = await runBatchMp3Export({
        sources: sourcesToExport,
        inputType,
        rootDirName,
        outputDir: resolvedOutputDir,
        selectedChapterIndices: rangeInfo?.mode === 'chapter' && !rangeInfo.isAll ? rangeInfo.indices : null,
        settings: {
          outputFormat,
          wpm,
          freq,
          numberMode,
          enableMarkers,
          prefixMarker,
          suffixMarker,
          includeLrc,
          bitrateKbps
        },
        onProgress: (prog) => setExportState((prev) => ({ ...prev, progress: prog })),
        shouldCancel: () => cancelRequestedRef.current
      });
      setExportState((prev) => ({ ...prev, result: res }));
    } catch (err) {
      setExportState((prev) => ({ ...prev, error: err?.message || String(err) }));
    } finally {
      setExportState((prev) => ({ ...prev, isExporting: false, progress: null }));
    }
  };

  const handleStopExport = () => {
    cancelRequestedRef.current = true;
  };

  const cannotStart =
    sources.length === 0 || isScanning || Boolean(rangeInfo?.error) || (rangeInfo && rangeInfo.indices.length === 0);

  const header = (
    <div className="shrink-0 h-12 flex items-center justify-between px-5 bg-surface-subtle border-b border-line-default">
      <div className="flex items-center gap-2 font-bold text-[15.5px] text-ink-primary">
        <FileAudio size={17} className="text-indigo-500 dark:text-indigo-400" />
        <span>{t('batchMp3.modal.title', '批量生成 MP3 音频')}</span>
      </div>
      <button
        type="button"
        onClick={handleClose}
        disabled={isExporting}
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
      disableEsc={isExporting}
      widthClass="w-[640px] max-w-[95vw] max-h-[calc(100vh-4rem)]"
      className="rounded-2xl text-ink-base animate-in zoom-in-95 duration-200"
      bodyClassName="flex-1 min-h-0 flex flex-col"
    >
      {/* 可滚动配置区：导出期间由 inert 统一禁用交互，无需逐控件 disabled 或毛玻璃锁屏 */}
      <div
        inert={isExporting}
        className={`flex-1 p-4 space-y-3 overflow-y-auto custom-scrollbar text-[13.5px] transition-opacity ${
          isExporting ? 'opacity-60' : ''
        }`}
      >
        {/* 1. 输入源选择 */}
        <div className="p-3.5 rounded-xl bg-surface-subtle border border-line-default space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-bold text-ink-primary flex items-center gap-2 text-[14px]">
              <span className="w-1.5 h-3.5 bg-indigo-500 rounded-full inline-block" />
              {t('batchMp3.source.title', '输入源 (.txt / .epub / 目录)')}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePickFile}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12.5px] font-medium transition-all cursor-pointer ${
                  primaryInputPath && inputType === 'file'
                    ? 'border-indigo-400 dark:border-indigo-500/60 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                    : 'border-line-strong bg-surface-elevated text-ink-base hover:bg-surface-hover'
                }`}
              >
                <FileText size={14} />
                <span>{t('batchMp3.source.pickFile', '选择文件 (.txt / .epub)')}</span>
              </button>
              <button
                type="button"
                onClick={handlePickFolder}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12.5px] font-medium transition-all cursor-pointer ${
                  primaryInputPath && inputType === 'folder'
                    ? 'border-indigo-400 dark:border-indigo-500/60 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                    : 'border-line-strong bg-surface-elevated text-ink-base hover:bg-surface-hover'
                }`}
              >
                <FolderOpen size={14} />
                <span>{t('batchMp3.source.pickFolder', '选择目录')}</span>
              </button>
            </div>
          </div>

          {primaryInputPath ? (
            <div className="space-y-2">
              <div className="px-3 py-2 rounded-lg bg-surface-elevated border border-line-default flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {inputType === 'folder' ? (
                    <Folder size={15} className="text-amber-500 shrink-0" />
                  ) : (
                    <FileText size={15} className="text-indigo-500 shrink-0" />
                  )}
                  <span
                    className="font-mono text-[12px] text-ink-base truncate select-text"
                    title={multiFileDisplay ? multiFileDisplay.title : primaryInputPath}
                  >
                    {multiFileDisplay ? multiFileDisplay.text : primaryInputPath}
                  </span>
                </div>
                {isScanning ? (
                  <span className="inline-flex items-center gap-1 text-[11.5px] text-indigo-600 dark:text-indigo-400 shrink-0">
                    <Loader2 size={12} className="animate-spin" />
                    {isEn ? 'Scanning...' : '扫描中...'}
                  </span>
                ) : sourceStats.total > 0 ? (
                  <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800/50 text-indigo-700 dark:text-indigo-300 text-[11.5px] font-medium shrink-0">
                    {isEn
                      ? `${sourceStats.total} file(s) (${sourceStats.txtCount} TXT, ${sourceStats.epubCount} EPUB)`
                      : `共 ${sourceStats.total} 个文件 (${sourceStats.txtCount} TXT, ${sourceStats.epubCount} EPUB)`}
                  </span>
                ) : null}
              </div>

              {inputType === 'folder' && (
                <div className="flex items-center justify-between px-2 py-1 rounded-lg hover:bg-surface-hover/70 transition-colors">
                  <div className="flex flex-col">
                    <span className="text-[12.5px] font-medium text-ink-primary">
                      {t('batchMp3.source.recursive', '递归扫描子目录')}
                    </span>
                    <span className="text-[11px] text-ink-muted">
                      {t('batchMp3.source.recursiveDesc', '关闭时仅转换所选目录顶层文件')}
                    </span>
                  </div>
                  <ToggleSwitch checked={recursive} onChange={handleToggleRecursive} disabled={isScanning} />
                </div>
              )}

              {rangeInfo && (
                <div className="p-2.5 rounded-lg bg-surface-elevated border border-line-default space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="text-[12.5px] font-medium text-ink-primary">
                        {rangeInfo.mode === 'chapter'
                          ? t('batchMp3.range.chapterTitle', '页码 / 章节范围')
                          : t('batchMp3.range.fileTitle', '文件序号范围')}
                      </span>
                      <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-surface-muted text-ink-secondary">
                        {rangeInfo.error
                          ? isEn
                            ? 'Invalid'
                            : '格式有误'
                          : `${rangeInfo.indices.length} / ${rangeInfo.totalCount}`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-1 sm:flex-initial justify-end">
                      <input
                        type="text"
                        value={rangeInput}
                        onChange={(e) => {
                          updateSource({ rangeInput: e.target.value });
                          resetExportStatus();
                        }}
                        placeholder={t('batchMp3.range.placeholder', '留空导出全部，如 1-10, 15')}
                        className={`w-48 sm:w-52 h-7 px-2.5 text-[12px] font-mono rounded-md bg-surface-input border focus:outline-hidden text-ink-primary placeholder-ink-muted ${
                          rangeInfo.error
                            ? 'border-rose-400 dark:border-rose-500/70 focus:border-rose-500'
                            : 'border-line-strong focus:border-indigo-500'
                        }`}
                      />
                      {rangeInput.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            updateSource({ rangeInput: '' });
                            resetExportStatus();
                          }}
                          className="h-7 px-2 rounded-md border border-line-strong bg-surface-input text-[11.5px] text-ink-base hover:bg-surface-hover cursor-pointer transition-colors shrink-0"
                        >
                          {t('batchMp3.range.all', '全部')}
                        </button>
                      )}
                    </div>
                  </div>

                  {rangeInfo.error && (
                    <div className="text-[11.5px] text-rose-600 dark:text-rose-400">{rangeInfo.error}</div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="px-3 py-3 rounded-lg border border-dashed border-line-strong text-center text-[12.5px] text-ink-muted">
              {t('batchMp3.source.empty', '请选择 .txt / .epub 文件（支持多选），或包含它们的目录')}
            </div>
          )}

          {scanError && (
            <div className="text-[12px] text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/40 rounded-lg px-3 py-1.5">
              {scanError}
            </div>
          )}
        </div>

        {/* 2. 音频与电码参数 */}
        <div className="p-3.5 rounded-xl bg-surface-subtle border border-line-default space-y-3">
          <span className="font-bold text-ink-primary flex items-center gap-2 text-[14px]">
            <span className="w-1.5 h-3.5 bg-indigo-500 rounded-full inline-block" />
            {t('batchMp3.params.title', '音频与电码参数')}
          </span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* WPM 速度步进器 */}
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-elevated border border-line-default">
              <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-base">
                <Activity size={14} className="text-indigo-500 shrink-0" />
                {t('batchMp3.params.wpm', '发报速度 (WPM)')}
              </span>
              <NumberStepper
                value={wpm}
                onChange={(next) => updateConfig({ wpm: next })}
                min={MORSE_AUDIO_CONFIG.WPM.MIN}
                max={MORSE_AUDIO_CONFIG.WPM.MAX}
                step={MORSE_AUDIO_CONFIG.WPM.STEP}
                fallback={MORSE_AUDIO_CONFIG.WPM.DEFAULT}
                className="h-7"
                inputClassName="w-9"
              />
            </div>

            {/* 侧音频率步进器 */}
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-elevated border border-line-default">
              <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-base">
                <Music size={14} className="text-indigo-500 shrink-0" />
                {t('batchMp3.params.freq', '音调频率 (Hz)')}
              </span>
              <NumberStepper
                value={freq}
                onChange={(next) => updateConfig({ freq: next })}
                min={MORSE_AUDIO_CONFIG.FREQUENCY.MIN}
                max={MORSE_AUDIO_CONFIG.FREQUENCY.MAX}
                step={MORSE_AUDIO_CONFIG.FREQUENCY.STEP}
                fallback={MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT}
                className="h-7"
                inputClassName="w-11"
              />
            </div>

            {/* 数码模式 */}
            <div className="sm:col-span-2 flex items-center justify-between p-2.5 rounded-lg bg-surface-elevated border border-line-default gap-2">
              <span className="text-[12.5px] font-medium text-ink-base shrink-0">
                {t('batchMp3.params.numberMode', '数码模式')}
              </span>
              <div className="flex items-center p-0.5 rounded-lg bg-surface-muted border border-line-default">
                {[
                  { id: 'long', label: t('reader.number.long', '长码') },
                  { id: 'short5', label: t('reader.number.short5', '五字短码') },
                  { id: 'short10', label: t('reader.number.short10', '单字短码') }
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => updateConfig({ numberMode: item.id })}
                    className={`px-2.5 py-0.5 rounded-md text-[11.5px] transition-all cursor-pointer ${
                      numberMode === item.id
                        ? 'bg-surface-elevated text-indigo-600 dark:text-indigo-300 font-semibold shadow-2xs'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 输出格式与 MP3 比特率 */}
            <div className="sm:col-span-2 flex items-center justify-between flex-wrap p-2.5 rounded-lg bg-surface-elevated border border-line-default gap-3">
              <div className="flex items-center gap-2">
                <span className="text-[12.5px] font-medium text-ink-base shrink-0">
                  {t('batchMp3.params.format', '输出格式')}
                </span>
                <div className="flex items-center p-0.5 rounded-lg bg-surface-muted border border-line-default">
                  {['mp3', 'wav'].map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => {
                        updateConfig({ outputFormat: fmt });
                        resetExportStatus();
                      }}
                      className={`px-2.5 py-0.5 rounded-md text-[11.5px] font-mono uppercase transition-all cursor-pointer ${
                        outputFormat === fmt
                          ? 'bg-surface-elevated text-indigo-600 dark:text-indigo-300 font-semibold shadow-2xs'
                          : 'text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>

              {outputFormat === 'mp3' ? (
                <div className="flex items-center gap-2">
                  <span className="text-[12.5px] font-medium text-ink-base shrink-0">
                    {t('batchMp3.params.bitrate', 'MP3 比特率')}
                  </span>
                  <div className="flex items-center p-0.5 rounded-lg bg-surface-muted border border-line-default">
                    {[64, 96, 128].map((kbps) => (
                      <button
                        key={kbps}
                        type="button"
                        onClick={() => updateConfig({ bitrateKbps: kbps })}
                        className={`px-2 py-0.5 rounded-md text-[11.5px] font-mono transition-all cursor-pointer ${
                          bitrateKbps === kbps
                            ? 'bg-surface-elevated text-indigo-600 dark:text-indigo-300 font-semibold shadow-2xs'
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
          </div>

          {/* 起止符与 LRC 歌词 */}
          <div className="p-2.5 rounded-lg bg-surface-elevated border border-line-default space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableMarkers}
                  onChange={(e) => updateConfig({ enableMarkers: e.target.checked })}
                  className="w-4 h-4 rounded accent-indigo-600 cursor-pointer"
                />
                <span className="text-[12.5px] font-medium text-ink-base">
                  {t('batchMp3.params.markers', '包含起止符')}
                </span>
              </label>

              {enableMarkers && (
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="text-ink-secondary">{t('batchMp3.params.prefix', '报头符')}</span>
                  <input
                    type="text"
                    value={prefixMarker}
                    onChange={(e) => updateConfig({ prefixMarker: e.target.value })}
                    placeholder="==="
                    className="w-20 h-6.5 px-2 text-[12px] font-mono rounded-md bg-surface-input border border-line-strong text-ink-primary focus:outline-hidden focus:border-indigo-500"
                  />
                  <span className="text-ink-secondary">{t('batchMp3.params.suffix', '报尾符')}</span>
                  <input
                    type="text"
                    value={suffixMarker}
                    onChange={(e) => updateConfig({ suffixMarker: e.target.value })}
                    placeholder="iii"
                    className="w-20 h-6.5 px-2 text-[12px] font-mono rounded-md bg-surface-input border border-line-strong text-ink-primary focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-line-subtle">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeLrc}
                  onChange={(e) => updateConfig({ includeLrc: e.target.checked })}
                  className="w-4 h-4 rounded accent-indigo-600 cursor-pointer"
                />
                <span className="text-[12.5px] font-medium text-ink-base">
                  {t('batchMp3.params.includeLrc', '同步生成同名 .lrc 歌词文件')}
                </span>
              </label>
            </div>
          </div>
        </div>

        {/* 3. 输出目录与命名预览 */}
        <div className="p-3.5 rounded-xl bg-surface-subtle border border-line-default space-y-2.5">
          <span className="font-bold text-ink-primary flex items-center gap-2 text-[14px]">
            <span className="w-1.5 h-3.5 bg-indigo-500 rounded-full inline-block" />
            {t('batchMp3.output.title', '输出目录与命名预览')}
          </span>

          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-surface-elevated border border-line-strong flex items-center gap-2">
              <FolderOutput size={14} className="text-indigo-500 shrink-0" />
              <span
                className={`font-mono text-[12px] truncate select-text ${outputDir ? 'text-ink-primary' : 'text-ink-muted'}`}
                title={outputDir}
              >
                {outputDir || t('batchMp3.output.placeholder', '默认与输入同级目录，或点击右侧选择...')}
              </span>
            </div>
            <button
              type="button"
              onClick={handlePickOutputDir}
              className="px-3 py-1.5 rounded-lg border border-line-strong bg-surface-elevated text-ink-base hover:bg-surface-hover text-[12.5px] font-medium transition-colors cursor-pointer shrink-0"
            >
              {outputDir ? t('batchMp3.output.change', '更改目录') : t('batchMp3.output.pick', '选择目录')}
            </button>
          </div>

          {previewFilenames.length > 0 && (
            <div className="px-3 py-2 rounded-lg bg-surface-input border border-line-default space-y-1">
              <div className="text-[11px] font-semibold text-ink-secondary uppercase tracking-wider">
                {t('batchMp3.preview.label', '输出命名示例')}
              </div>
              {previewFilenames.map((name, idx) => (
                <div key={idx} className="font-mono text-[12px] text-ink-base truncate">
                  • {name}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 底部停靠进度与结果区 */}
      {(isExporting || exportError || exportResult) && (
        <div className="shrink-0 px-4 py-3 border-t border-line-default bg-surface-subtle space-y-2">
          {isExporting && !exportResult && (
            <div className="p-3 rounded-xl bg-indigo-50/80 dark:bg-indigo-950/35 border border-indigo-200/80 dark:border-indigo-800/50 space-y-1.5">
              <div className="flex items-center justify-between text-[12.5px]">
                <span className="flex items-center gap-1.5 font-medium text-indigo-700 dark:text-indigo-300 truncate min-w-0">
                  <Loader2 size={13} className="animate-spin shrink-0" />
                  <span className="truncate">{progress?.currentItem || (isEn ? 'Preparing...' : '准备中...')}</span>
                </span>
                <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300 shrink-0 ml-2">
                  {progress?.percent ?? 0}%
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-indigo-200/70 dark:bg-indigo-900/50 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-150"
                  style={{ width: `${Math.min(100, progress?.percent ?? 0)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11.5px] text-ink-secondary">
                <span>
                  {isEn
                    ? `File ${progress?.fileIndex || 0} / ${progress?.totalFiles || sources.length}`
                    : `文件 ${progress?.fileIndex || 0} / ${progress?.totalFiles || sources.length}`}
                  {progress?.totalChapters ? ` · ${isEn ? 'Ch' : '章'} ${progress.chapterIndex}/${progress.totalChapters}` : ''}
                </span>
                <span>
                  {isEn ? 'Done' : '已生成'} {progress?.succeededCount || 0}
                  {progress?.skippedCount ? ` · ${isEn ? 'Skipped' : '跳过'} ${progress.skippedCount}` : ''}
                </span>
              </div>
            </div>
          )}

          {exportError && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/40 text-rose-700 dark:text-rose-300 text-[12.5px]">
              {exportError}
            </div>
          )}

          {exportResult && (
            <div className="p-3 rounded-xl bg-surface-elevated border border-line-default space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 font-bold text-[13.5px] text-ink-primary">
                  {exportResult.cancelled ? (
                    <AlertTriangle size={16} className="text-amber-500" />
                  ) : (
                    <CheckCircle2 size={16} className="text-emerald-500" />
                  )}
                  <span>
                    {exportResult.cancelled
                      ? t('batchMp3.result.cancelled', '已停止批量转换')
                      : t('batchMp3.result.done', '批量转换完成')}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[12px] font-medium">
                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50">
                    {t('batchMp3.result.succeeded', '成功')} {exportResult.succeeded.length}
                  </span>
                  {exportResult.skipped.length > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50">
                      {t('batchMp3.result.skipped', '跳过')} {exportResult.skipped.length}
                    </span>
                  )}
                  {exportResult.failed.length > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/50">
                      {t('batchMp3.result.failed', '失败')} {exportResult.failed.length}
                    </span>
                  )}
                </div>
              </div>

              {(exportResult.skipped.length > 0 || exportResult.failed.length > 0) && (
                <div className="max-h-24 overflow-y-auto custom-scrollbar space-y-1 text-[11.5px] bg-surface-subtle p-2 rounded-lg border border-line-default">
                  {exportResult.failed.map((f, idx) => (
                    <div key={`fail-${idx}`} className="flex items-start gap-1.5 text-rose-600 dark:text-rose-400">
                      <XCircle size={13} className="shrink-0 mt-0.5" />
                      <span className="break-all">
                        {f.source}: {f.error}
                      </span>
                    </div>
                  ))}
                  {exportResult.skipped.map((s, idx) => (
                    <div key={`skip-${idx}`} className="flex items-start gap-1.5 text-amber-600 dark:text-amber-400">
                      <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                      <span className="break-all">
                        {s.source}: {s.reason}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 底部操作栏 */}
      <div className="shrink-0 px-5 py-3 bg-surface-subtle border-t border-line-default flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={handleClose}
          disabled={isExporting}
          className="px-4 py-2 rounded-xl border border-line-strong text-ink-base hover:bg-surface-hover transition-colors text-[13px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {exportResult ? t('batchMp3.btn.done', '完成') : t('generator.btn.cancel', '取消')}
        </button>

        <div className="flex items-center gap-2">
          {isExporting ? (
            <button
              type="button"
              onClick={handleStopExport}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[13.5px] font-medium flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            >
              <Square size={13} className="fill-current" />
              <span>{t('batchMp3.btn.stop', '停止导出')}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartExport}
              disabled={cannotStart}
              className={`px-5 py-2 rounded-xl text-[13.5px] font-medium flex items-center gap-1.5 shadow-xs transition-all ${
                cannotStart
                  ? 'bg-surface-muted text-ink-muted cursor-not-allowed'
                  : 'bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 text-white cursor-pointer hover:shadow-md'
              }`}
            >
              <FileAudio size={15} />
              <span>
                {exportResult
                  ? t('batchMp3.btn.reset', '重新导出')
                  : t('batchMp3.btn.startFormat', { format: formatLabel }, `开始生成 ${formatLabel}`)}
              </span>
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
