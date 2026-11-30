import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeTocScrollTop } from '../src/utils/tocScroll.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOC_SIDEBAR_PATH = path.resolve(__dirname, '../src/components/reader/TocSidebar.jsx');

export function testTocScrollPositioning() {
  console.log('--- Running TOC Sidebar Smart Scroll Tests ---');

  // 41 个章节，每项约 34px，可视容器高 440px，总高度约 1406px
  const containerHeight = 440;
  const itemHeight = 34;
  const scrollHeight = 41 * itemHeight + 12; // 1406
  const maxScrollTop = scrollHeight - containerHeight; // 966

  // 1. 靠前章节（如 P1、P2）应自然贴顶
  assert.equal(
    computeTocScrollTop({
      itemOffsetTop: 6,
      itemHeight,
      containerHeight,
      scrollHeight,
    }),
    0
  );
  assert.equal(
    computeTocScrollTop({
      itemOffsetTop: 40,
      itemHeight,
      containerHeight,
      scrollHeight,
    }),
    0
  );

  // 2. 中段章节（如 P13 / 41，索引 12）应位于偏上 35% 处，下方保留更多后续章节
  const p13Top = 6 + 12 * itemHeight; // 414
  const scrollTopP13 = computeTocScrollTop({
    itemOffsetTop: p13Top,
    itemHeight,
    containerHeight,
    scrollHeight,
    anchorRatio: 0.35,
  });
  const p13ViewportY = p13Top - scrollTopP13;
  assert.ok(scrollTopP13 > 0 && scrollTopP13 < maxScrollTop);
  assert.ok(
    p13ViewportY >= containerHeight * 0.28 && p13ViewportY <= containerHeight * 0.40,
    `Expected P13 to sit around upper 35% of viewport, got ${p13ViewportY}px / ${containerHeight}px`
  );

  // 3. 末尾章节（无后续章节，如 P40、P41）应钳位到最底部
  assert.equal(
    computeTocScrollTop({
      itemOffsetTop: 6 + 40 * itemHeight,
      itemHeight,
      containerHeight,
      scrollHeight,
    }),
    maxScrollTop
  );

  // 4. 内容不足一屏时无需滚动，返回 0
  assert.equal(
    computeTocScrollTop({
      itemOffsetTop: 120,
      itemHeight,
      containerHeight: 440,
      scrollHeight: 300,
    }),
    0
  );

  // 5. 静态检查 TocSidebar.jsx 已使用 computeTocScrollTop 且移除 block: 'nearest'
  const sidebarSource = fs.readFileSync(TOC_SIDEBAR_PATH, 'utf-8');
  assert.match(sidebarSource, /computeTocScrollTop/);
  assert.match(sidebarSource, /anchorRatio:\s*0\.35/);
  assert.doesNotMatch(sidebarSource, /block:\s*['"]nearest['"]/);

  console.log('✅ TOC sidebar smart scroll tests passed!\n');
}
