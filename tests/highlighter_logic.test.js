import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNodeOffsets,
  findNodeIndexByCharOffset,
  resolveHighlightSegments,
} from '../src/components/reader/highlighterUtils.js';

export function testHighlighterLogic() {
  console.log('--- Running CW Player Highlighter Pure Logic Tests ---');

  const mockNodes = computeNodeOffsets([
    { node: { nodeValue: '=== continued to ' } },
    { node: { nodeValue: 'strengthen the overall leadership' } },
  ]);

  // 1. 起点 index 0 锚定验证
  const seg0 = resolveHighlightSegments(mockNodes, 0, 0, 3);
  assert.ok(seg0);
  assert.equal(seg0.startNodeIdx, 0);
  assert.equal(seg0.startOffset, 0);
  assert.equal(seg0.targetNodeIdx, 0);
  assert.equal(seg0.targetOffset, 0);
  assert.deepEqual(seg0.completedNodeSlices, []);
  assert.equal(seg0.currentSlice, null);
  assert.deepEqual(seg0.activeRange, { nodeIdx: 0, startOffset: 0, endOffset: 3 });
  console.log('✓ Initial start token range accurately anchored at offset 0.');

  // 2. 同节点内推进验证（0 -> 4）
  const seg1 = resolveHighlightSegments(mockNodes, 4, 0, 9);
  assert.ok(seg1);
  assert.equal(seg1.targetNodeIdx, 0);
  assert.deepEqual(seg1.currentSlice, { nodeIdx: 0, startOffset: 0, endOffset: 4 });
  assert.deepEqual(seg1.activeRange, { nodeIdx: 0, startOffset: 4, endOffset: 13 });
  console.log('✓ Intra-node played slice extends cleanly from 0 to 4.');

  // 3. 跨节点推进验证（index 20 落在第 2 个节点偏移 3 处）
  const seg2 = resolveHighlightSegments(mockNodes, 20, 0, 10);
  assert.ok(seg2);
  assert.equal(seg2.targetNodeIdx, 1);
  assert.equal(seg2.targetOffset, 3);
  assert.deepEqual(seg2.completedNodeSlices, [{ nodeIdx: 0, startOffset: 0, endOffset: 17 }]);
  assert.deepEqual(seg2.currentSlice, { nodeIdx: 1, startOffset: 0, endOffset: 3 });
  assert.deepEqual(seg2.activeRange, { nodeIdx: 1, startOffset: 3, endOffset: 13 });
  console.log('✓ Cross-node completed and current slices resolved accurately.');

  // 4. 非零播放起点（选区起播）与 10 列表格节点对齐验证
  const sampleTokens = ['ydh6i', 'nb0zw', 'tle2u', 'e5yrn', 'xap6t'];
  const cleanText = sampleTokens.join(' ');
  const rawGridNodes = [];
  for (let i = 0; i < sampleTokens.length; i++) {
    rawGridNodes.push({ node: { nodeValue: sampleTokens[i] }, length: sampleTokens[i].length });
    if (i < sampleTokens.length - 1) {
      rawGridNodes.push({ node: { nodeValue: ' ' }, length: 1 });
    }
  }
  const gridNodes = computeNodeOffsets(rawGridNodes);
  assert.equal(gridNodes.map((n) => n.node.nodeValue).join(''), cleanText);

  // 'xap6t' 起点 24，字符 '6' 为索引 27
  const restoreFull = resolveHighlightSegments(gridNodes, 27, 0);
  assert.ok(restoreFull);
  assert.equal(restoreFull.targetNodeIdx, 8);
  assert.equal(restoreFull.targetOffset, 3);
  assert.equal(restoreFull.completedNodeSlices.length, 8);
  assert.deepEqual(restoreFull.currentSlice, { nodeIdx: 8, startOffset: 0, endOffset: 3 });

  // 若从索引 7 ('b' in 'nb0zw', node 2 offset 1) 起播，前两个节点绝不应被误标记为已播
  const restorePartial = resolveHighlightSegments(gridNodes, 27, 7);
  assert.ok(restorePartial);
  assert.equal(restorePartial.startNodeIdx, 2);
  assert.equal(restorePartial.startOffset, 1);
  assert.deepEqual(restorePartial.completedNodeSlices[0], { nodeIdx: 2, startOffset: 1, endOffset: 5 });
  assert.equal(restorePartial.completedNodeSlices.length, 6);
  console.log('✓ Layout toggle restore segments preserve full & partial playback history.');

  // 5. 二分查找边界与大规模节点验证（2,000 个节点）
  const largeRaw = [];
  for (let i = 0; i < 2000; i++) {
    largeRaw.push({ length: (i % 7) + 3 });
  }
  const largeNodes = computeNodeOffsets(largeRaw);
  const totalLen = largeNodes[largeNodes.length - 1].end;

  for (const idx of [0, 1, 4582, totalLen - 1]) {
    const foundIdx = findNodeIndexByCharOffset(largeNodes, idx);
    assert.ok(foundIdx >= 0 && foundIdx < largeNodes.length);
    const n = largeNodes[foundIdx];
    assert.ok(idx >= n.start && idx < n.end, `Expected ${idx} in [${n.start}, ${n.end})`);
  }

  assert.equal(findNodeIndexByCharOffset(largeNodes, -1), -1);
  assert.equal(findNodeIndexByCharOffset(largeNodes, totalLen), -1);
  assert.equal(findNodeIndexByCharOffset([], 0), -1);
  assert.equal(findNodeIndexByCharOffset(largeNodes, Number.NaN), -1);
  assert.equal(resolveHighlightSegments(largeNodes, totalLen, 0), null);
  console.log('✓ Binary search boundaries & out-of-range guards validated across 2,000 nodes.');

  console.log('All Highlighter pure logic tests passed successfully!\n');
}

test('Highlighter pure logic', testHighlighterLogic);
