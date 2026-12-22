import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  ArrowLeft,
  List,
  ChevronDown,
  ChevronRight,
  Type,
  Activity,
  Music,
  Check,
  Radio,
  Hash,
  Pause,
  Play,
  RefreshCw,
  Square,
  SlidersHorizontal,
  Eye,
  EyeOff,
  Download
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { getAvailableFonts } from '../../config/fonts';
import { MORSE_AUDIO_CONFIG } from '../../config/morseAudio';
import NumberStepper from '../common/NumberStepper';
import ToggleSwitch from '../common/ToggleSwitch';

const NUMBER_MODE_OPTIONS = [
  { value: 'long', labelKey: 'reader.number.long' },
  { value: 'short5', labelKey: 'reader.number.short5' },
  { value: 'short10', labelKey: 'reader.number.short10' }
];

const INTERFERENCE_MODE_OPTIONS = [
  {
    key: 'noise',
    labelKey: 'reader.interference.mode.noise',
    labelFallback: '底噪 (QRN)',
    descKey: 'reader.interference.mode.noiseDesc',
    descFallback: '电离层窄带背景噪声与雷电瞬态'
  },
  {
    key: 'qsb',
    labelKey: 'reader.interference.mode.qsb',
    labelFallback: '衰落 (QSB)',
    descKey: 'reader.interference.mode.qsbDesc',
    descFallback: '信号周期性忽大忽小自然衰落'
  },
  {
    key: 'qrh',
    labelKey: 'reader.interference.mode.qrh',
    labelFallback: '频漂 (QRH)',
    descKey: 'reader.interference.mode.qrhDesc',
    descFallback: '老式发报机真空管温漂与变调'
  },
  {
    key: 'qrm',
    labelKey: 'reader.interference.mode.qrm',
    labelFallback: '邻台 (QRM)',
    descKey: 'reader.interference.mode.qrmDesc',
    descFallback: '邻近频点其他电台的弱呼叫干扰'
  }
];

const { FONT_SIZE, WPM, FREQUENCY } = MORSE_AUDIO_CONFIG;

export default function ReaderHeader({
  playback,
  audio,
  display,
  markers,
  interference,
  actions
}) {
  const { isPlaying, isPaused, isTraining, togglePlay, stopPlay, setIsTraining } = playback;
  const { morseSpeed, setMorseSpeed, morseFreq, setMorseFreq, numberMode, setNumberMode, useHarmonics, setUseHarmonics } = audio;
  const { baseFontSize, setBaseFontSize, viewMode, setViewMode, fontFamily, setFontFamily, isGridEligible, isTextHidden, setIsTextHidden } = display;
  const { enableMarkers, setEnableMarkers, prefixMarker, setPrefixMarker, suffixMarker, setSuffixMarker, showMarkerOverlay, setShowMarkerOverlay } = markers;
  const { level: interferenceLevel, setLevel: setInterferenceLevel, modes: interferenceModes, toggleMode: toggleInterferenceMode } = interference;
  const { handleClose, isTocOpen, setIsTocOpen, hasToc, isFolder, onRegenerate, onExportAudio, isExportingAudio, audioExportSuccess } = actions;

  const { t } = useI18n();
  const availableFonts = useMemo(() => getAvailableFonts(), []);
  const [isNumberModeOpen, setIsNumberModeOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isFontSubmenuOpen, setIsFontSubmenuOpen] = useState(false);

  const moreMenuRef = useRef(null);
  const fontSubmenuTimeoutRef = useRef(null);

  const handleFontMouseEnter = () => {
    if (fontSubmenuTimeoutRef.current) clearTimeout(fontSubmenuTimeoutRef.current);
    setIsFontSubmenuOpen(true);
  };

  const handleFontMouseLeave = () => {
    if (fontSubmenuTimeoutRef.current) clearTimeout(fontSubmenuTimeoutRef.current);
    fontSubmenuTimeoutRef.current = setTimeout(() => {
      setIsFontSubmenuOpen(false);
    }, 200);
  };

  // 点击外部关闭“更多设置”弹层
  useEffect(() => {
    if (!isMoreMenuOpen) return;
    const handleClickOutside = (e) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target)) {
        setIsMoreMenuOpen(false);
        setIsFontSubmenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isMoreMenuOpen]);

  useEffect(() => {
    return () => {
      if (fontSubmenuTimeoutRef.current) clearTimeout(fontSubmenuTimeoutRef.current);
    };
  }, []);

  const activeNumberModeLabel = t(
    NUMBER_MODE_OPTIONS.find((opt) => opt.value === numberMode)?.labelKey || 'reader.number.long'
  );
  const stepAdjustHint = t('reader.tooltip.fontSizeAdjust', '支持点击+-或滚轮微调');

  return (
    <div className="h-13.5 bg-surface-chrome border-b border-line-default flex items-center px-3 sm:px-4 shrink-0 shadow-xs z-20 justify-between gap-2 select-none">

      {/* 左侧导航按钮 */}
      <div className="flex items-center justify-start gap-1.5 sm:gap-2 shrink-0">
        <button
          onClick={handleClose}
          className="h-9 flex items-center gap-1.5 px-3 rounded-lg border border-line-strong bg-surface-elevated text-ink-base hover:bg-surface-hover text-[13.5px] font-medium transition-all shadow-2xs active:scale-98 cursor-pointer whitespace-nowrap shrink-0"
          title={t('reader.back')}
        >
          <ArrowLeft size={15} className="shrink-0" />
          <span className="whitespace-nowrap">{t('reader.back')}</span>
        </button>

        {hasToc && (
          <button
            onClick={() => setIsTocOpen(!isTocOpen)}
            className={`h-9 flex items-center gap-1.5 px-3 rounded-lg border text-[13.5px] font-medium transition-all cursor-pointer shadow-2xs active:scale-98 whitespace-nowrap shrink-0 ${
              isTocOpen
                ? 'border-indigo-300 dark:border-indigo-800 bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 font-semibold'
                : 'border-line-strong bg-surface-elevated text-ink-base hover:bg-surface-hover'
            }`}
            title={isFolder ? t('reader.filelist') : t('reader.toc')}
          >
            <List size={15} className="shrink-0" />
            <span className="whitespace-nowrap">{isFolder ? t('reader.filelist') : t('reader.toc')}</span>
          </button>
        )}
      </div>

      {/* 中间参数与音调控制台 */}
      <div className="flex items-center justify-center shrink-0">
        <div className="flex items-center gap-1.5 xl:gap-2 bg-surface-muted px-2.5 py-1.25 rounded-xl border border-line-default shadow-2xs">

          {/* 字号步进器 */}
          <div className="flex items-center gap-1.5 shrink-0" title={`${t('reader.font.size')} (${stepAdjustHint})`}>
            <Type size={15} className="text-ink-secondary shrink-0" />
            <NumberStepper
              value={Math.round(baseFontSize)}
              onChange={setBaseFontSize}
              min={FONT_SIZE.MIN}
              max={FONT_SIZE.MAX}
              step={1}
              fallback={FONT_SIZE.DEFAULT}
              decTitle={t('reader.tooltip.fontSizeDec', '减小字号 (-1)')}
              incTitle={t('reader.tooltip.fontSizeInc', '增大字号 (+1)')}
              inputClassName="w-7"
            />
          </div>

          <div className="h-4 w-px bg-line-strong" />

          {/* 速度步进器 (WPM) */}
          <div className="flex items-center gap-1.5 shrink-0" title={`${t('reader.speed')} (${stepAdjustHint})`}>
            <Activity size={15} className="text-ink-secondary shrink-0" />
            <NumberStepper
              value={morseSpeed}
              onChange={setMorseSpeed}
              min={WPM.MIN}
              max={WPM.MAX}
              step={1}
              fallback={WPM.DEFAULT}
              decTitle={t('reader.tooltip.speedDec', '减速 (-1 WPM)')}
              incTitle={t('reader.tooltip.speedInc', '加速 (+1 WPM)')}
              inputClassName="w-6.5"
            />
            <span className="text-[12px] text-ink-base font-semibold select-none">WPM</span>
          </div>

          <div className="h-4 w-px bg-line-strong" />

          {/* 频率步进器 (Hz) */}
          <div className="flex items-center gap-1.5 shrink-0" title={`${t('reader.freq')} (${stepAdjustHint})`}>
            <Music size={15} className="text-ink-secondary shrink-0" />
            <NumberStepper
              value={morseFreq}
              onChange={setMorseFreq}
              min={FREQUENCY.MIN}
              max={FREQUENCY.MAX}
              step={FREQUENCY.STEP}
              fallback={FREQUENCY.DEFAULT}
              decTitle={t('reader.tooltip.freqDec', `降调 (-${FREQUENCY.STEP} Hz)`)}
              incTitle={t('reader.tooltip.freqInc', `升调 (+${FREQUENCY.STEP} Hz)`)}
              inputClassName="w-9"
            />
            <span className="text-[12px] text-ink-base font-semibold select-none">Hz</span>
          </div>

          <div className="h-4 w-px bg-line-strong" />

          {/* 数码模式下拉选择 */}
          <div className="relative flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                setIsNumberModeOpen(!isNumberModeOpen);
                setIsMoreMenuOpen(false);
              }}
              className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg bg-surface-elevated border border-line-strong text-ink-base text-[13px] font-medium hover:border-indigo-400 dark:hover:border-indigo-500/50 hover:text-indigo-600 dark:hover:text-indigo-400 transition-all cursor-pointer whitespace-nowrap shadow-2xs"
              title={t('reader.number.mode')}
            >
              <Hash size={14} className="text-ink-secondary shrink-0" />
              <span>{activeNumberModeLabel}</span>
              <ChevronDown size={13} className={`opacity-65 transition-transform duration-200 ${isNumberModeOpen ? 'rotate-180' : ''}`} />
            </button>

            {isNumberModeOpen && (
              <>
                <div className="fixed inset-0 z-40" onMouseDown={() => setIsNumberModeOpen(false)} />
                <div className="absolute top-full right-0 mt-2 w-36 bg-surface-popover border border-line-default shadow-xl py-1.5 z-50 rounded-xl overflow-hidden animate-in fade-in slide-in-from-top-1 duration-150 select-none">
                  {NUMBER_MODE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setNumberMode(opt.value);
                        setIsNumberModeOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2 hover:bg-surface-hover flex justify-between items-center text-[13px] text-ink-base transition-colors cursor-pointer"
                    >
                      <span>{t(opt.labelKey)}</span>
                      {numberMode === opt.value && <Check size={14} className="text-indigo-500" />}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="h-4 w-px bg-line-strong" />

          {/* 跟发训练轻量开关 */}
          <button
            type="button"
            onClick={() => setIsTraining(!isTraining)}
            className={`h-8 flex items-center gap-1.5 px-2.5 rounded-lg text-[13px] font-medium transition-all cursor-pointer whitespace-nowrap select-none border shrink-0 shadow-2xs ${
              isTraining
                ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 font-semibold'
                : 'bg-surface-elevated border-line-strong text-ink-base hover:text-ink-primary'
            }`}
            title={t('reader.followTraining.desc')}
          >
            <Radio size={14} className={`shrink-0 transition-colors ${isTraining ? 'text-indigo-600 dark:text-indigo-400' : 'text-ink-secondary'}`} />
            <span>{t('reader.followTraining.toggle')}</span>
            <span className={`inline-flex items-center w-6 h-3.5 rounded-full transition-colors duration-200 p-0.5 ml-0.5 shrink-0 ${isTraining ? 'bg-indigo-600 dark:bg-indigo-500' : 'bg-surface-active'}`}>
              <span className={`inline-block w-2.5 h-2.5 rounded-full bg-white shadow-2xs transition-transform duration-200 ${isTraining ? 'translate-x-2.5' : 'translate-x-0'}`} />
            </span>
          </button>

          <div className="h-4 w-px bg-line-strong" />

          {/* 更多设置弹层（点击按钮开关 + 点击外部关闭） */}
          <div className="relative flex items-center shrink-0" ref={moreMenuRef}>
            <button
              type="button"
              onClick={() => {
                setIsMoreMenuOpen((prev) => {
                  const next = !prev;
                  if (!next) setIsFontSubmenuOpen(false);
                  return next;
                });
                setIsNumberModeOpen(false);
              }}
              className={`relative h-8 w-8 flex items-center justify-center rounded-lg transition-all cursor-pointer select-none border shrink-0 ${
                isMoreMenuOpen || isTextHidden
                  ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-300 dark:border-indigo-700 text-indigo-600 dark:text-indigo-300 font-semibold shadow-2xs'
                  : 'bg-surface-elevated border-line-strong text-ink-base hover:text-ink-primary shadow-2xs'
              }`}
              title={t('reader.more')}
              aria-label={t('reader.more')}
            >
              <SlidersHorizontal size={15} className={isMoreMenuOpen || isTextHidden ? 'text-indigo-600 dark:text-indigo-400 shrink-0' : 'text-ink-base shrink-0'} />
              {(isTextHidden || interferenceLevel > 0) && !isMoreMenuOpen && (
                <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-indigo-600 dark:bg-indigo-400 ring-2 ring-surface-app" />
              )}
            </button>

            {isMoreMenuOpen && (
              <div className="absolute top-full right-0 mt-1.5 w-72 bg-surface-popover/95 backdrop-blur-md border border-line-default shadow-2xl rounded-xl p-2.5 z-50 animate-in fade-in slide-in-from-top-1 duration-150 select-none text-ink-base space-y-1.5">

                {/* 开关 1：隐藏正文 */}
                <ToggleSwitch
                  checked={isTextHidden}
                  onChange={setIsTextHidden}
                  icon={isTextHidden ? EyeOff : Eye}
                  label={t('reader.textVisibility.hide', '隐藏正文')}
                  title={isTextHidden ? t('reader.textVisibility.showTooltip') : t('reader.textVisibility.hideTooltip')}
                />

                {/* 开关 2：电台谐波 */}
                <ToggleSwitch
                  checked={useHarmonics}
                  onChange={setUseHarmonics}
                  icon={Radio}
                  label={t('reader.harmonics.short')}
                />

                {/* 通联干扰滑块与 4 种干扰模式 */}
                <div className="py-2 px-2.5 rounded-lg bg-surface-subtle border border-line-subtle transition-all space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Radio size={14} className={interferenceLevel > 0 ? 'text-indigo-600 dark:text-indigo-400' : 'text-ink-muted'} />
                      <span className="text-[13px] text-ink-primary font-medium">
                        {t('reader.interference.short', '通联干扰')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[11.5px] font-mono font-bold px-1.5 py-0.5 rounded transition-colors ${
                        interferenceLevel === 0
                          ? 'text-ink-secondary bg-surface-muted'
                          : 'text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/60 dark:border-indigo-800/50'
                      }`}>
                        {interferenceLevel === 0 ? t('reader.interference.clean', '纯净') : `${interferenceLevel}%`}
                      </span>
                      {interferenceLevel > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setInterferenceLevel(0);
                          }}
                          className="text-[11px] text-ink-muted hover:text-rose-500 dark:hover:text-rose-400 px-1 rounded hover:bg-surface-hover transition-colors cursor-pointer"
                          title={t('reader.interference.clean', '重置为 0%')}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="relative flex items-center h-4">
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={interferenceLevel}
                      onChange={(e) => setInterferenceLevel(Number(e.target.value))}
                      onWheel={(e) => {
                        e.stopPropagation();
                        const delta = e.deltaY < 0 ? 5 : -5;
                        setInterferenceLevel(Math.max(0, Math.min(100, interferenceLevel + delta)));
                      }}
                      className="w-full h-2 bg-surface-muted rounded-lg appearance-none cursor-pointer accent-indigo-600 dark:accent-indigo-500 focus:outline-hidden"
                      style={{
                        background: `linear-gradient(to right, ${interferenceLevel > 75 ? '#f43f5e' : '#6366f1'} ${interferenceLevel}%, rgba(148, 163, 184, 0.25) ${interferenceLevel}%)`
                      }}
                    />
                  </div>

                  <div className="flex justify-between items-center text-[11px] text-ink-secondary px-0.5">
                    <span className={interferenceLevel === 0 ? 'text-indigo-600 dark:text-indigo-400 font-bold' : ''}>0%</span>
                    <span className={interferenceLevel >= 1 && interferenceLevel <= 30 ? 'text-indigo-600 dark:text-indigo-400 font-bold' : ''}>
                      {t('reader.interference.light', 'S5')}
                    </span>
                    <span className={interferenceLevel >= 31 && interferenceLevel <= 70 ? 'text-indigo-600 dark:text-indigo-400 font-bold' : ''}>
                      {t('reader.interference.medium', 'S7')}
                    </span>
                    <span className={interferenceLevel > 70 ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}>
                      {t('reader.interference.heavy', 'S9+')}
                    </span>
                  </div>

                  {interferenceLevel > 0 && (
                    <div className="pt-1.5 grid grid-cols-2 gap-1.5 border-t border-line-subtle select-none">
                      {INTERFERENCE_MODE_OPTIONS.map((mode) => {
                        const active = Boolean(interferenceModes?.[mode.key]);
                        return (
                          <button
                            key={mode.key}
                            type="button"
                            onClick={() => toggleInterferenceMode(mode.key)}
                            className={`flex items-center justify-between px-2.5 py-1.5 rounded-md text-[12px] transition-all cursor-pointer border ${
                              active
                                ? 'bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-800/60 font-semibold shadow-2xs hover:bg-indigo-100/70 dark:hover:bg-indigo-900/50'
                                : 'bg-surface-elevated text-ink-secondary border-line-subtle hover:bg-surface-hover hover:text-ink-primary'
                            }`}
                            title={t(mode.descKey, mode.descFallback)}
                          >
                            <span>{t(mode.labelKey, mode.labelFallback)}</span>
                            <span className={`h-2 w-2 rounded-full transition-colors ${active ? 'bg-indigo-600 dark:bg-indigo-400 shadow-xs shadow-indigo-500/50' : 'bg-surface-active'}`} />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 排版模式切换 */}
                <div className="flex items-center justify-between py-1.5 px-2 rounded-lg hover:bg-surface-hover transition-colors">
                  <span className="text-[13px] text-ink-primary font-medium">{t('reader.more.layout')}</span>
                  <div className="flex items-center p-0.5 rounded-lg bg-surface-muted border border-line-default">
                    <button
                      type="button"
                      onClick={() => { if (isGridEligible) setViewMode('grid'); }}
                      disabled={!isGridEligible}
                      className={`px-2.5 py-1 text-[12px] font-medium rounded-md transition-all cursor-pointer ${
                        viewMode === 'grid' && isGridEligible
                          ? 'bg-surface-elevated text-indigo-600 dark:text-indigo-400 shadow-2xs font-semibold'
                          : 'text-ink-secondary hover:text-ink-primary'
                      } ${!isGridEligible ? 'opacity-40 cursor-not-allowed' : ''}`}
                    >
                      {t('reader.view.grid')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('text')}
                      className={`px-2.5 py-1 text-[12px] font-medium rounded-md transition-all cursor-pointer ${
                        viewMode === 'text'
                          ? 'bg-surface-elevated text-indigo-600 dark:text-indigo-400 shadow-2xs font-semibold'
                          : 'text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {t('reader.view.text')}
                    </button>
                  </div>
                </div>

                {/* 字体飞出子菜单 */}
                <div className="relative" onMouseEnter={handleFontMouseEnter} onMouseLeave={handleFontMouseLeave}>
                  <button
                    type="button"
                    onClick={() => setIsFontSubmenuOpen(!isFontSubmenuOpen)}
                    className={`w-full flex items-center justify-between py-1.5 px-2 rounded-lg transition-colors cursor-pointer ${
                      isFontSubmenuOpen
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 font-medium'
                        : 'hover:bg-surface-hover text-ink-primary'
                    }`}
                  >
                    <span className="text-[13px] font-medium">{t('reader.more.font')}</span>
                    <div className="flex items-center gap-1">
                      <span className="text-[12px] text-ink-secondary font-mono">
                        {availableFonts.find((f) => f.id === fontFamily)?.shortName || fontFamily}
                      </span>
                      <ChevronRight size={14} className="text-ink-muted opacity-75" />
                    </div>
                  </button>

                  {isFontSubmenuOpen && (
                    <div
                      className="absolute right-full top-0 mr-1.5 w-max min-w-[190px] flex flex-col gap-0.5 p-1.5 bg-surface-popover/98 backdrop-blur-md border border-line-default rounded-xl shadow-2xl z-50 animate-in fade-in zoom-in-95 duration-100 select-none text-ink-base before:absolute before:-right-2 before:top-0 before:bottom-0 before:w-2"
                      onMouseEnter={handleFontMouseEnter}
                      onMouseLeave={handleFontMouseLeave}
                    >
                      <div className="px-2.5 py-1 text-[11px] font-bold text-ink-muted uppercase tracking-wider">
                        {t('reader.more.font')}
                      </div>
                      {availableFonts.map((font) => {
                        const isSelected = fontFamily === font.id;
                        return (
                          <button
                            key={font.id}
                            type="button"
                            onClick={() => {
                              setFontFamily(font.id);
                              setIsFontSubmenuOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 font-semibold'
                                : 'text-ink-base hover:bg-surface-hover'
                            }`}
                          >
                            <span className="text-[13px]" style={{ fontFamily: font.fontFamily }}>
                              {font.shortName}
                            </span>
                            {isSelected && <Check size={14} className="text-indigo-600 dark:text-indigo-400 ml-2 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="h-px bg-line-subtle my-1" />

                {/* 开关 3 & 4：报头/报尾起止符与进度浮层 */}
                <div className="space-y-1">
                  <ToggleSwitch
                    checked={enableMarkers}
                    onChange={setEnableMarkers}
                    label={t('reader.markers.title')}
                  />

                  {enableMarkers && (
                    <div className="space-y-1.5 pt-0.5">
                      <div className="flex items-center justify-between py-0.5 px-2 rounded-lg hover:bg-surface-hover transition-colors">
                        <span className="text-[12px] text-ink-secondary">{t('reader.markers.prefix')}</span>
                        <input
                          type="text"
                          value={prefixMarker || ''}
                          onChange={(e) => setPrefixMarker(e.target.value)}
                          placeholder="=== / KA"
                          className="w-28 h-7 px-2.5 text-[12.5px] font-mono text-right rounded-md bg-surface-input border border-line-default text-ink-primary focus:outline-hidden focus:border-indigo-500 shadow-2xs transition-all"
                        />
                      </div>

                      <div className="flex items-center justify-between py-0.5 px-2 rounded-lg hover:bg-surface-hover transition-colors">
                        <span className="text-[12px] text-ink-secondary">{t('reader.markers.suffix')}</span>
                        <input
                          type="text"
                          value={suffixMarker || ''}
                          onChange={(e) => setSuffixMarker(e.target.value)}
                          placeholder="iii + / AR"
                          className="w-28 h-7 px-2.5 text-[12.5px] font-mono text-right rounded-md bg-surface-input border border-line-default text-ink-primary focus:outline-hidden focus:border-indigo-500 shadow-2xs transition-all"
                        />
                      </div>

                      <div
                        className="flex items-center justify-between py-1 px-2 rounded-lg hover:bg-surface-hover transition-colors"
                        title={t('reader.markers.overlayDesc', '发报头/报尾时在正文上层显示半透明进度浮层')}
                      >
                        <span className="text-[12px] text-ink-secondary">{t('reader.markers.overlay', '进度浮层提示')}</span>
                        <ToggleSwitch checked={showMarkerOverlay} onChange={setShowMarkerOverlay} />
                      </div>
                    </div>
                  )}
                </div>

                <div className="h-px bg-line-subtle my-1" />

                {/* 导出音频 (WAV/LRC) */}
                <button
                  type="button"
                  onClick={() => {
                    setIsMoreMenuOpen(false);
                    onExportAudio();
                  }}
                  disabled={isExportingAudio}
                  className={`w-full flex items-center justify-between py-2 px-2.5 rounded-lg transition-all cursor-pointer select-none border text-left ${
                    audioExportSuccess
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60 font-semibold shadow-2xs'
                      : isExportingAudio
                        ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 font-medium animate-pulse'
                        : 'bg-surface-subtle hover:bg-surface-hover text-ink-primary border-line-subtle'
                  }`}
                  title={t('reader.exportAudio', '导出音频 (WAV/LRC)')}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Download size={14} className={audioExportSuccess ? 'text-emerald-600 dark:text-emerald-400 shrink-0' : isExportingAudio ? 'text-indigo-600 shrink-0' : 'text-ink-secondary shrink-0'} />
                    <div className="flex flex-col min-w-0">
                      <span className="text-[13px] font-medium leading-tight truncate">
                        {isExportingAudio
                          ? t('reader.exportingAudio', '正在导出音频...')
                          : audioExportSuccess
                            ? t('reader.exportAudioSuccess', '导出成功 (WAV/LRC)')
                            : t('reader.exportAudio', '导出音频 (WAV/LRC)')}
                      </span>
                      <span className="text-[11px] text-ink-secondary leading-tight mt-0.5 truncate">
                        {t('generator.ready.wavDesc', '离线 PCM 无损音频 (+LRC)')}
                      </span>
                    </div>
                  </div>
                  {audioExportSuccess ? (
                    <Check size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0 stroke-[2.5]" />
                  ) : (
                    <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-surface-muted text-ink-base shrink-0 ml-1">
                      WAV
                    </span>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 右侧播放控制 */}
      <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">
        {onRegenerate && (
          <button
            onClick={() => {
              stopPlay();
              onRegenerate();
            }}
            disabled={isPlaying}
            className="h-9 w-9 rounded-lg font-medium flex items-center justify-center shrink-0 transition-all border border-line-strong bg-surface-elevated hover:bg-surface-hover text-ink-base disabled:opacity-30 disabled:pointer-events-none shadow-2xs active:scale-95 cursor-pointer whitespace-nowrap"
            title={t('reader.regenerate')}
          >
            <RefreshCw size={15} />
          </button>
        )}

        <button
          onClick={stopPlay}
          disabled={!isPlaying}
          className={`h-9 w-9 rounded-lg font-medium flex items-center justify-center shrink-0 transition-all border whitespace-nowrap ${
            isPlaying
              ? 'border-line-strong bg-surface-elevated text-ink-base hover:text-rose-500 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800/60 hover:bg-rose-50/50 dark:hover:bg-rose-950/30 shadow-2xs active:scale-95 cursor-pointer'
              : 'border-line-default bg-surface-subtle text-ink-muted opacity-50 cursor-not-allowed pointer-events-none'
          }`}
          title={t('reader.stop')}
        >
          <Square size={14} className="fill-current" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={togglePlay}
          className={`h-9 px-3.5 min-w-[80px] sm:min-w-[88px] rounded-lg font-semibold flex items-center justify-center gap-1.5 shrink-0 transition-all shadow-xs active:scale-95 cursor-pointer select-none text-[13.5px] whitespace-nowrap ${
            isPlaying && !isPaused
              ? 'bg-amber-500/15 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-300/70 dark:border-amber-700/60 hover:bg-amber-500/25 dark:hover:bg-amber-500/30'
              : isPaused
                ? 'bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-300/70 dark:border-emerald-700/60 hover:bg-emerald-500/25 dark:hover:bg-emerald-500/30'
                : 'bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500/80 dark:hover:bg-indigo-500 dark:border dark:border-indigo-400/30 text-white'
          }`}
        >
          {isPlaying && !isPaused ? (
            <Pause size={14} className="stroke-[2.5]" />
          ) : (
            <Play size={14} className="stroke-[2.5] ml-0.5 fill-current" />
          )}
          <span>
            {isPlaying && !isPaused ? t('reader.pause') : isPaused ? t('reader.resume') : (isTraining ? (t('training.start') || '开始') : t('reader.play'))}
          </span>
        </button>
      </div>
    </div>
  );
}
