import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { ChevronLeft, ChevronRight, Sparkles, FileText, BookOpen, Folder, Radio } from 'lucide-react';
import ReaderHeader from './reader/ReaderHeader';
import { useMorseAudio } from '../hooks/useMorseAudio';
import { useRadioInterference } from '../hooks/useRadioInterference';
import TxtEngine from './reader/TxtEngine';
import MarkerProgressOverlay from './reader/MarkerProgressOverlay';
import { parseTelegramContent } from '../utils/telegramParser';
import TocSidebar from './reader/TocSidebar';
import { useI18n } from '../i18n';
import { ALL_FONTS, getDefaultFontId } from '../config/fonts';
import { MORSE_AUDIO_CONFIG, clampWpm, clampFreq, clampFontSize } from '../config/morseAudio';
import FollowTrainingModule from './training/FollowTrainingModule';
import { exportMorseAudio } from '../services/audioExportService';

function readNumericPref(key, clamp, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw === '') return fallback;
    return clamp(raw);
  } catch {
    return fallback;
  }
}

export default function Reader({ bookData, onClose, jumpToSibling, jumpToChapter, onRegenerate, loadGeneratedContent }) {
  const { t } = useI18n();
  const engineRef = useRef(null);

  const parsedTelegram = useMemo(() => {
    return parseTelegramContent(bookData?.data || '');
  }, [bookData?.data]);

  const isGridEligible = parsedTelegram.isGridEligible;
  const currentChapterText = parsedTelegram.cleanText || bookData?.data || '';

  // 由 bookData 直接派生目录与分页标签，避免子组件桥接和 render 期读取 ref
  const toc = useMemo(() => {
    if (bookData?.type === 'epub') {
      const currentChIdx = bookData.currentChapterIndex !== undefined ? bookData.currentChapterIndex : 0;
      const parsed = (bookData.toc || []).map((item, idx) => {
        const itemIndex = item.index !== undefined ? item.index : idx;
        return {
          id: item.id !== undefined ? item.id : idx,
          label: item.label,
          index: itemIndex,
          href: item.href,
          isActive: itemIndex === currentChIdx
        };
      });
      if (parsed.length > 0 && !parsed.some((item) => item.isActive)) {
        const fallbackIdx = Math.min(Math.max(0, currentChIdx), parsed.length - 1);
        parsed[fallbackIdx].isActive = true;
      }
      return parsed;
    }
    if (bookData?.siblings && bookData.siblings.length > 0) {
      const currentSibIdx = bookData.currentIndex !== undefined ? bookData.currentIndex : 0;
      return bookData.siblings.map((sib, idx) => ({
        id: idx,
        label: sib.name,
        index: idx,
        isActive: idx === currentSibIdx
      }));
    }
    return [];
  }, [bookData]);

  const paginationLabel = useMemo(() => {
    if (bookData?.type === 'epub') {
      const total = bookData.toc?.length || 1;
      return total > 1
        ? t('reader.chapter.info', { current: (bookData.currentChapterIndex || 0) + 1, total }, `第 ${(bookData.currentChapterIndex || 0) + 1} / ${total} 章`)
        : '';
    }
    const total = bookData?.siblings?.length || 1;
    return total > 1
      ? t('reader.file.info', { current: (bookData?.currentIndex || 0) + 1, total }, `文件 ${(bookData?.currentIndex || 0) + 1} / ${total}`)
      : '';
  }, [bookData?.type, bookData?.toc?.length, bookData?.currentChapterIndex, bookData?.siblings?.length, bookData?.currentIndex, t]);

  // 接入音频播放中枢 (SSOT 响应式状态与控制)
  const {
    isPlaying,
    isPaused,
    activeMarker,
    toggle: toggleAudio,
    stop: stopAudio,
    warmUp,
    updateConfig: updateAudioConfig
  } = useMorseAudio();

  // 进入阅读界面时预热声卡，消除首次发声切音
  useEffect(() => {
    warmUp().catch(() => {});
  }, [warmUp]);

  const [isTocOpen, setIsTocOpen] = useState(true);

  // 速度/频率/字号统一引用 MORSE_AUDIO_CONFIG 默认值与范围，优先读取已保存偏好
  const [baseFontSize, setBaseFontSize] = useState(() =>
    readNumericPref('pref_base_font_size', clampFontSize, MORSE_AUDIO_CONFIG.FONT_SIZE.DEFAULT)
  );
  const [morseSpeed, setMorseSpeed] = useState(() =>
    readNumericPref('pref_morse_speed', clampWpm, MORSE_AUDIO_CONFIG.WPM.DEFAULT)
  );
  const [morseFreq, setMorseFreq] = useState(() =>
    readNumericPref('pref_morse_freq', clampFreq, MORSE_AUDIO_CONFIG.FREQUENCY.DEFAULT)
  );
  const [disableCharShortcuts, setDisableCharShortcuts] = useState(() =>
    localStorage.getItem('moyu_disable_char_shortcuts') === 'true'
  );

  // 监听设置页保存事件，实时同步默认速度、频率与快捷键开关
  useEffect(() => {
    const handleSettingsChanged = () => {
      const nextSpeed = readNumericPref('pref_morse_speed', clampWpm, null);
      const nextFreq = readNumericPref('pref_morse_freq', clampFreq, null);
      if (nextSpeed !== null) setMorseSpeed(nextSpeed);
      if (nextFreq !== null) setMorseFreq(nextFreq);
      setDisableCharShortcuts(localStorage.getItem('moyu_disable_char_shortcuts') === 'true');
    };
    window.addEventListener('moyu_settings_changed', handleSettingsChanged);
    return () => window.removeEventListener('moyu_settings_changed', handleSettingsChanged);
  }, []);

  // 接入独立短波通联干扰仿真引擎
  const {
    interferenceLevel,
    setInterferenceLevel,
    interferenceModes,
    toggleInterferenceMode
  } = useRadioInterference(isPlaying && !isPaused, morseFreq, bookData?.data);

  const [numberMode, setNumberMode] = useState(() => localStorage.getItem('pref_number_mode') || 'long');
  const [useHarmonics, setUseHarmonics] = useState(() => localStorage.getItem('pref_use_harmonics') === 'true');
  const [viewMode, setViewMode] = useState(() => localStorage.getItem('pref_reader_view_mode') || 'grid');
  const [fontFamily, setFontFamily] = useState(() => {
    const saved = localStorage.getItem('pref_reader_font_family');
    return ALL_FONTS.some((f) => f.id === saved) ? saved : getDefaultFontId();
  });
  const [enableMarkers, setEnableMarkers] = useState(() => localStorage.getItem('pref_reader_enable_markers') !== 'false');
  const [prefixMarker, setPrefixMarker] = useState(() => localStorage.getItem('pref_reader_prefix_marker') || '===');
  const [suffixMarker, setSuffixMarker] = useState(() => localStorage.getItem('pref_reader_suffix_marker') || 'iii');
  const [showMarkerOverlay, setShowMarkerOverlay] = useState(() => localStorage.getItem('pref_reader_marker_overlay') !== 'false');
  const [isTraining, setIsTraining] = useState(() => localStorage.getItem('pref_reader_follow_training') === 'true');

  const handleToggleTraining = useCallback((val) => {
    setIsTraining((prev) => {
      const next = typeof val === 'boolean' ? val : !prev;
      localStorage.setItem('pref_reader_follow_training', String(next));
      return next;
    });
  }, []);

  // 离线导出莫尔斯音频 (WAV + 同步 LRC)
  const [isExportingAudio, setIsExportingAudio] = useState(false);
  const [audioExportSuccess, setAudioExportSuccess] = useState(false);
  const exportSuccessTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (exportSuccessTimerRef.current) clearTimeout(exportSuccessTimerRef.current);
    };
  }, []);

  const handleExportAudio = useCallback(async () => {
    if (!currentChapterText.trim()) return;

    setIsExportingAudio(true);
    setAudioExportSuccess(false);
    try {
      const exportTitle = (bookData?.type === 'epub' && bookData.currentChapterLabel) || bookData?.name || 'Telegram';
      const ok = await exportMorseAudio({
        text: currentChapterText,
        wpm: morseSpeed,
        freq: morseFreq,
        numberMode,
        enableMarkers,
        prefixMarker: enableMarkers ? (prefixMarker || parsedTelegram.startMarker || '') : '',
        suffixMarker: enableMarkers ? (suffixMarker || parsedTelegram.endMarker || '') : '',
        title: exportTitle,
        includeLrc: true
      });
      if (ok) {
        setAudioExportSuccess(true);
        if (exportSuccessTimerRef.current) clearTimeout(exportSuccessTimerRef.current);
        exportSuccessTimerRef.current = setTimeout(() => {
          setAudioExportSuccess(false);
        }, 2500);
      }
    } catch (err) {
      console.error('Audio export failed:', err);
    } finally {
      setIsExportingAudio(false);
    }
  }, [currentChapterText, bookData?.type, bookData?.currentChapterLabel, bookData?.name, morseSpeed, morseFreq, numberMode, enableMarkers, prefixMarker, suffixMarker, parsedTelegram.startMarker, parsedTelegram.endMarker]);

  // 一键弱项字符针对性强化训练
  const handleStartWeakPractice = useCallback((weakChars) => {
    if (!weakChars || weakChars.length === 0) return;
    if (typeof loadGeneratedContent === 'function') {
      const pool = Array.from(new Set(weakChars)).map((c) => String(c).toLowerCase());
      loadGeneratedContent({
        mode: 'custom',
        pool,
        charsPerGroup: Math.min(5, Math.max(3, pool.length)),
        groupCount: 50,
        allowAdjacentDuplicate: true,
        customProfile: true,
        title: `弱项专项强化 (${weakChars.join(' ')})`
      });
    } else if (typeof onRegenerate === 'function') {
      onRegenerate();
    }
  }, [loadGeneratedContent, onRegenerate]);

  // 隐藏/显示正文 (听抄防偷瞄模式)
  const [isTextHidden, setIsTextHidden] = useState(() => {
    try {
      return localStorage.getItem('pref_reader_hide_text') === 'true';
    } catch {
      return false;
    }
  });

  const handleToggleTextHidden = useCallback((val) => {
    setIsTextHidden((prev) => {
      const next = typeof val === 'boolean' ? val : !prev;
      try {
        localStorage.setItem('pref_reader_hide_text', String(next));
      } catch {
        // 忽略存储配额或权限异常
      }
      return next;
    });
  }, []);

  // 离开阅读器时清理播放器
  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, [stopAudio]);

  const prevBookRef = useRef({ data: bookData?.data, name: bookData?.name });
  // 书籍内容更新时重置播放状态与高亮
  useEffect(() => {
    const prev = prevBookRef.current;
    const hasChanged = prev.data !== bookData?.data || prev.name !== bookData?.name;
    prevBookRef.current = { data: bookData?.data, name: bookData?.name };

    if (hasChanged) {
      stopAudio();
      engineRef.current?.clearHighlight();
    }
  }, [bookData?.data, bookData?.name, stopAudio]);

  // 音频参数同步与持久化
  useEffect(() => {
    localStorage.setItem('pref_morse_speed', String(morseSpeed));
    localStorage.setItem('pref_morse_freq', String(morseFreq));
    localStorage.setItem('pref_number_mode', numberMode);
    localStorage.setItem('pref_use_harmonics', String(useHarmonics));

    updateAudioConfig({
      wpm: morseSpeed,
      freq: morseFreq,
      numberMode,
      useHarmonics
    });
  }, [morseSpeed, morseFreq, numberMode, useHarmonics, updateAudioConfig]);

  // 阅读显示偏好持久化
  useEffect(() => {
    localStorage.setItem('pref_base_font_size', String(baseFontSize));
    localStorage.setItem('pref_reader_view_mode', viewMode);
    localStorage.setItem('pref_reader_font_family', fontFamily);
    localStorage.setItem('pref_reader_enable_markers', String(enableMarkers));
    localStorage.setItem('pref_reader_prefix_marker', prefixMarker);
    localStorage.setItem('pref_reader_suffix_marker', suffixMarker);
    localStorage.setItem('pref_reader_marker_overlay', String(showMarkerOverlay));
  }, [baseFontSize, viewMode, fontFamily, enableMarkers, prefixMarker, suffixMarker, showMarkerOverlay]);

  const totalCharCount = useMemo(() => {
    return parsedTelegram.cleanText
      ? parsedTelegram.cleanText.replace(/\s+/g, '').length
      : (bookData.data?.length || 0);
  }, [parsedTelegram.cleanText, bookData.data]);

  const togglePlay = useCallback(async () => {
    // 关键：在用户手势同步首行唤醒底层 AudioContext
    warmUp().catch(() => {});

    if (isPlaying && !isPaused) {
      engineRef.current?.saveProgress();
    }

    const effectivePrefix = enableMarkers ? (prefixMarker || parsedTelegram.startMarker || '') : '';
    const effectiveSuffix = enableMarkers ? (suffixMarker || parsedTelegram.endMarker || '') : '';

    await toggleAudio(async () => {
      if (!engineRef.current) return null;
      return await engineRef.current.getChapterText();
    }, {
      wpm: morseSpeed,
      freq: morseFreq,
      numberMode,
      useHarmonics,
      enableMarkers,
      prefixMarker: effectivePrefix,
      suffixMarker: effectiveSuffix,
      onCharPlay: (token) => {
        engineRef.current?.highlightToken(token);
      },
      onComplete: () => {
        engineRef.current?.clearHighlight();
      }
    });
  }, [warmUp, toggleAudio, isPlaying, isPaused, morseSpeed, morseFreq, numberMode, useHarmonics, enableMarkers, prefixMarker, suffixMarker, parsedTelegram.startMarker, parsedTelegram.endMarker]);

  const stopPlay = useCallback(() => {
    stopAudio();
    engineRef.current?.clearHighlight();
    engineRef.current?.saveProgress();
  }, [stopAudio]);

  const handleClose = useCallback(() => {
    stopPlay();
    engineRef.current?.saveProgress();
    onClose();
  }, [stopPlay, onClose]);

  const handleTocClick = useCallback((item) => {
    stopPlay();
    if (bookData?.type === 'epub' && jumpToChapter) {
      jumpToChapter(item.index !== undefined ? item.index : item.href);
    } else if (jumpToSibling) {
      jumpToSibling(item.index);
    }
  }, [stopPlay, bookData?.type, jumpToChapter, jumpToSibling]);

  const handlePrev = useCallback(() => {
    stopPlay();
    if (bookData?.type === 'epub' && jumpToChapter) {
      if (bookData.currentChapterIndex > 0) jumpToChapter(bookData.currentChapterIndex - 1);
    } else if (jumpToSibling && bookData?.currentIndex > 0) {
      jumpToSibling(bookData.currentIndex - 1);
    }
  }, [stopPlay, bookData?.type, bookData?.currentChapterIndex, bookData?.currentIndex, jumpToChapter, jumpToSibling]);

  const handleNext = useCallback(() => {
    stopPlay();
    if (bookData?.type === 'epub' && jumpToChapter) {
      const total = bookData.toc?.length || 0;
      if (bookData.currentChapterIndex < total - 1) jumpToChapter(bookData.currentChapterIndex + 1);
    } else if (jumpToSibling && bookData?.siblings && bookData.currentIndex < bookData.siblings.length - 1) {
      jumpToSibling(bookData.currentIndex + 1);
    }
  }, [stopPlay, bookData?.type, bookData?.currentChapterIndex, bookData?.toc?.length, bookData?.currentIndex, bookData?.siblings, jumpToChapter, jumpToSibling]);

  // 全局键盘快捷键（保护已聚焦的交互控件与组合键）
  useEffect(() => {
    const isEditableTarget = (target) => {
      if (!target || typeof target.closest !== 'function') return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        return true;
      }
      if (target.isContentEditable) return true;
      return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="slider"], [role="spinbutton"], [role="textbox"]'));
    };

    const isInteractiveTarget = (target) => {
      if (isEditableTarget(target)) return true;
      if (!target || typeof target.closest !== 'function') return false;
      const tag = target.tagName;
      if (tag === 'BUTTON' || tag === 'A') {
        return true;
      }
      return Boolean(target.closest('button, a, [role="button"], [role="menuitem"], [role="tab"]'));
    };

    const handleKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

      // 翻页方向键在整个阅读器窗口生效（点击目录/工具栏按钮后仍可用），仅避开输入编辑与滑块控件
      // 训练模式下方向键由跟发模块作为自动键点/划独占
      if (!isTraining && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (isEditableTarget(e.target)) return;
        e.preventDefault();
        if (!e.repeat) {
          if (e.key === 'ArrowLeft') handlePrev();
          else handleNext();
        }
        return;
      }

      if (isInteractiveTarget(e.target)) return;

      if (!disableCharShortcuts && (e.key === 'h' || e.key === 'H')) {
        e.preventDefault();
        handleToggleTextHidden();
        return;
      }

      if (isTraining) {
        if (e.key === 'Enter') {
          e.preventDefault();
          togglePlay();
        }
      } else if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isTraining, disableCharShortcuts, togglePlay, handlePrev, handleNext, handleToggleTextHidden]);

  const hasMultiPage = (bookData.type === 'epub' && bookData.toc && bookData.toc.length > 1) ||
    (bookData.siblings && bookData.siblings.length > 1);
  const hasToc = Boolean(bookData.isFolder || hasMultiPage);
  const canGoPrev = bookData.type === 'epub' ? (bookData.currentChapterIndex > 0) : (bookData.currentIndex > 0);
  const canGoNext = bookData.type === 'epub'
    ? ((bookData.currentChapterIndex || 0) < (bookData.toc?.length || 1) - 1)
    : (bookData.currentIndex < (bookData.siblings?.length || 1) - 1);

  const headerPlayback = useMemo(() => ({
    isPlaying,
    isPaused,
    isTraining,
    togglePlay,
    stopPlay,
    setIsTraining: handleToggleTraining
  }), [isPlaying, isPaused, isTraining, togglePlay, stopPlay, handleToggleTraining]);

  const headerAudio = useMemo(() => ({
    morseSpeed,
    setMorseSpeed,
    morseFreq,
    setMorseFreq,
    numberMode,
    setNumberMode,
    useHarmonics,
    setUseHarmonics
  }), [morseSpeed, morseFreq, numberMode, useHarmonics]);

  const headerDisplay = useMemo(() => ({
    baseFontSize,
    setBaseFontSize,
    viewMode,
    setViewMode,
    fontFamily,
    setFontFamily,
    isGridEligible,
    isTextHidden,
    setIsTextHidden: handleToggleTextHidden
  }), [baseFontSize, viewMode, fontFamily, isGridEligible, isTextHidden, handleToggleTextHidden]);

  const headerMarkers = useMemo(() => ({
    enableMarkers,
    setEnableMarkers,
    prefixMarker,
    setPrefixMarker,
    suffixMarker,
    setSuffixMarker,
    showMarkerOverlay,
    setShowMarkerOverlay
  }), [enableMarkers, prefixMarker, suffixMarker, showMarkerOverlay]);

  const headerInterference = useMemo(() => ({
    level: interferenceLevel,
    setLevel: setInterferenceLevel,
    modes: interferenceModes,
    toggleMode: toggleInterferenceMode
  }), [interferenceLevel, setInterferenceLevel, interferenceModes, toggleInterferenceMode]);

  const headerActions = useMemo(() => ({
    handleClose,
    isTocOpen,
    setIsTocOpen,
    hasToc,
    isFolder: Boolean(bookData.isFolder),
    onRegenerate: bookData.isGenerated ? onRegenerate : undefined,
    onExportAudio: handleExportAudio,
    isExportingAudio,
    audioExportSuccess
  }), [handleClose, isTocOpen, hasToc, bookData.isFolder, bookData.isGenerated, onRegenerate, handleExportAudio, isExportingAudio, audioExportSuccess]);

  return (
    <div className="fixed top-[33px] inset-x-0 bottom-0 z-40 flex flex-col bg-surface-subtle text-ink-base select-none">
      <ReaderHeader
        playback={headerPlayback}
        audio={headerAudio}
        display={headerDisplay}
        markers={headerMarkers}
        interference={headerInterference}
        actions={headerActions}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex overflow-hidden relative">
        {toc.length > 0 && (
          <TocSidebar
            isOpen={isTocOpen}
            toc={toc}
            bookType={bookData.type}
            onTocClick={handleTocClick}
          />
        )}

        {/* Text Engine Viewer */}
        <div className="flex-1 flex flex-col min-w-0 bg-surface-app relative overflow-hidden">
          <div className="flex-1 relative">
            <div className={`absolute inset-0 transition-opacity duration-200 ${isTextHidden ? 'invisible pointer-events-none opacity-0 select-none' : 'visible opacity-100'}`}>
              <TxtEngine
                ref={engineRef}
                bookData={bookData}
                parsedTelegram={parsedTelegram}
                fontSize={baseFontSize}
                fontFamily={fontFamily}
                viewMode={viewMode}
              />
            </div>

            <MarkerProgressOverlay
              activeMarker={activeMarker}
              isPaused={isPaused}
              visible={showMarkerOverlay}
            />
          </div>

          {/* 跟发训练独立自闭环模块 */}
          {isTraining && (
            <FollowTrainingModule
              isPlaying={isPlaying}
              isPaused={isPaused}
              bookData={bookData}
              chapterText={currentChapterText}
              morseSpeed={morseSpeed}
              morseFreq={morseFreq}
              numberMode={numberMode}
              enableMarkers={enableMarkers}
              prefixMarker={enableMarkers ? (prefixMarker || parsedTelegram.startMarker || '') : ''}
              suffixMarker={enableMarkers ? (suffixMarker || parsedTelegram.endMarker || '') : ''}
              onStartWeakPractice={handleStartWeakPractice}
            />
          )}

          {/* Bottom Unified Status Bar */}
          <div className="h-11 border-t border-line-default bg-surface-chrome/95 backdrop-blur px-4 flex items-center justify-between shrink-0 select-none text-[13px] text-ink-secondary">
            {/* Left Section: Document Type / Active Marker Pulse Capsule */}
            <div className="flex items-center gap-2 text-[13px] min-w-0">
              {activeMarker ? (
                activeMarker.type === 'prefix' ? (
                  <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-[12.5px] font-mono font-semibold bg-indigo-50 text-indigo-600 dark:bg-indigo-950/80 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shadow-2xs animate-pulse">
                    <Radio size={12} className="text-indigo-500 animate-spin shrink-0" style={{ animationDuration: '3s' }} />
                    <span className="truncate">{t('reader.marker.prefixSending', { marker: activeMarker.text }, `报头起始符: ${activeMarker.text} (发送中)`)}</span>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-[12.5px] font-mono font-semibold bg-emerald-50 text-emerald-600 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shadow-2xs animate-pulse">
                    <Radio size={12} className="text-emerald-500 animate-spin shrink-0" style={{ animationDuration: '3s' }} />
                    <span className="truncate">{t('reader.marker.suffixSending', { marker: activeMarker.text }, `报尾结束符: ${activeMarker.text} (发送中)`)}</span>
                  </div>
                )
              ) : (
                <span className="flex items-center gap-1.5 font-medium text-ink-base truncate">
                  {bookData.type === 'epub' ? (
                    <>
                      <BookOpen size={14} className="text-indigo-500 shrink-0" />
                      <span>{t('reader.doc.epub')}</span>
                    </>
                  ) : (bookData.siblings && bookData.siblings.length > 1) ? (
                    <>
                      <Folder size={14} className="text-amber-500 shrink-0" />
                      <span>{t('reader.doc.folder')}</span>
                    </>
                  ) : bookData.isGenerated ? (
                    <>
                      <Sparkles size={14} className="text-orange-600 dark:text-orange-400 shrink-0" />
                      <span className="text-orange-600 dark:text-orange-400">{t('reader.doc.generated')}</span>
                      <span className="text-line-strong">|</span>
                      <span className="truncate">{bookData.generatorConfig ? `${bookData.generatorConfig.charsPerGroup || 4} ${t('reader.chars.unit')} · ${bookData.generatorConfig.groupCount || 100} ${t('reader.groups.unit')}` : `100 ${t('reader.groups.unit')}`}</span>
                    </>
                  ) : (
                    <>
                      <FileText size={14} className="text-blue-500 shrink-0" />
                      <span>{t('reader.doc.txt')}</span>
                      <span className="text-line-strong">|</span>
                      <span>UTF-8</span>
                    </>
                  )}
                </span>
              )}
            </div>

            {/* Center Section: Pagination Controls or Total Char Stats */}
            {hasMultiPage ? (
              <div className="flex items-center gap-3 shrink-0">
                <button
                  onClick={handlePrev}
                  disabled={!canGoPrev}
                  className={`h-8 px-3.5 rounded-lg flex items-center gap-1.5 transition-colors text-[13px] font-medium ${
                    canGoPrev
                      ? 'hover:bg-surface-hover text-ink-base active:scale-95 cursor-pointer'
                      : 'opacity-30 cursor-not-allowed text-ink-muted'
                  }`}
                >
                  <ChevronLeft size={14} /> {t('reader.prev')}
                </button>

                {paginationLabel && (
                  <span className="font-mono text-ink-primary font-semibold text-[13px] px-3 py-1 rounded-md bg-surface-muted border border-line-strong shadow-2xs">
                    {paginationLabel}
                  </span>
                )}

                <button
                  onClick={handleNext}
                  disabled={!canGoNext}
                  className={`h-8 px-3.5 rounded-lg flex items-center gap-1.5 transition-colors text-[13px] font-medium ${
                    canGoNext
                      ? 'hover:bg-surface-hover text-ink-base active:scale-95 cursor-pointer'
                      : 'opacity-30 cursor-not-allowed text-ink-muted'
                  }`}
                >
                  {t('reader.next')} <ChevronRight size={14} />
                </button>
              </div>
            ) : (
              <div className="font-mono text-ink-secondary text-[13px] font-medium shrink-0">
                {t('reader.stats.totalChars', { count: totalCharCount.toLocaleString() }, `共 ${totalCharCount.toLocaleString()} 字符`)}
              </div>
            )}

            {/* Right Section: Keyboard Shortcuts */}
            <div className="flex items-center gap-2.5 text-ink-secondary text-[12.5px] shrink-0">
              {isTraining ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <kbd className="px-2 py-0.5 rounded bg-surface-muted text-[11.5px] font-mono text-ink-base border border-line-strong shadow-2xs">Space</kbd>
                    <span>{t('reader.shortcuts.keying', '发报')}</span>
                  </span>
                  <span className="text-line-strong">·</span>
                  <span className="flex items-center gap-1.5">
                    <kbd className="px-2 py-0.5 rounded bg-surface-muted text-[11.5px] font-mono text-ink-base border border-line-strong shadow-2xs">Enter</kbd>
                    <span>{isPlaying && !isPaused ? t('reader.pause') : isPaused ? t('reader.resume') : (t('training.start') || '开始')}</span>
                  </span>
                </>
              ) : hasMultiPage ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <kbd className="px-2 py-0.5 rounded bg-surface-muted text-[11.5px] font-mono text-ink-base border border-line-strong shadow-2xs">← / →</kbd>
                    <span>{t('reader.shortcut.flip')}</span>
                  </span>
                  <span className="text-line-strong">·</span>
                  <span className="flex items-center gap-1.5">
                    <kbd className="px-2 py-0.5 rounded bg-surface-muted text-[11.5px] font-mono text-ink-base border border-line-strong shadow-2xs">Space</kbd>
                    <span>{t('reader.shortcut.play')}</span>
                  </span>
                </>
              ) : (
                <div className="flex items-center gap-1.5 text-ink-secondary text-[12.5px]">
                  <kbd className="px-2 py-0.5 rounded bg-surface-muted text-[11.5px] font-mono text-ink-base border border-line-strong shadow-2xs">Space</kbd>
                  <span>{t('reader.shortcut.playPause')}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
