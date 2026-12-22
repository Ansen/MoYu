import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeTocScrollTop } from '../src/utils/tocScroll.js';

export function testTocScrollPositioning() {
  console.log('--- Running TOC Sidebar Smart Scroll Tests ---');

  // 41 个章节，每项约 34px，可视容器高 440px，总高度约 1406px
  const containerHeight = 440;
  const itemHeight = 34;
  const scrollHeight = 41 * itemHeight + 12; // 1406
  const maxScrollTop = scrollHeight - containerHeight; // 966

  // 1. 靠前章节应自然贴顶
  assert.equal(computeTocScrollTop({ itemOffsetTop: 6, itemHeight, containerHeight, scrollHeight }), 0);
  assert.equal(computeTocScrollTop({ itemOffsetTop: 40, itemHeight, containerHeight, scrollHeight }), 0);

  // 2. 中段章节（P13 / 41）应位于偏上 35% 处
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
    `Expected P13 around upper 35%, got ${p13ViewportY}px / ${containerHeight}px`
  );

  // 3. 末尾章节应钳位到最底部
  assert.equal(computeTocScrollTop({ itemOffsetTop: 6 + 40 * itemHeight, itemHeight, containerHeight, scrollHeight }), maxScrollTop);

  // 4. 内容不足一屏时返回 0
  assert.equal(computeTocScrollTop({ itemOffsetTop: 120, itemHeight, containerHeight: 440, scrollHeight: 300 }), 0);

  // 5. anchorRatio 越界钳位到 [0, 1]
  assert.equal(
    computeTocScrollTop({ itemOffsetTop: p13Top, itemHeight, containerHeight, scrollHeight, anchorRatio: -0.5 }),
    p13Top
  );
  assert.equal(
    computeTocScrollTop({ itemOffsetTop: p13Top, itemHeight, containerHeight, scrollHeight, anchorRatio: 1.5 }),
    Math.max(0, p13Top - (containerHeight - itemHeight))
  );

  console.log('✅ TOC sidebar smart scroll tests passed!\n');
}

test('TOC sidebar smart scroll', testTocScrollPositioning);
