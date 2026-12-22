import React, { useEffect, useRef, useCallback, useMemo, forwardRef, useImperativeHandle } from 'react';
import useHighlighter from './useHighlighter';
import { saveReadingProgress, loadReadingProgress } from '../../utils/store';
import { getFontFamilyCss } from '../../config/fonts';
import { parseTelegramContent } from '../../utils/telegramParser';

const TxtEngine = forwardRef(({ bookData, parsedTelegram, fontSize = 20, fontFamily = 'Cascadia Mono', viewMode = 'grid' }, ref) => {
  const viewerRef = useRef(null);
  const scrollTimeoutRef = useRef(null);
  const hasLoadedProgressRef = useRef(false);
  const isRestoringScrollRef = useRef(false);
  const restoreFrameRef = useRef(null);
  const pendingScrollRef = useRef(null);
  const cachedDataRef = useRef({ text: '', nodes: [] });
  const currentFontFamily = useMemo(() => getFontFamilyCss(fontFamily), [fontFamily]);

  const getProgressKey = useCallback(() => {
    return bookData?.type === 'epub' 
      ? `${bookData.name}_ch_${bookData.currentChapterIndex || 0}` 
      : bookData?.name || 'untitled';
  }, [bookData?.name, bookData?.type, bookData?.currentChapterIndex]);

  const flushPendingScroll = useCallback((expectedKey = null) => {
    if (scrollTimeoutRef.current) {
      clearTimeout(scrollTimeoutRef.current);
      scrollTimeoutRef.current = null;
    }
    const pending = pendingScrollRef.current;
    if (!pending) return false;
    if (expectedKey !== null && pending.key !== expectedKey) return false;
    pendingScrollRef.current = null;
    saveReadingProgress(pending.key, pending.scrollTop);
    return true;
  }, []);

  // 优先复用父层已解析的电报结构，避免重复正则解析
  const fallbackParsed = useMemo(
    () => (parsedTelegram ? null : parseTelegramContent(bookData?.data || '')),
    [parsedTelegram, bookData?.data]
  );
  const { rows, cleanText, rawTokens, isGridEligible } = parsedTelegram || fallbackParsed;

  const handleScrollRequest = useCallback((rect) => {
    const container = viewerRef.current;
    if (container && container.scrollHeight > container.clientHeight + 10) {
      const containerRect = container.getBoundingClientRect();
      if (rect.top < containerRect.top + 30 || rect.bottom > containerRect.bottom - 30) {
        container.scrollTo({ top: container.scrollTop + (rect.top - containerRect.top) - containerRect.height / 2, behavior: 'auto' });
      }
    }
  }, []);

  const lastPlayedTokenRef = useRef(null);
  const currentPlaybackStartRef = useRef(0);

  const { 
    textRootRef, 
    textNodesRef, 
    clearHighlight: rawClearHighlight, 
    resetHighlightState, 
    highlightToken: rawHighlightToken,
    restoreHighlight 
  } = useHighlighter(handleScrollRequest);

  const clearHighlight = useCallback(() => {
    lastPlayedTokenRef.current = null;
    rawClearHighlight();
  }, [rawClearHighlight]);

  const highlightToken = useCallback((token) => {
    if (token) {
      lastPlayedTokenRef.current = token;
    }
    rawHighlightToken(token);
  }, [rawHighlightToken]);

  const extractNodes = useCallback(() => {
    const root = viewerRef.current;
    if (!root) return { text: '', nodes: [] };

    textRootRef.current = root;
    let text = '';
    const nodes = [];
    const walker = root.ownerDocument.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) => {
          if (node.parentElement?.closest('[data-skip-speech="true"]')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      },
      false
    );

    let node;
    let currentOffset = 0;
    while ((node = walker.nextNode())) {
      const nodeText = node.nodeValue;
      const len = nodeText.length;
      text += nodeText;
      nodes.push({ 
        node, 
        length: len,
        start: currentOffset,
        end: currentOffset + len
      });
      currentOffset += len;
    }
    textNodesRef.current = nodes;
    cachedDataRef.current = { text, nodes };
    return { text, nodes };
  }, [textRootRef, textNodesRef]);

  // 初始化书籍时重置高亮、恢复阅读进度并预索引文本节点
  useEffect(() => {
    clearHighlight();
    resetHighlightState();
    cachedDataRef.current = { text: '', nodes: [] };

    let cancelled = false;
    hasLoadedProgressRef.current = false;
    isRestoringScrollRef.current = false;
    if (restoreFrameRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(restoreFrameRef.current);
      restoreFrameRef.current = null;
    }

    const progressKey = getProgressKey();

    loadReadingProgress(progressKey).then(scrollPos => {
      if (cancelled || !viewerRef.current) return;
      isRestoringScrollRef.current = true;
      if (typeof scrollPos === 'number' && Number.isFinite(scrollPos) && scrollPos > 0) {
        viewerRef.current.scrollTop = scrollPos;
      } else {
        viewerRef.current.scrollTop = 0;
      }
      if (typeof requestAnimationFrame === 'function') {
        restoreFrameRef.current = requestAnimationFrame(() => {
          restoreFrameRef.current = null;
          if (cancelled) return;
          isRestoringScrollRef.current = false;
          hasLoadedProgressRef.current = true;
        });
      } else {
        isRestoringScrollRef.current = false;
        hasLoadedProgressRef.current = true;
      }
    });

    // 预提取并缓存文本节点，避免用户点击播放时产生主线程 TreeWalker 卡顿
    const timer = setTimeout(() => {
      extractNodes();
    }, 50);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (restoreFrameRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(restoreFrameRef.current);
        restoreFrameRef.current = null;
      }
    };
  }, [bookData, getProgressKey, clearHighlight, resetHighlightState, extractNodes]);

  // 当排版模式发生切换时（如 10列网格 <-> 纯文本视图）：
  // 1. 立即清空旧 DOM 节点引用，防止向卸载的旧 DOM 派发 Range；
  // 2. 使用 requestAnimationFrame 等待 React 完成新 DOM 渲染挂载；
  // 3. 重新提取全新 DOM 树的文本节点 (TextNodes)；
  // 4. 100% 完整复原当前已播进度条（浅蓝底选区）与活动字符（深蓝高亮）！
  useEffect(() => {
    textNodesRef.current = [];
    cachedDataRef.current = { text: '', nodes: [] };

    const frameId = requestAnimationFrame(() => {
      extractNodes();
      if (lastPlayedTokenRef.current) {
        restoreHighlight(lastPlayedTokenRef.current, currentPlaybackStartRef.current || 0);
      }
    });

    return () => cancelAnimationFrame(frameId);
  }, [viewMode, extractNodes, restoreHighlight, textNodesRef]);

  // Debounced scroll handler (300ms)
  const handleTxtScroll = useCallback((e) => {
    if (isRestoringScrollRef.current || !hasLoadedProgressRef.current) {
      return;
    }
    const key = getProgressKey();
    const scrollTop = e.target.scrollTop;
    pendingScrollRef.current = { key, scrollTop };
    if (scrollTimeoutRef.current) {
      clearTimeout(scrollTimeoutRef.current);
    }
    scrollTimeoutRef.current = setTimeout(() => {
      scrollTimeoutRef.current = null;
      if (pendingScrollRef.current?.key === key) {
        pendingScrollRef.current = null;
      }
      saveReadingProgress(key, scrollTop);
    }, 300);
  }, [getProgressKey]);

  // Flush only pending debounced scroll on chapter switch/unmount (never read clamped new-chapter DOM scrollTop)
  useEffect(() => {
    const key = getProgressKey();
    return () => {
      flushPendingScroll(key);
      clearHighlight();
    };
  }, [getProgressKey, flushPendingScroll, clearHighlight]);

  // 窗口关闭/页面离开时立即同步冲刷 300ms 防抖内的最新滚动位置
  useEffect(() => {
    const handleBeforeClose = () => {
      flushPendingScroll();
    };
    window.addEventListener('moyu:before-close', handleBeforeClose);
    window.addEventListener('pagehide', handleBeforeClose);
    window.addEventListener('beforeunload', handleBeforeClose);
    return () => {
      window.removeEventListener('moyu:before-close', handleBeforeClose);
      window.removeEventListener('pagehide', handleBeforeClose);
      window.removeEventListener('beforeunload', handleBeforeClose);
    };
  }, [flushPendingScroll]);

  useImperativeHandle(ref, () => ({
    getChapterText: async () => {
      const root = viewerRef.current;
      if (!root) return { text: '', startIndex: 0 };

      textRootRef.current = root;
      let { text, nodes } = cachedDataRef.current;
      if (!nodes || nodes.length === 0 || !text) {
        const extracted = extractNodes();
        text = extracted.text;
        nodes = extracted.nodes;
      } else {
        textNodesRef.current = nodes;
      }

      resetHighlightState();
      
      let startIndex = 0;

      // Selection support: start playback from selected text
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        for (const n of nodes) {
          if (n.node === range.startContainer) {
            startIndex = (n.start !== undefined ? n.start : 0) + range.startOffset;
            break;
          }
        }
        sel.removeAllRanges();
      }

      currentPlaybackStartRef.current = startIndex;
      return { text, startIndex };
    },
    highlightToken,
    clearHighlight,
    saveProgress: () => {
      const flushed = flushPendingScroll();
      if (!flushed && hasLoadedProgressRef.current && viewerRef.current) {
        try { saveReadingProgress(getProgressKey(), viewerRef.current.scrollTop); } catch {}
      }
    }
  }));

  const isGridView = viewMode === 'grid' && isGridEligible;

  return (
    <div 
      ref={viewerRef}
      onScroll={handleTxtScroll}
      className={`w-full h-full overflow-y-auto overflow-x-auto select-text relative custom-scrollbar ${
        isGridView ? 'p-2 sm:p-3 md:p-4' : 'p-3 sm:p-5 md:p-6'
      }`}
    >
      {isGridView ? (
        /* 100% 纯净 10 列表格电报稿纸排版：紧凑字距、自然列宽、无大片空白浪费、行距与文本模式严格一致 */
        <table 
          className="border-collapse select-text font-mono border border-line-default shadow-2xs rounded-lg overflow-hidden"
        >
          <thead>
            <tr data-skip-speech="true" className="text-[11.5px] text-ink-muted select-none bg-surface-subtle border-b border-line-default">
              {/* Left Line Number Gutter */}
              <th className="py-1 px-1.5 text-center font-medium select-none border-r border-line-default min-w-[28px]">
                #
              </th>
              {/* 10 Column Headers: 1 space width spacing */}
              {Array.from({ length: 10 }).map((_, colIdx) => (
                <th 
                  key={colIdx} 
                  className="py-1 px-1 text-center font-medium tracking-wider select-none border-r last:border-r-0 border-line-subtle"
                >
                  {String(colIdx + 1).padStart(2, '0')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line-default">
            {rows.map((row, rowIdx) => (
              <tr 
                key={rowIdx} 
                className={`group transition-colors ${
                  rowIdx % 2 === 1 
                    ? 'bg-surface-stripe hover:bg-indigo-100/70 dark:hover:bg-indigo-950/60' 
                    : 'bg-surface-app hover:bg-surface-hover'
                }`}
              >
                {/* Left Line Number Gutter */}
                <td 
                  data-skip-speech="true" 
                  className={`py-0 px-1.5 text-center select-none text-[11px] font-medium border-r border-line-strong align-middle ${
                    rowIdx % 2 === 1
                      ? 'bg-surface-muted/70 text-ink-secondary group-hover:text-ink-base'
                      : 'bg-surface-subtle text-ink-muted group-hover:text-ink-base'
                  }`}
                  style={{ lineHeight: 1.3 }}
                >
                  {String(rowIdx + 1).padStart(2, '0')}
                </td>
                {/* 10 Data Columns */}
                {Array.from({ length: 10 }).map((_, colIdx) => {
                  const token = row[colIdx];
                  const globalIdx = rowIdx * 10 + colIdx;
                  const isLastToken = globalIdx >= (rawTokens?.length || 0) - 1;
                  return (
                    <td
                      key={colIdx}
                      className="py-0 px-1 text-center whitespace-nowrap font-normal align-middle border-r last:border-r-0 border-line-subtle"
                      style={{
                        fontSize: `${fontSize}px`,
                        lineHeight: 1.3,
                        fontFamily: currentFontFamily,
                        fontVariantLigatures: 'none',
                        fontVariantNumeric: 'tabular-nums',
                        fontFeatureSettings: '"liga" 0, "calt" 0, "dlig" 0'
                      }}
                    >
                      {token ? (
                        <>
                          <span className="morse-word px-0.5 rounded-sm text-ink-base hover:text-indigo-600 dark:hover:text-indigo-400 inline-block leading-[1.3]">
                            {token}
                          </span>
                          {!isLastToken && (
                            <span 
                              className="text-transparent select-none inline-block w-0 overflow-hidden leading-none align-baseline pointer-events-none" 
                              aria-hidden="true"
                            >
                              {' '}
                            </span>
                          )}
                        </>
                      ) : (
                        <span data-skip-speech="true" className="text-transparent select-none inline-block leading-[1.3]">&nbsp;</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        /* 纯文本视图：铺满视口宽度自适应 (w-full)、自然折行排版、行距与字号完全由用户掌控 */
        <div 
          className="w-full min-h-full whitespace-pre-wrap font-normal text-ink-base"
          style={{ 
            fontSize: `${fontSize}px`, 
            lineHeight: 1.3,
            fontFamily: currentFontFamily,
            fontVariantLigatures: 'none',
            fontFeatureSettings: '"liga" 0, "calt" 0, "dlig" 0'
          }}
        >
          {cleanText || bookData?.data}
        </div>
      )}
    </div>
  );
});

TxtEngine.displayName = 'TxtEngine';

export default React.memo(TxtEngine);
