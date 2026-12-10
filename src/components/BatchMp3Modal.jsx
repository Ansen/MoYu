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
  Plus,
  Minus,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  Square,
  Lock
} from 'lucide-react';
import { useI18n } from '../i18n';
import { scanBatchSources, runBatchMp3Export } from '../services/batchMp3Service';
import { getEpubChapterMeta } from '../utils/epubHelper';
import { parseSelectionRange } from '../utils/rangeParser';
import {
  buildBatchMp3Stem,
  getParentDir,
  getPathBasename
} from '../utils/batchNaming';

export default function BatchMp3Modal({ isOpen, onClose }) {
  const { t, lang } = useI18n();
  const isEn = lang === 'en';

  // Input source states
  const [inputPath, setInputPath] = useState('');
  const [inputPaths, setInputPaths] = useState([]);
  const [inputType, setInputType] = useState('file'); // 'file' | 'folder'
  const [recursive, setRecursive] = useState(false); // 默认关闭
  const [sources, setSources] = useState([]);
  const [epubChapterMeta, setEpubChapterMeta] = useState([]);
  const [rangeInput, setRangeInput] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState('');

  // Output directory
  const [outputDir, setOutputDir] = useState('');
  const [isCustomOutputDir, setIsCustomOutputDir] = useState(false);

  // Audio & Morse params (initial values from app prefs)
  const [wpm, setWpm] = useState(20);
  const [freq, setFreq] = useState(400);
  const [numberMode, setNumberMode] = useState('long');
  const [enableMarkers, setEnableMarkers] = useState(true);
  const [prefixMarker, setPrefixMarker] = useState('===');
  const [suffixMarker, setSuffixMarker] = useState('iii');
  const [bitrateKbps, setBitrateKbps] = useState(96);
  const [includeLrc, setIncludeLrc] = useState(true);

  // Export progress & result
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(null);
  const [exportResult, setExportResult] = useState(null);
  const [exportError, setExportError] = useState('');
  const cancelRequestedRef = useRef(false);

  const resetExportStatus = useCallback(() => {
    setExportResult(null);
    setExportError('');
    setProgress(null);
  }, []);

  // Sync preferences when modal opens
  useEffect(() => {
    if (!isOpen) return;
    try {
      const savedSpeed = Number(localStorage.getItem('pref_morse_speed'));
      const savedFreq = Number(localStorage.getItem('pref_morse_freq'));
      const savedNumberMode = localStorage.getItem('pref_number_mode');
      const savedEnableMarkers = localStorage.getItem('pref_reader_enable_markers');
      const savedPrefix = localStorage.getItem('pref_reader_prefix_marker');
      const savedSuffix = localStorage.getItem('pref_reader_suffix_marker');

      setWpm(savedSpeed >= 5 && savedSpeed <= 60 ? savedSpeed : 20);
      setFreq(savedFreq >= 100 && savedFreq <= 1500 ? savedFreq : 400);
      setNumberMode(['long', 'short5', 'short10'].includes(savedNumberMode) ? savedNumberMode : 'long');
      setEnableMarkers(savedEnableMarkers !== 'false');
      setPrefixMarker(savedPrefix !== null ? savedPrefix : '===');
      setSuffixMarker(savedSuffix !== null ? savedSuffix : 'iii');
    } catch {
      // ignore localStorage errors
    }
    resetExportStatus();
  }, [isOpen, resetExportStatus]);

  const handleClose = useCallback(() => {
    if (isExporting) return;
    onClose();
  }, [isExporting, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isExporting) {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isExporting, handleClose]);

  const performScan = useCallback(async (targetInput, targetType, isRecursive) => {
    const hasInput = Array.isArray(targetInput) ? targetInput.length > 0 : Boolean(targetInput);
    if (!hasInput) return;
    setIsScanning(true);
    setScanError('');
    setEpubChapterMeta([]);
    try {
      const list = await scanBatchSources({
        inputPath: Array.isArray(targetInput) ? targetInput[0] : targetInput,
        inputPaths: Array.isArray(targetInput) ? targetInput : null,
        inputType: targetType,
        recursive: isRecursive
      });
      setSources(list);
      if (list.length === 0) {
        setScanError(isEn ? 'No .txt or .epub files found in this folder.' : '该目录中未找到 .txt 或 .epub 文件');
      } else if (targetType === 'file' && list.length === 1 && list[0]?.ext === 'epub') {
        try {
          const meta = await getEpubChapterMeta(list[0].path);
          setEpubChapterMeta(meta);
        } catch {
          setEpubChapterMeta([]);
        }
      }
    } catch (err) {
      setSources([]);
      setScanError(err?.message || String(err));
    } finally {
      setIsScanning(false);
    }
  }, [isEn]);

  const handlePickFile = async () => {
    if (isExporting) return;
    try {
      const selected = await open({
        multiple: true,
        filters: [{ name: 'TXT / EPUB', extensions: ['txt', 'epub'] }]
      });
      const filePaths = (Array.isArray(selected) ? selected : (selected ? [selected] : []))
        .map((p) => String(p || '').trim())
        .filter(Boolean);
      if (filePaths.length === 0) return;

      setInputPaths(filePaths);
      setInputPath(filePaths[0]);
      setInputType('file');
      setRangeInput('');
      resetExportStatus();
      if (!isCustomOutputDir || !outputDir) {
        setOutputDir(getParentDir(filePaths[0]));
      }
      await performScan(filePaths, 'file', false);
    } catch (err) {
      setScanError(err?.message || String(err));
    }
  };

  const handlePickFolder = async () => {
    if (isExporting) return;
    try {
      const selected = await open({
        directory: true,
        multiple: false
      });
      if (!selected) return;
      const dirPath = String(selected);
      setInputPaths([]);
      setInputPath(dirPath);
      setInputType('folder');
      setRangeInput('');
      resetExportStatus();
      if (!isCustomOutputDir || !outputDir) {
        setOutputDir(dirPath);
      }
      await performScan(dirPath, 'folder', recursive);
    } catch (err) {
      setScanError(err?.message || String(err));
    }
  };

  const handleToggleRecursive = async () => {
    if (isExporting || inputType !== 'folder' || !inputPath) return;
    const next = !recursive;
    setRecursive(next);
    setRangeInput('');
    resetExportStatus();
    await performScan(inputPath, 'folder', next);
  };

  const handlePickOutputDir = async () => {
    if (isExporting) return;
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: outputDir || undefined
      });
      if (selected) {
        setOutputDir(String(selected));
        setIsCustomOutputDir(true);
        resetExportStatus();
      }
    } catch (err) {
      setExportError(err?.message || String(err));
    }
  };

  const rootDirName = useMemo(() => {
    return inputType === 'folder' ? getPathBasename(inputPath) : '';
  }, [inputPath, inputType]);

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
    const names = sources.length > 1
      ? sources.map((s) => s.name)
      : activePaths.map(getPathBasename);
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
      const targetIndices = rangeInfo && !rangeInfo.error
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
        return `${stem}.mp3`;
      });
    }

    const selectedFiles = rangeInfo?.mode === 'file' && !rangeInfo.error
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
      return `${stem}.mp3`;
    });
  }, [sources, inputType, rootDirName, isEn, epubChapterMeta, rangeInfo]);

  const handleStartExport = async () => {
    if (isExporting || sources.length === 0 || rangeInfo?.error) return;
    const sourcesToExport = rangeInfo?.mode === 'file'
      ? rangeInfo.indices.map((idx) => sources[idx]).filter(Boolean)
      : sources;
    if (sourcesToExport.length === 0) return;

    let resolvedOutputDir = outputDir;
    if (!resolvedOutputDir) {
      const picked = await open({
        directory: true,
        multiple: false
      });
      if (!picked) return;
      resolvedOutputDir = String(picked);
      setOutputDir(resolvedOutputDir);
    }

    cancelRequestedRef.current = false;
    setIsExporting(true);
    setExportResult(null);
    setExportError('');
    setProgress({
      percent: 0,
      fileIndex: 0,
      totalFiles: sourcesToExport.length,
      currentItem: '',
      succeededCount: 0,
      skippedCount: 0,
      failedCount: 0
    });

    try {
      const res = await runBatchMp3Export({
        sources: sourcesToExport,
        inputType,
        rootDirName,
        outputDir: resolvedOutputDir,
        selectedChapterIndices: rangeInfo?.mode === 'chapter' && !rangeInfo.isAll ? rangeInfo.indices : null,
        settings: {
          wpm,
          freq,
          numberMode,
          enableMarkers,
          prefixMarker,
          suffixMarker,
          includeLrc,
          bitrateKbps
        },
        onProgress: (prog) => setProgress(prog),
        shouldCancel: () => cancelRequestedRef.current
      });
      setExportResult(res);
    } catch (err) {
      setExportError(err?.message || String(err));
    } finally {
      setIsExporting(false);
      setProgress(null);
    }
  };

  const handleStopExport = () => {
    cancelRequestedRef.current = true;
  };

  if (!isOpen) return null;

  return (
    <div className="fixed top-8 inset-x-0 bottom-0 bg-backdrop z-[100] flex items-center justify-center p-4 sm:p-6 backdrop-blur-xs select-none animate-in fade-in duration-200">
      <div className="bg-surface-card border border-line-strong rounded-2xl shadow-2xl w-[640px] max-w-[95vw] max-h-[88vh] overflow-hidden flex flex-col text-ink-base animate-in zoom-in-95 duration-200">

        {/* Modal Header */}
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

        {/* Modal Body Wrapper (Relative so exporting overlay masks settings cleanly) */}
        <div className="relative flex-1 min-h-0 flex flex-col">
          {/* Scrollable Configuration */}
          <div
            inert={isExporting}
            className="flex-1 p-4 space-y-3 overflow-y-auto custom-scrollbar text-[13.5px]"
          >

          {/* 1. Source Selection */}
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
                  disabled={isExporting}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12.5px] font-medium transition-all cursor-pointer disabled:opacity-50 ${
                    inputPath && inputType === 'file'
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
                  disabled={isExporting}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12.5px] font-medium transition-all cursor-pointer disabled:opacity-50 ${
                    inputPath && inputType === 'folder'
                      ? 'border-indigo-400 dark:border-indigo-500/60 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                      : 'border-line-strong bg-surface-elevated text-ink-base hover:bg-surface-hover'
                  }`}
                >
                  <FolderOpen size={14} />
                  <span>{t('batchMp3.source.pickFolder', '选择目录')}</span>
                </button>
              </div>
            </div>

            {inputPath ? (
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
                      title={multiFileDisplay ? multiFileDisplay.title : inputPath}
                    >
                      {multiFileDisplay ? multiFileDisplay.text : inputPath}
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

                {/* Recursive toggle for folders (Default OFF) */}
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
                    <button
                      type="button"
                      role="switch"
                      aria-checked={recursive}
                      disabled={isExporting || isScanning}
                      onClick={handleToggleRecursive}
                      className={`h-5 w-9 shrink-0 rounded-full transition-colors relative cursor-pointer disabled:opacity-50 ${
                        recursive ? 'bg-indigo-600 dark:bg-indigo-500' : 'bg-surface-active'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform shadow-xs ${
                          recursive ? 'translate-x-4' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                )}

                {/* Page/Chapter or File Index Range Selector */}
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
                            ? (isEn ? 'Invalid' : '格式有误')
                            : `${rangeInfo.indices.length} / ${rangeInfo.totalCount}`}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-1 sm:flex-initial justify-end">
                        <input
                          type="text"
                          disabled={isExporting}
                          value={rangeInput}
                          onChange={(e) => {
                            setRangeInput(e.target.value);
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
                            disabled={isExporting}
                            onClick={() => {
                              setRangeInput('');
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
                      <div className="text-[11.5px] text-rose-600 dark:text-rose-400">
                        {rangeInfo.error}
                      </div>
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

          {/* 2. Audio & Morse Settings */}
          <div className="p-3.5 rounded-xl bg-surface-subtle border border-line-default space-y-3">
            <span className="font-bold text-ink-primary flex items-center gap-2 text-[14px]">
              <span className="w-1.5 h-3.5 bg-indigo-500 rounded-full inline-block" />
              {t('batchMp3.params.title', '音频与电码参数')}
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* WPM Speed Stepper */}
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-elevated border border-line-default">
                <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-base">
                  <Activity size={14} className="text-indigo-500 shrink-0" />
                  {t('batchMp3.params.wpm', '发报速度 (WPM)')}
                </span>
                <div className="flex items-center bg-surface-input border border-line-strong rounded-lg overflow-hidden h-7">
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => setWpm((v) => Math.max(5, v - 1))}
                    className="w-6 h-full flex items-center justify-center text-ink-secondary hover:bg-surface-hover cursor-pointer disabled:opacity-40"
                  >
                    <Minus size={11} />
                  </button>
                  <input
                    type="number"
                    min="5"
                    max="60"
                    disabled={isExporting}
                    value={wpm}
                    onChange={(e) => setWpm(Math.max(5, Math.min(60, Number(e.target.value) || 20)))}
                    className="w-9 text-[12.5px] font-bold font-mono text-center bg-transparent focus:outline-hidden text-ink-primary [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => setWpm((v) => Math.min(60, v + 1))}
                    className="w-6 h-full flex items-center justify-center text-ink-secondary hover:bg-surface-hover cursor-pointer disabled:opacity-40"
                  >
                    <Plus size={11} />
                  </button>
                </div>
              </div>

              {/* Tone Frequency Stepper */}
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-elevated border border-line-default">
                <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-base">
                  <Music size={14} className="text-indigo-500 shrink-0" />
                  {t('batchMp3.params.freq', '音调频率 (Hz)')}
                </span>
                <div className="flex items-center bg-surface-input border border-line-strong rounded-lg overflow-hidden h-7">
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => setFreq((v) => Math.max(100, v - 20))}
                    className="w-6 h-full flex items-center justify-center text-ink-secondary hover:bg-surface-hover cursor-pointer disabled:opacity-40"
                  >
                    <Minus size={11} />
                  </button>
                  <input
                    type="number"
                    min="100"
                    max="1500"
                    step="10"
                    disabled={isExporting}
                    value={freq}
                    onChange={(e) => setFreq(Math.max(100, Math.min(1500, Number(e.target.value) || 400)))}
                    className="w-11 text-[12.5px] font-bold font-mono text-center bg-transparent focus:outline-hidden text-ink-primary [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => setFreq((v) => Math.min(1500, v + 20))}
                    className="w-6 h-full flex items-center justify-center text-ink-secondary hover:bg-surface-hover cursor-pointer disabled:opacity-40"
                  >
                    <Plus size={11} />
                  </button>
                </div>
              </div>

              {/* Number Mode Pills */}
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-elevated border border-line-default gap-2">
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
                      disabled={isExporting}
                      onClick={() => setNumberMode(item.id)}
                      className={`px-2 py-0.5 rounded-md text-[11.5px] transition-all cursor-pointer disabled:opacity-50 ${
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

              {/* Bitrate Pills */}
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-elevated border border-line-default gap-2">
                <span className="text-[12.5px] font-medium text-ink-base shrink-0">
                  {t('batchMp3.params.bitrate', 'MP3 比特率')}
                </span>
                <div className="flex items-center p-0.5 rounded-lg bg-surface-muted border border-line-default">
                  {[64, 96, 128].map((kbps) => (
                    <button
                      key={kbps}
                      type="button"
                      disabled={isExporting}
                      onClick={() => setBitrateKbps(kbps)}
                      className={`px-2 py-0.5 rounded-md text-[11.5px] font-mono transition-all cursor-pointer disabled:opacity-50 ${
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
            </div>

            {/* Markers & LRC row */}
            <div className="p-2.5 rounded-lg bg-surface-elevated border border-line-default space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={isExporting}
                    checked={enableMarkers}
                    onChange={(e) => setEnableMarkers(e.target.checked)}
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
                      disabled={isExporting}
                      value={prefixMarker}
                      onChange={(e) => setPrefixMarker(e.target.value)}
                      placeholder="==="
                      className="w-20 h-6.5 px-2 text-[12px] font-mono rounded-md bg-surface-input border border-line-strong text-ink-primary focus:outline-hidden focus:border-indigo-500"
                    />
                    <span className="text-ink-secondary">{t('batchMp3.params.suffix', '报尾符')}</span>
                    <input
                      type="text"
                      disabled={isExporting}
                      value={suffixMarker}
                      onChange={(e) => setSuffixMarker(e.target.value)}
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
                    disabled={isExporting}
                    checked={includeLrc}
                    onChange={(e) => setIncludeLrc(e.target.checked)}
                    className="w-4 h-4 rounded accent-indigo-600 cursor-pointer"
                  />
                  <span className="text-[12.5px] font-medium text-ink-base">
                    {t('batchMp3.params.includeLrc', '同步生成同名 .lrc 歌词文件')}
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* 3. Output Folder & Filename Preview */}
          <div className="p-3.5 rounded-xl bg-surface-subtle border border-line-default space-y-2.5">
            <span className="font-bold text-ink-primary flex items-center gap-2 text-[14px]">
              <span className="w-1.5 h-3.5 bg-indigo-500 rounded-full inline-block" />
              {t('batchMp3.output.title', '输出目录与命名预览')}
            </span>

            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-surface-elevated border border-line-strong flex items-center gap-2">
                <FolderOutput size={14} className="text-indigo-500 shrink-0" />
                <span className={`font-mono text-[12px] truncate select-text ${outputDir ? 'text-ink-primary' : 'text-ink-muted'}`} title={outputDir}>
                  {outputDir || t('batchMp3.output.placeholder', '默认与输入同级目录，或点击右侧选择...')}
                </span>
              </div>
              <button
                type="button"
                onClick={handlePickOutputDir}
                disabled={isExporting}
                className="px-3 py-1.5 rounded-lg border border-line-strong bg-surface-elevated text-ink-base hover:bg-surface-hover text-[12.5px] font-medium transition-colors cursor-pointer shrink-0 disabled:opacity-50"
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

          {/* Settings Lock Overlay during Export */}
          {isExporting && (
            <div className="absolute inset-0 z-20 bg-surface-app/75 backdrop-blur-[2px] flex items-center justify-center p-6 animate-in fade-in duration-150">
              <div className="max-w-sm w-full p-5 rounded-2xl bg-surface-popover/95 border border-line-strong shadow-xl flex flex-col items-center text-center gap-3">
                <div className="w-11 h-11 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400 relative">
                  <Loader2 size={22} className="animate-spin" />
                  <Lock size={11} className="absolute -bottom-0.5 -right-0.5 bg-surface-popover rounded-full p-0.5 text-ink-secondary" />
                </div>
                <div className="space-y-1">
                  <div className="font-bold text-[14.5px] text-ink-primary">
                    {t('batchMp3.exporting.lockedTitle', '正在批量导出 MP3 音频')}
                  </div>
                  <p className="text-[12px] text-ink-secondary leading-relaxed">
                    {t('batchMp3.exporting.lockedDesc', '导出过程中已锁定参数设置，如需修改请先点击下方「停止导出」')}
                  </p>
                </div>
                <div className="w-full pt-1 flex items-center justify-center gap-2 text-[12px] font-mono text-indigo-700 dark:text-indigo-300">
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800/50">
                    {wpm} WPM · {freq} Hz · {bitrateKbps}k
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Docked Progress & Result Area (Always visible above footer, never hidden by scroll) */}
        {(isExporting || exportError || exportResult) && (
          <div className="shrink-0 px-4 py-3 border-t border-line-default bg-surface-subtle space-y-2">
            {isExporting && !exportResult && (
              <div className="p-3 rounded-xl bg-indigo-50/80 dark:bg-indigo-950/35 border border-indigo-200/80 dark:border-indigo-800/50 space-y-1.5">
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="flex items-center gap-1.5 font-medium text-indigo-700 dark:text-indigo-300 truncate min-w-0">
                    {isExporting && <Loader2 size={13} className="animate-spin shrink-0" />}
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
                        <span className="break-all">{f.source}: {f.error}</span>
                      </div>
                    ))}
                    {exportResult.skipped.map((s, idx) => (
                      <div key={`skip-${idx}`} className="flex items-start gap-1.5 text-amber-600 dark:text-amber-400">
                        <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                        <span className="break-all">{s.source}: {s.reason}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Modal Footer */}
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
                disabled={sources.length === 0 || isScanning || Boolean(rangeInfo?.error) || (rangeInfo && rangeInfo.indices.length === 0)}
                className={`px-5 py-2 rounded-xl text-[13.5px] font-medium flex items-center gap-1.5 shadow-xs transition-all ${
                  sources.length === 0 || isScanning || Boolean(rangeInfo?.error) || (rangeInfo && rangeInfo.indices.length === 0)
                    ? 'bg-surface-muted text-ink-muted cursor-not-allowed'
                    : 'bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 text-white cursor-pointer hover:shadow-md'
                }`}
              >
                <FileAudio size={15} />
                <span>{exportResult ? t('batchMp3.btn.reset', '重新导出') : t('batchMp3.btn.start', '开始生成 MP3')}</span>
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
