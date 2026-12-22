import { useRef, useCallback } from 'react';
import { findNodeIndexByCharOffset, resolveHighlightSegments } from './highlighterUtils';

const SCROLL_THROTTLE_MS = 250;

/**
 * 摩尔斯播放高性能高亮 Hook
 * - Fast-Path (当前/下一节点) + O(log N) 二分查找
 * - 持久化复用 Range 与 CSS Highlight 实例，降低高频播放 GC 压力
 * - CSS Custom Highlight API 不可用时自动降级到 DOM Overlay
 */
export default function useHighlighter(onScrollRequest) {
  const textRootRef = useRef(null);
  const textNodesRef = useRef([]);
  const lastNodeIdxRef = useRef(0);
  const startNodeIdxRef = useRef(0);
  const startOffsetRef = useRef(0);
  const completedRangesRef = useRef([]);
  const lastProcessedNodeIdxRef = useRef(-1);
  const lastScrollCheckTimeRef = useRef(0);
  const activeRangeRef = useRef(null);
  const currentSliceRangeRef = useRef(null);
  const playedHighlightRef = useRef(null);
  const activeHighlightRef = useRef(null);

  const ensureHighlights = useCallback(() => {
    if (typeof window === 'undefined' || !window.CSS?.highlights || typeof window.Highlight !== 'function') {
      return null;
    }
    if (!playedHighlightRef.current || !activeHighlightRef.current) {
      playedHighlightRef.current = new window.Highlight();
      activeHighlightRef.current = new window.Highlight();
    }
    return {
      playedHighlight: playedHighlightRef.current,
      activeHighlight: activeHighlightRef.current,
    };
  }, []);

  const resetHighlightState = useCallback(() => {
    lastNodeIdxRef.current = 0;
    startNodeIdxRef.current = 0;
    startOffsetRef.current = 0;
    completedRangesRef.current = [];
    lastProcessedNodeIdxRef.current = -1;
    activeRangeRef.current = null;
    currentSliceRangeRef.current = null;
    playedHighlightRef.current?.clear();
    activeHighlightRef.current?.clear();
  }, []);

  const clearHighlight = useCallback(() => {
    try {
      resetHighlightState();
      playedHighlightRef.current = null;
      activeHighlightRef.current = null;

      if (typeof window !== 'undefined' && window.CSS?.highlights) {
        window.CSS.highlights.delete('morse-active');
        window.CSS.highlights.delete('morse-played');
      }
      const overlay = textRootRef.current?.querySelector('#morse-active-overlay') || document.getElementById('morse-active-overlay');
      if (overlay) overlay.remove();
    } catch (e) {
      console.warn('Failed to clear highlight', e);
    }
  }, [resetHighlightState]);

  /**
   * 统一底层高亮应用逻辑：供增量播放 highlightToken 与排版切换 restoreHighlight 共用
   */
  const applyHighlightAtRange = useCallback((targetNode, targetOffset, curStartOffset, curEndOffset, { syncPlayed = false, immediateScroll = false } = {}) => {
    if (!activeRangeRef.current) {
      activeRangeRef.current = document.createRange();
    }
    const targetRange = activeRangeRef.current;
    targetRange.setStart(targetNode, targetOffset);
    targetRange.setEnd(targetNode, Math.min(targetNode.nodeValue.length, targetOffset + 1));

    const char = targetNode.nodeValue[targetOffset];
    const isVisibleChar = Boolean(char && char !== '\n' && char !== '\r');
    const highlights = ensureHighlights();

    if (highlights) {
      try {
        const { playedHighlight, activeHighlight } = highlights;

        if (syncPlayed) {
          playedHighlight.clear();
          for (const range of completedRangesRef.current) {
            playedHighlight.add(range);
          }
        }

        if (!currentSliceRangeRef.current) {
          currentSliceRangeRef.current = document.createRange();
        }
        const currentSliceRange = currentSliceRangeRef.current;

        if (curEndOffset > curStartOffset) {
          currentSliceRange.setStart(targetNode, curStartOffset);
          currentSliceRange.setEnd(targetNode, curEndOffset);
          playedHighlight.add(currentSliceRange);
        } else {
          playedHighlight.delete(currentSliceRange);
        }

        if (playedHighlight.size > 0) {
          if (window.CSS.highlights.get('morse-played') !== playedHighlight) {
            window.CSS.highlights.set('morse-played', playedHighlight);
          }
        } else {
          window.CSS.highlights.delete('morse-played');
        }

        if (isVisibleChar) {
          if (!activeHighlight.has(targetRange) || activeHighlight.size !== 1) {
            activeHighlight.clear();
            activeHighlight.add(targetRange);
          }
          if (window.CSS.highlights.get('morse-active') !== activeHighlight) {
            window.CSS.highlights.set('morse-active', activeHighlight);
          }
        } else {
          activeHighlight.clear();
          window.CSS.highlights.delete('morse-active');
        }
      } catch {
        // 忽略 DOM 卸载瞬间的选区越界异常
      }
    } else if (textRootRef.current) {
      // 降级方案：CSS Custom Highlight API 不可用时使用绝对定位覆盖层
      const container = textRootRef.current;
      let overlay = container.querySelector('#morse-active-overlay') || document.getElementById('morse-active-overlay');
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'morse-active-overlay';
        Object.assign(overlay.style, {
          position: 'absolute',
          backgroundColor: '#4f46e5',
          color: '#ffffff',
          borderRadius: '2px',
          pointerEvents: 'none',
          zIndex: '50',
          transition: 'none',
        });
        container.appendChild(overlay);
      }

      const rect = targetRange.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      if (!isVisibleChar || rect.width <= 0 || rect.height <= 0) {
        overlay.style.opacity = '0';
      } else {
        Object.assign(overlay.style, {
          left: `${rect.left - containerRect.left + container.scrollLeft}px`,
          top: `${rect.top - containerRect.top + container.scrollTop}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
          opacity: '1',
        });
      }
    }

    if (onScrollRequest) {
      const now = performance.now();
      if (immediateScroll || now - lastScrollCheckTimeRef.current > SCROLL_THROTTLE_MS) {
        lastScrollCheckTimeRef.current = now;
        onScrollRequest(targetRange.getBoundingClientRect());
      }
    }
  }, [ensureHighlights, onScrollRequest]);

  const highlightToken = useCallback((token) => {
    const nodes = textNodesRef.current;
    if (!token || token.index === undefined || !textRootRef.current || !nodes.length) return;

    // 三级寻址：当前节点 -> 下一节点 -> 二分查找
    const lastIdx = lastNodeIdxRef.current;
    let targetNodeIdx = -1;
    if (lastIdx >= 0 && lastIdx < nodes.length && token.index >= nodes[lastIdx].start && token.index < nodes[lastIdx].end) {
      targetNodeIdx = lastIdx;
    } else if (lastIdx + 1 < nodes.length && token.index >= nodes[lastIdx + 1].start && token.index < nodes[lastIdx + 1].end) {
      targetNodeIdx = lastIdx + 1;
    } else {
      targetNodeIdx = findNodeIndexByCharOffset(nodes, token.index);
    }
    if (targetNodeIdx === -1) return;

    const targetNodeInfo = nodes[targetNodeIdx];
    const targetOffset = token.index - targetNodeInfo.start;
    lastNodeIdxRef.current = targetNodeIdx;

    if (lastProcessedNodeIdxRef.current === -1) {
      startNodeIdxRef.current = targetNodeIdx;
      startOffsetRef.current = targetOffset;
      lastProcessedNodeIdxRef.current = targetNodeIdx;
    }

    const highlights = ensureHighlights();

    if (targetNodeIdx < lastProcessedNodeIdxRef.current) {
      // 倒退或重新 Seek：裁剪或清空已完成节点范围
      if (targetNodeIdx <= startNodeIdxRef.current) {
        startNodeIdxRef.current = targetNodeIdx;
        startOffsetRef.current = targetOffset;
        completedRangesRef.current = [];
        highlights?.playedHighlight.clear();
      } else {
        const keepLen = Math.max(0, targetNodeIdx - startNodeIdxRef.current);
        const removed = completedRangesRef.current.splice(keepLen);
        if (highlights) {
          for (const range of removed) {
            highlights.playedHighlight.delete(range);
          }
        }
      }
      lastProcessedNodeIdxRef.current = targetNodeIdx;
    } else if (targetNodeIdx > lastProcessedNodeIdxRef.current) {
      // 向前跨节点：增量封存中间节点为已播范围
      for (let pIdx = lastProcessedNodeIdxRef.current; pIdx < targetNodeIdx; pIdx++) {
        const prevN = nodes[pIdx];
        const sOffset = pIdx === startNodeIdxRef.current ? startOffsetRef.current : 0;
        if (prevN.length > sOffset) {
          const completedRange = document.createRange();
          completedRange.setStart(prevN.node, sOffset);
          completedRange.setEnd(prevN.node, prevN.length);
          completedRangesRef.current.push(completedRange);
          highlights?.playedHighlight.add(completedRange);
        }
      }
      lastProcessedNodeIdxRef.current = targetNodeIdx;
    }

    const curStartOffset = targetNodeIdx === startNodeIdxRef.current ? startOffsetRef.current : 0;
    applyHighlightAtRange(targetNodeInfo.node, targetOffset, curStartOffset, targetOffset);
  }, [ensureHighlights, applyHighlightAtRange]);

  /**
   * 排版切换后在新 DOM 树上复原已播范围与当前活动字符
   */
  const restoreHighlight = useCallback((token, playbackStartIndex = 0) => {
    const nodes = textNodesRef.current;
    if (!token || token.index === undefined || !textRootRef.current || !nodes.length) return;

    resetHighlightState();

    const segments = resolveHighlightSegments(nodes, token.index, playbackStartIndex);
    if (!segments) return;

    const completedRanges = [];
    for (const slice of segments.completedNodeSlices) {
      const nodeInfo = nodes[slice.nodeIdx];
      const range = document.createRange();
      range.setStart(nodeInfo.node, slice.startOffset);
      range.setEnd(nodeInfo.node, slice.endOffset);
      completedRanges.push(range);
    }

    // 对齐状态游标，确保后续增量 highlightToken 无缝衔接
    lastNodeIdxRef.current = segments.targetNodeIdx;
    startNodeIdxRef.current = segments.startNodeIdx;
    startOffsetRef.current = segments.startOffset;
    completedRangesRef.current = completedRanges;
    lastProcessedNodeIdxRef.current = segments.targetNodeIdx;

    const curStart = segments.currentSlice ? segments.currentSlice.startOffset : segments.targetOffset;
    const curEnd = segments.currentSlice ? segments.currentSlice.endOffset : segments.targetOffset;
    applyHighlightAtRange(nodes[segments.targetNodeIdx].node, segments.targetOffset, curStart, curEnd, {
      syncPlayed: true,
      immediateScroll: true,
    });
  }, [resetHighlightState, applyHighlightAtRange]);

  return {
    textRootRef,
    textNodesRef,
    clearHighlight,
    resetHighlightState,
    highlightToken,
    restoreHighlight,
  };
}
