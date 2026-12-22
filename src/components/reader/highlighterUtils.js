/**
 * 高亮器纯计算工具（无 DOM / React 依赖，可直接用于单元测试）
 */

/**
 * 为仅含 length / node.nodeValue 的节点数组补充前缀偏移 start / end
 */
export function computeNodeOffsets(nodes) {
  let offset = 0;
  return nodes.map((item) => {
    const length = item.length ?? item.node?.nodeValue?.length ?? 0;
    const start = offset;
    const end = offset + length;
    offset = end;
    return { ...item, length, start, end };
  });
}

/**
 * 二分查找：根据全局字符索引定位包含该索引的文本节点下标（O(log N)）
 */
export function findNodeIndexByCharOffset(nodes, charIndex) {
  if (!Array.isArray(nodes) || nodes.length === 0 || !Number.isFinite(charIndex)) {
    return -1;
  }

  let low = 0;
  let high = nodes.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const n = nodes[mid];
    if (charIndex < n.start) {
      high = mid - 1;
    } else if (charIndex >= n.end) {
      low = mid + 1;
    } else {
      return mid;
    }
  }
  return -1;
}

/**
 * 解析指定字符索引及播放起点对应的已播节点切片、当前节点切片与活动字符范围
 */
export function resolveHighlightSegments(nodes, tokenIndex, playbackStartIndex = 0, tokenLength = 1) {
  const targetNodeIdx = findNodeIndexByCharOffset(nodes, tokenIndex);
  if (targetNodeIdx === -1) return null;

  const clampedStart = Math.min(Math.max(0, playbackStartIndex), tokenIndex);
  let startNodeIdx = findNodeIndexByCharOffset(nodes, clampedStart);
  if (startNodeIdx === -1) startNodeIdx = 0;

  const startNode = nodes[startNodeIdx];
  const targetNode = nodes[targetNodeIdx];
  const startOffset = Math.max(0, Math.min(startNode.length, clampedStart - startNode.start));
  const targetOffset = Math.max(0, Math.min(targetNode.length, tokenIndex - targetNode.start));

  const completedNodeSlices = [];
  for (let idx = startNodeIdx; idx < targetNodeIdx; idx++) {
    const nodeInfo = nodes[idx];
    const sliceStart = idx === startNodeIdx ? startOffset : 0;
    const sliceEnd = nodeInfo.length;
    if (sliceEnd > sliceStart) {
      completedNodeSlices.push({ nodeIdx: idx, startOffset: sliceStart, endOffset: sliceEnd });
    }
  }

  const curSliceStart = targetNodeIdx === startNodeIdx ? startOffset : 0;
  const currentSlice = targetOffset > curSliceStart
    ? { nodeIdx: targetNodeIdx, startOffset: curSliceStart, endOffset: targetOffset }
    : null;

  const activeEndOffset = Math.min(targetNode.length, targetOffset + Math.max(1, tokenLength));

  return {
    startNodeIdx,
    startOffset,
    targetNodeIdx,
    targetOffset,
    completedNodeSlices,
    currentSlice,
    activeRange: {
      nodeIdx: targetNodeIdx,
      startOffset: targetOffset,
      endOffset: activeEndOffset,
    },
  };
}
