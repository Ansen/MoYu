/**
 * 计算目录列表的目标 scrollTop，使当前激活项位于可视区偏上指定比例处（默认 35%）。
 * 接近首部时自然贴顶，接近末尾（无更多后续章节/文件）时自然贴底。
 */
export function computeTocScrollTop({
  itemOffsetTop,
  itemHeight,
  containerHeight,
  scrollHeight,
  anchorRatio = 0.35,
}) {
  const maxScrollTop = Math.max(0, scrollHeight - containerHeight);
  if (maxScrollTop <= 0) return 0;
  const clampedRatio = Math.min(1, Math.max(0, anchorRatio));
  const target = itemOffsetTop - (containerHeight - itemHeight) * clampedRatio;
  return Math.min(maxScrollTop, Math.max(0, Math.round(target)));
}
