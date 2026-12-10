/**
 * 页码 / 章节 / 文件序号范围解析器
 * 支持格式: 留空(全部)、单数字 "5"、区间 "1-10" / "1~10"、多段组合 "1, 3, 5-8" (兼容中文逗号)
 */

/**
 * @param {string} rawInput - 用户输入范围字符串 (1-based)
 * @param {number} maxCount - 最大条目数 (>= 0)
 * @returns {{ isAll: boolean, indices: number[], error: string | null }}
 */
export function parseSelectionRange(rawInput, maxCount) {
  const total = Math.max(0, Math.floor(Number(maxCount) || 0));
  const trimmed = String(rawInput || '').trim();

  if (!trimmed) {
    return {
      isAll: true,
      indices: Array.from({ length: total }, (_, i) => i),
      error: null
    };
  }

  if (total === 0) {
    return { isAll: false, indices: [], error: null };
  }

  const parts = trimmed
    .split(/[,，]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return {
      isAll: false,
      indices: [],
      error: '范围格式无效，示例: 1-10, 15'
    };
  }

  const indexSet = new Set();

  for (const part of parts) {
    const singleMatch = /^(\d+)$/.exec(part);
    if (singleMatch) {
      const n = parseInt(singleMatch[1], 10);
      if (n < 1 || n > total) {
        return {
          isAll: false,
          indices: [],
          error: `编号 ${n} 超出有效范围 (1 ~ ${total})`
        };
      }
      indexSet.add(n - 1);
      continue;
    }

    const rangeMatch = /^(\d+)\s*[-~～]\s*(\d+)$/.exec(part);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (start < 1 || end < 1 || start > total || end > total) {
        return {
          isAll: false,
          indices: [],
          error: `区间 ${start}-${end} 超出有效范围 (1 ~ ${total})`
        };
      }
      if (start > end) {
        return {
          isAll: false,
          indices: [],
          error: `起始编号 ${start} 不能大于结束编号 ${end}`
        };
      }
      for (let i = start; i <= end; i++) {
        indexSet.add(i - 1);
      }
      continue;
    }

    return {
      isAll: false,
      indices: [],
      error: `无法识别的范围片段 "${part}"，示例: 1-10, 15`
    };
  }

  const indices = Array.from(indexSet).sort((a, b) => a - b);
  return {
    isAll: indices.length === total,
    indices,
    error: null
  };
}
