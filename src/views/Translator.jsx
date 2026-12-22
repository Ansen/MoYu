import React, { useState, useEffect, useMemo, useRef, useCallback, Suspense, lazy } from 'react';
import { chineseToCodes, morseToCodes, codesToChinese, isMainlyMorse, isMainlyCodes } from '../utils/translator';
import { useI18n } from '../i18n';
import {
  Edit3,
  MessageSquare,
  Hash,
  Wand2,
  Upload,
  Trash2,
  ChevronDown,
  Mic,
  Keyboard,
  Type,
  Minus,
  Plus,
  Copy,
  Check,
} from 'lucide-react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';

const ImportDictModal = lazy(() => import('../components/ImportDictModal'));

/**
 * 字号微调器（仅在翻译视图使用）。
 */
function FontSizeAdjuster({ fontSize, setFontSize }) {
  const { t } = useI18n();

  return (
    <div className="flex items-center gap-0.5 md:gap-1 px-1.5 md:px-2 h-7 md:h-8 bg-surface-elevated border border-line-default shadow-xs rounded-lg shrink-0">
      <div className="flex items-center text-ink-muted pl-1 mr-0.5">
        <Type size={13} />
      </div>
      <div className="w-px h-3.5 bg-line-default mx-1" />
      <button
        type="button"
        onClick={() => setFontSize((f) => Math.max(12, f - 1))}
        className="p-0.5 text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
        title={t('common.fontSize.decrease', '减小字号')}
      >
        <Minus size={14} />
      </button>
      <span className="font-mono text-ink-secondary font-bold text-center text-[11px] md:text-xs w-5 tabular-nums">
        {fontSize}
      </span>
      <button
        type="button"
        onClick={() => setFontSize((f) => Math.min(48, f + 1))}
        className="p-0.5 text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
        title={t('common.fontSize.increase', '增大字号')}
      >
        <Plus size={14} />
      </button>
    </div>
  );
}

/**
 * 翻译输出卡片（含剪贴板复制反馈与定时器卸载清理）。
 */
function OutputCard({ title, content, icon: Icon, colorClass, fontSize }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopy = () => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard
      .writeText(content)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          setCopied(false);
          copyTimerRef.current = null;
        }, 2000);
      })
      .catch(() => {});
  };

  return (
    <div className="flex flex-col flex-1 min-h-[140px] bg-surface-card rounded-2xl shadow-xs border border-line-default overflow-hidden transition-all hover:shadow-md group relative">
      <div className="flex items-center justify-between h-11 md:h-12 px-5 bg-surface-subtle border-b border-line-subtle">
        <div className="flex items-center gap-2.5">
          {Icon && <Icon size={15} className={colorClass} />}
          <span className="text-[11px] md:text-xs font-bold text-ink-base uppercase tracking-wider">{title}</span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="w-7 h-7 md:w-8 md:h-8 flex items-center justify-center rounded-md hover:bg-surface-hover text-ink-muted hover:text-ink-base transition-colors cursor-pointer"
          title={copied ? t('common.copied', '已复制') : t('common.copy', '复制到剪贴板')}
        >
          {copied ? <Check size={15} className="text-emerald-500" /> : <Copy size={15} />}
        </button>
      </div>
      <div className="flex-1 relative">
        <textarea
          readOnly
          style={{ fontSize: `${Math.round(fontSize * 0.9)}px` }}
          className="absolute inset-0 w-full h-full bg-transparent p-5 resize-none focus:outline-hidden text-ink-base font-mono custom-scrollbar leading-relaxed"
          value={content}
        />
      </div>
    </div>
  );
}

export default function TranslatorView() {
  const [inputText, setInputText] = useState(() => localStorage.getItem('moyu_translator_last_input') || '');
  const [dictionary, setDictionary] = useState(null);
  const [prefDictionaryId, setPrefDictionaryId] = useState(() => localStorage.getItem('pref_dictionary') || '1983_mainland');
  const [customDicts, setCustomDicts] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('moyu_custom_dicts') || '[]');
    } catch {
      return [];
    }
  });
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isDictDropdownOpen, setIsDictDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);
  const [fontSize, setFontSize] = useState(15);

  // 语音模式状态
  const [mode, setMode] = useState('text'); // 'text' | 'voice'
  const [conversationHistory, setConversationHistory] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('moyu_voice_history') || '[]');
    } catch {
      return [];
    }
  });
  const chatScrollRef = useRef(null);

  const { t } = useI18n();

  const handleFinalResult = useCallback(
    (finalText) => {
      if (!dictionary || !finalText) return;
      const codes = chineseToCodes(finalText, dictionary.charToCode);
      const newItem = { id: Date.now(), text: finalText, codes };
      setConversationHistory((prev) => {
        const next = [...prev, newItem].slice(-50);
        localStorage.setItem('moyu_voice_history', JSON.stringify(next));
        return next;
      });
    },
    [dictionary]
  );

  const { isListening, transcript, error, startListening, stopListening } = useSpeechRecognition({
    onFinalResult: handleFinalResult,
  });

  // 派生输入类型与翻译结果，避免 effect + 多余 state 同步
  const { inputType, chineseOutput, codesOutput } = useMemo(() => {
    if (!dictionary || mode === 'voice' || inputText.trim() === '') {
      return { inputType: 'none', chineseOutput: '', codesOutput: '' };
    }
    if (isMainlyMorse(inputText)) {
      const codes = morseToCodes(inputText);
      return {
        inputType: 'morse',
        codesOutput: codes,
        chineseOutput: codesToChinese(codes, dictionary.codeToChar),
      };
    }
    if (isMainlyCodes(inputText)) {
      return {
        inputType: 'codes',
        codesOutput: inputText,
        chineseOutput: codesToChinese(inputText, dictionary.codeToChar),
      };
    }
    return {
      inputType: 'chinese',
      codesOutput: chineseToCodes(inputText, dictionary.charToCode),
      chineseOutput: inputText,
    };
  }, [inputText, dictionary, mode]);

  const isClearDisabled = mode === 'text' ? !inputText.trim() : conversationHistory.length === 0;

  const handleClear = () => {
    if (mode === 'text') {
      if (!inputText) return;
      setInputText('');
    } else {
      if (!conversationHistory.length) return;
      if (confirm(t('translator.voice.clearConfirm'))) {
        setConversationHistory([]);
        localStorage.removeItem('moyu_voice_history');
      }
    }
  };

  const handleDeleteVoiceItem = (id) => {
    setConversationHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      localStorage.setItem('moyu_voice_history', JSON.stringify(next));
      return next;
    });
  };

  // 点击外部关闭字典下拉菜单
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsDictDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // 持久化最近输入文本
  useEffect(() => {
    if (mode === 'voice') return;
    if (inputText) {
      localStorage.setItem('moyu_translator_last_input', inputText);
    } else {
      localStorage.removeItem('moyu_translator_last_input');
    }
  }, [inputText, mode]);

  useEffect(() => {
    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;

    const loadDictionary = () => {
      if (prefDictionaryId.startsWith('custom_')) {
        try {
          const dictData = JSON.parse(localStorage.getItem(`moyu_dict_${prefDictionaryId}`));
          if (dictData) {
            if (!cancelled) setDictionary(dictData);
            return;
          }
        } catch (e) {
          console.error('Failed to load custom dictionary', e);
        }
      }

      // 回退至内置字典
      const file = '/dict/mapping.json';
      fetch(file, controller ? { signal: controller.signal } : undefined)
        .then((res) => res.json())
        .then((data) => {
          if (!cancelled) setDictionary(data);
        })
        .catch((err) => {
          if (!cancelled && err?.name !== 'AbortError') {
            console.error(`Failed to load ${file}`, err);
          }
        });
    };

    loadDictionary();
    localStorage.setItem('pref_dictionary', prefDictionaryId);

    return () => {
      cancelled = true;
      if (controller) controller.abort();
    };
  }, [prefDictionaryId]);

  // 语音模式自动滚动到底部
  useEffect(() => {
    if (mode === 'voice' && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [conversationHistory, transcript, mode]);

  const toggleMic = () => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  };

  const handleImportFile = (file) => {
    const reader = new FileReader();
    reader.onerror = () => alert(t('dict.import.error.read'));
    reader.onload = (event) => {
      try {
        const text = event.target.result;
        const charToCode = {};
        const codeToChar = {};

        if (file.name.endsWith('.json')) {
          const data = JSON.parse(text);
          const mapping = data.charToCode || data;
          for (const [char, code] of Object.entries(mapping)) {
            if (typeof code === 'string' || typeof code === 'number') {
              charToCode[char] = code;
              codeToChar[code] = char;
            }
          }
        } else {
          text.split('\n').forEach((line) => {
            const parts = line.split('=');
            if (parts.length === 2) {
              const char = parts[0].trim();
              const code = parts[1].trim();
              if (char && code) {
                charToCode[char] = code;
                codeToChar[code] = char;
              }
            }
          });
        }

        const newId = `custom_${Date.now()}`;
        const newDictName = file.name;

        localStorage.setItem(`moyu_dict_${newId}`, JSON.stringify({ charToCode, codeToChar }));

        const newDicts = [...customDicts, { id: newId, name: newDictName }];
        setCustomDicts(newDicts);
        localStorage.setItem('moyu_custom_dicts', JSON.stringify(newDicts));

        setPrefDictionaryId(newId);
        setIsImportModalOpen(false);
      } catch (err) {
        console.error('Failed to parse dict file', err);
        alert(t('dict.import.error.format'));
      }
    };
    reader.readAsText(file);
  };

  const handleDeleteDict = () => {
    if (!prefDictionaryId.startsWith('custom_')) return;
    if (confirm(t('dict.delete.confirm'))) {
      localStorage.removeItem(`moyu_dict_${prefDictionaryId}`);
      const newDicts = customDicts.filter((d) => d.id !== prefDictionaryId);
      setCustomDicts(newDicts);
      localStorage.setItem('moyu_custom_dicts', JSON.stringify(newDicts));
      setPrefDictionaryId('1983_mainland');
    }
  };

  if (!dictionary) {
    return (
      <div className="h-full flex items-center justify-center bg-surface-subtle">
        <div className="flex flex-col items-center gap-3 text-indigo-500">
          <Wand2 className="animate-pulse" size={32} />
          <span className="text-sm font-medium">{t('translator.loading')}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-surface-subtle p-4 md:p-6 gap-4 md:gap-6 overflow-hidden">
      {/* 顶部标题与模式切换栏 */}
      <div className="shrink-0 flex items-center justify-between gap-2 sm:gap-4 select-none">
        <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
          {mode === 'text' ? (
            <Edit3 size={18} className="text-indigo-500 shrink-0 md:w-5 md:h-5" />
          ) : (
            <Mic size={18} className="text-indigo-500 shrink-0 md:w-5 md:h-5" />
          )}
          <span className="text-sm md:text-base font-bold text-ink-base tracking-wider whitespace-nowrap">
            {t('translator.editor.title')}
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0 flex-nowrap justify-end">
          {/* 字典选择器 */}
          <div className="flex items-center gap-1.5 px-2 h-7 md:h-8 bg-surface-elevated border border-line-default shadow-sm rounded-lg shrink-0 relative z-50">
            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                className="flex items-center gap-1 px-1 -ml-1 h-5 md:h-6 cursor-pointer hover:bg-surface-hover rounded transition-colors"
                onClick={() => setIsDictDropdownOpen((prev) => !prev)}
              >
                <span className="text-[11px] md:text-xs font-medium text-ink-base select-none truncate whitespace-nowrap max-w-[80px] md:max-w-[120px]">
                  {prefDictionaryId === '1983_mainland'
                    ? t('settings.dict.1983m')
                    : customDicts.find((d) => d.id === prefDictionaryId)?.name || t('dict.selector.notfound')}
                </span>
                <ChevronDown size={13} className="text-ink-muted shrink-0" />
              </button>

              {isDictDropdownOpen && (
                <div className="absolute top-full right-0 mt-2 w-48 md:w-56 py-1 bg-surface-popover border border-line-default shadow-lg rounded-lg z-50 animate-in fade-in slide-in-from-top-1">
                  <div className="px-2 py-1">
                    <div className="px-2 mb-1 text-[10px] font-bold text-ink-muted uppercase tracking-wider">
                      {t('dict.selector.builtin')}
                    </div>
                    <button
                      type="button"
                      className={`w-full text-left px-2 py-1.5 text-xs rounded cursor-pointer ${
                        prefDictionaryId === '1983_mainland'
                          ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 font-medium'
                          : 'text-ink-base hover:bg-surface-hover'
                      }`}
                      onClick={() => {
                        setPrefDictionaryId('1983_mainland');
                        setIsDictDropdownOpen(false);
                      }}
                    >
                      {t('settings.dict.1983m')}
                    </button>
                  </div>

                  {customDicts.length > 0 && (
                    <>
                      <div className="h-px bg-line-default my-1 mx-2" />
                      <div className="px-2 py-1 max-h-40 md:max-h-52 overflow-y-auto custom-scrollbar">
                        <div className="px-2 mb-1 text-[10px] font-bold text-ink-muted uppercase tracking-wider">
                          {t('dict.selector.custom')}
                        </div>
                        {customDicts.map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            className={`w-full text-left px-2 py-1.5 text-xs rounded cursor-pointer truncate ${
                              prefDictionaryId === d.id
                                ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 font-medium'
                                : 'text-ink-base hover:bg-surface-hover'
                            }`}
                            onClick={() => {
                              setPrefDictionaryId(d.id);
                              setIsDictDropdownOpen(false);
                            }}
                            title={d.name}
                          >
                            {d.name}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {prefDictionaryId.startsWith('custom_') && (
              <button
                type="button"
                onClick={handleDeleteDict}
                className="p-0.5 ml-0.5 text-rose-400 hover:text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded cursor-pointer"
                title={t('dict.btn.delete')}
              >
                <Trash2 size={13} />
              </button>
            )}

            <div className="w-px h-3.5 bg-line-default mx-1" />

            <button
              type="button"
              onClick={() => setIsImportModalOpen(true)}
              className="flex items-center gap-1 text-[11px] md:text-xs text-indigo-500 hover:text-indigo-600 dark:text-indigo-400 transition-colors font-medium whitespace-nowrap cursor-pointer"
              title={t('dict.import.title')}
            >
              <Upload size={13} />
              <span className="hidden sm:inline">{t('dict.btn.import')}</span>
            </button>
          </div>

          {/* 统一清空按钮（文本/语音模式共用） */}
          <button
            type="button"
            onClick={handleClear}
            disabled={isClearDisabled}
            className="flex items-center gap-1 px-2 md:px-2.5 h-7 md:h-8 text-[11px] md:text-xs bg-surface-elevated border border-line-default shadow-sm rounded-lg transition-all text-ink-base hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800/60 hover:bg-rose-50/50 dark:hover:bg-rose-950/20 disabled:opacity-40 disabled:pointer-events-none cursor-pointer active:scale-95 font-medium shrink-0 whitespace-nowrap"
            title={mode === 'text' ? t('translator.clear.text') : t('translator.clear.voice')}
          >
            <Trash2 size={13} className="shrink-0 text-ink-muted" />
            <span>{t('translator.clear.btn')}</span>
          </button>

          {/* 模式切换 */}
          <div className="flex items-center bg-surface-muted p-1 rounded-lg shrink-0 flex-nowrap">
            <button
              type="button"
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1 text-xs rounded-md transition-all whitespace-nowrap cursor-pointer ${
                mode === 'text'
                  ? 'bg-surface-elevated shadow-sm text-indigo-500 dark:text-indigo-400 font-medium'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
              onClick={() => setMode('text')}
            >
              <Keyboard size={14} />
              <span>{t('translator.mode.text')}</span>
            </button>
            <button
              type="button"
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1 text-xs rounded-md transition-all whitespace-nowrap cursor-pointer ${
                mode === 'voice'
                  ? 'bg-surface-elevated shadow-sm text-indigo-500 dark:text-indigo-400 font-medium'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
              onClick={() => setMode('voice')}
            >
              <Mic size={14} />
              <span>{t('translator.mode.voice')}</span>
            </button>
          </div>
        </div>
      </div>

      {mode === 'text' ? (
        <>
          {/* 输入面板 */}
          <div className="flex-[0.8] flex flex-col bg-surface-card rounded-2xl shadow-sm border border-line-default overflow-hidden transition-all hover:shadow-md">
            <div className="flex flex-wrap items-center justify-end gap-2 min-h-12 px-4 md:px-5 py-2 bg-surface-subtle border-b border-line-subtle">
              <FontSizeAdjuster fontSize={fontSize} setFontSize={setFontSize} />

              {inputType !== 'none' && (
                <div className="shrink-0 flex items-center gap-1.5 px-2 py-1 rounded-full bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-[10px] font-bold tracking-widest uppercase">
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
                  <span className="hidden sm:inline">
                    {inputType === 'chinese' ? 'Text' : inputType === 'codes' ? 'Codes' : 'Morse'}
                  </span>
                </div>
              )}
            </div>
            <textarea
              style={{ fontSize: `${fontSize}px` }}
              className="flex-1 w-full p-6 bg-transparent resize-none focus:outline-none text-ink-base placeholder-ink-muted custom-scrollbar font-sans leading-relaxed transition-colors"
              placeholder={t('translator.editor.placeholder')}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              autoFocus
            />
          </div>

          {/* 输出面板 */}
          <div className="flex-[1.2] flex flex-col md:flex-row min-w-0 gap-4 md:gap-5">
            {inputType === 'none' ? (
              <div className="flex-1 flex flex-col items-center justify-center bg-surface-card/60 border border-dashed border-line-strong rounded-2xl text-ink-muted select-none p-8 text-center backdrop-blur-sm">
                <Wand2 size={48} className="mb-4 opacity-20" strokeWidth={1} />
                <p className="text-[14px] font-medium">{t('translator.output.placeholder')}</p>
                <p className="text-[12px] mt-2 opacity-70">Type anything on the left to see magic happen</p>
              </div>
            ) : (
              <>
                {inputType !== 'chinese' && (
                  <OutputCard
                    title={t('translator.chinese')}
                    content={chineseOutput}
                    icon={MessageSquare}
                    colorClass="text-emerald-500"
                    fontSize={fontSize}
                  />
                )}
                {inputType !== 'codes' && (
                  <OutputCard
                    title={t('translator.codes')}
                    content={codesOutput}
                    icon={Hash}
                    colorClass="text-blue-500"
                    fontSize={fontSize}
                  />
                )}
              </>
            )}
          </div>
        </>
      ) : (
        /* 语音模式界面 */
        <div className="flex-1 flex flex-col bg-surface-card rounded-2xl shadow-sm border border-line-default overflow-hidden relative">
          {/* 对话历史区 */}
          <div
            ref={chatScrollRef}
            className="flex-1 overflow-y-auto p-4 md:p-6 pb-32 md:pb-36 custom-scrollbar flex flex-col gap-6"
          >
            {conversationHistory.length === 0 && !isListening && (
              <div className="flex-1 flex flex-col items-center justify-center text-ink-muted">
                <Mic size={48} className="mb-4 opacity-20" />
                <p>{t('translator.voice.tapToTalk')}</p>
              </div>
            )}

            {conversationHistory.map((item) => (
              <div
                key={item.id}
                className="group relative flex flex-col gap-2 border-b border-line-subtle pb-4 last:border-0 last:pb-0 transition-opacity"
              >
                <button
                  type="button"
                  onClick={() => handleDeleteVoiceItem(item.id)}
                  className="absolute top-0 right-0 opacity-0 group-hover:opacity-100 transition-all p-1 text-ink-muted hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-md cursor-pointer border border-transparent hover:border-rose-200 dark:hover:border-rose-800/40"
                  title={t('translator.voice.deleteItem')}
                >
                  <Trash2 size={13} />
                </button>

                <div className="flex items-start gap-3 pr-7">
                  <div className="mt-1 shrink-0 bg-surface-muted text-ink-secondary text-[10px] font-bold px-1.5 py-0.5 rounded uppercase tracking-widest select-none">
                    ZH
                  </div>
                  <p style={{ fontSize: `${fontSize}px` }} className="break-words font-sans text-ink-base leading-relaxed flex-1">
                    {item.text}
                  </p>
                </div>
                <div className="flex items-start gap-3 pr-7">
                  <div className="mt-1 shrink-0 bg-indigo-50 dark:bg-indigo-500/10 text-indigo-500 dark:text-indigo-400 text-[10px] font-bold px-1.5 py-0.5 rounded uppercase tracking-widest select-none">
                    CODE
                  </div>
                  <p
                    style={{ fontSize: `${fontSize}px` }}
                    className="break-words font-mono text-indigo-600 dark:text-indigo-400 leading-relaxed flex-1"
                  >
                    {item.codes}
                  </p>
                </div>
              </div>
            ))}

            {/* 临时听写结果 */}
            {isListening && transcript && (
              <div className="flex items-start gap-3 animate-pulse opacity-70">
                <div className="mt-1 shrink-0 bg-surface-muted text-ink-secondary text-[10px] font-bold px-1.5 py-0.5 rounded uppercase tracking-widest select-none">
                  ZH
                </div>
                <p style={{ fontSize: `${fontSize}px` }} className="break-words font-sans text-ink-secondary leading-relaxed flex-1">
                  {transcript}
                </p>
              </div>
            )}

            {error && (
              <div className="self-center flex flex-col items-center gap-2 max-w-lg mx-auto text-center mt-4">
                <div className="bg-rose-50 dark:bg-rose-500/10 text-rose-500 border border-rose-200/80 dark:border-rose-800/40 px-4 py-2 rounded-full text-xs md:text-sm select-none shadow-2xs">
                  {error === 'not-supported'
                    ? t('translator.voice.notsupported')
                    : error === 'not-allowed'
                      ? t('translator.voice.notAllowed')
                      : error === 'service-not-allowed'
                        ? t('translator.voice.serviceNotAllowed')
                        : error === 'network'
                          ? t('translator.voice.networkError')
                          : error === 'audio-capture'
                            ? t('translator.voice.audioCapture')
                            : t('translator.voice.error')}
                </div>
                {error === 'network' && (
                  <p className="text-[12px] text-ink-secondary leading-relaxed px-4">
                    {t('translator.voice.networkTip')}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 底部语音控制 */}
          <div className="absolute bottom-0 left-0 right-0 p-4 md:p-6 bg-gradient-to-t from-surface-card via-surface-card to-transparent flex flex-col items-center justify-end pointer-events-none">
            <div className="pointer-events-auto flex flex-col items-center gap-3">
              <span
                className={`text-sm font-medium transition-opacity ${
                  isListening ? 'text-indigo-500 opacity-100' : 'text-ink-muted opacity-0'
                }`}
              >
                {t('translator.voice.listening')}
              </span>
              <button
                type="button"
                onClick={toggleMic}
                className={`relative group w-16 h-16 md:w-20 md:h-20 flex items-center justify-center rounded-full transition-all duration-300 cursor-pointer ${
                  isListening
                    ? 'bg-indigo-500 text-white scale-110 shadow-lg shadow-indigo-500/30'
                    : 'bg-surface-muted text-ink-secondary hover:bg-indigo-50 dark:hover:bg-surface-hover hover:text-indigo-500 shadow-sm'
                }`}
              >
                {isListening && (
                  <>
                    <span
                      className="absolute inset-0 rounded-full bg-indigo-500 animate-ping opacity-20"
                      style={{ animationDuration: '1.5s' }}
                    />
                    <span
                      className="absolute inset-0 rounded-full bg-indigo-500 animate-ping opacity-20"
                      style={{ animationDuration: '1.5s', animationDelay: '0.5s' }}
                    />
                  </>
                )}
                <Mic className="relative z-10 w-7 h-7 md:w-8 md:h-8" />
              </button>
            </div>
          </div>
        </div>
      )}

      {isImportModalOpen && (
        <Suspense fallback={null}>
          <ImportDictModal
            isOpen={isImportModalOpen}
            onClose={() => setIsImportModalOpen(false)}
            onImport={handleImportFile}
          />
        </Suspense>
      )}
    </div>
  );
}
