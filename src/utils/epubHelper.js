import { runConcurrent } from './runtime.js';

/**
 * EPUB 章节电子书排版与解析助手
 * 专注于轻量流式排版、自适应屏幕阅读、章节提取与摩尔斯报文起止符规范
 */

export function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function formatEpubChapterHtml({ groups = [], startMarker = '', endMarker = '' }) {
  const rawTokens = groups.map(g => (Array.isArray(g) ? g.join('') : String(g))).join(' ');
  let fullPageText = rawTokens;
  if (startMarker && startMarker.trim()) fullPageText = `${startMarker.trim()} ${fullPageText}`;
  if (endMarker && endMarker.trim()) fullPageText = `${fullPageText} ${endMarker.trim()}`;

  return `<p class="telegram-content" style="white-space: pre-wrap; word-break: break-all; line-height: 1.8; font-size: 1.1em; font-family: 'Cascadia Mono', 'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, monospace; margin: 1em 0; color: #111111;">${escapeHtml(fullPageText)}</p>`;
}

/**
 * 从 EPUB 章节 DOM 文档中提取纯净正文文本（剥离标题、样式与首尾重复章节名）
 * @param {Document} doc
 * @param {string} chapterLabel
 * @returns {string}
 */
export function extractTextFromEpubDoc(doc, chapterLabel = '') {
  if (!doc) return '';
  const body = doc.body || (doc.querySelector && doc.querySelector('body')) || doc.documentElement;
  if (!body) return '';

  const clone = body.cloneNode(true);
  const scripts = clone.querySelectorAll('script, style, noscript, svg');
  scripts.forEach(s => s.remove());

  // 移除所有标题与章节名元素
  const titleElements = clone.querySelectorAll('h1, h2, h3, h4, h5, h6, .title, .chapter-title, .chaptertitle, .chapter_title, .chap-title, .heading, [class*="title"], [class*="chapter-name"], [id*="title"]');
  titleElements.forEach(el => el.remove());

  const blockTags = clone.querySelectorAll('p, div, li, tr, blockquote, dt, dd, section, article, header, footer');
  blockTags.forEach(el => {
    el.insertAdjacentText('afterend', '\n');
  });

  const brs = clone.querySelectorAll('br');
  brs.forEach(br => br.replaceWith('\n'));

  let text = clone.textContent || clone.innerText || '';
  // 清理可能残留在正文中的 CSS 样式代码（兼容部分非标准或旧版 EPUB）
  text = text.replace(/body\s*\{[^}]*\}/gi, '');

  const lines = text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0);

  // 如果首行依然带有章节名或与 chapterLabel 一致，则剔除首行
  if (lines.length > 0) {
    const firstLine = lines[0].toLowerCase();
    const cleanLabel = chapterLabel.trim().toLowerCase();
    if (
      (cleanLabel && (firstLine === cleanLabel || firstLine.includes(cleanLabel) || cleanLabel.includes(firstLine))) ||
      /^第\s*[\d一二三四五六七八九十百千万]+\s*[章节回卷集篇部]/.test(lines[0]) ||
      /^chapter\s*\d+/i.test(lines[0]) ||
      /^page\s*\d+/i.test(lines[0]) ||
      /^p\d+$/i.test(lines[0])
    ) {
      lines.shift();
    }
  }

  // 若首行只有等待符号（如 ===, = = = 等），与下一行合并，不单独成行
  if (lines.length > 1 && /^(=+\s*)+$/i.test(lines[0])) {
    lines[1] = `${lines[0]} ${lines[1]}`;
    lines.shift();
  }

  // 若尾行只有结束等待/通联符号（如 iii, ===, ar, sk, k 等），与上一行合并，不单独成行
  if (lines.length > 1 && (/^(=+\s*)+$/i.test(lines[lines.length - 1]) || /^[iI]{1,5}$/.test(lines[lines.length - 1]) || /^(ar|sk|ka|hh|k)$/i.test(lines[lines.length - 1]))) {
    const last = lines.pop();
    lines[lines.length - 1] = `${lines[lines.length - 1]} ${last}`;
  }

  return lines.join('\n');
}

function normalizeEpubHref(href) {
  return String(href || '').split('#')[0].replace(/^\.\//, '').toLowerCase();
}

function flattenEpubToc(tocItems = [], out = []) {
  for (const item of tocItems) {
    if (!item) continue;
    out.push({
      id: item.id ?? out.length,
      label: item.label ? item.label.trim() : '',
      href: item.href || ''
    });
    if (Array.isArray(item.subitems) && item.subitems.length > 0) {
      flattenEpubToc(item.subitems, out);
    }
  }
  return out;
}

export function buildTocLookupIndex(flatToc = []) {
  const exactMap = new Map();
  const suffixMap = new Map();
  const baseMap = new Map();

  for (let order = 0; order < flatToc.length; order++) {
    const item = flatToc[order];
    const tocHref = normalizeEpubHref(item?.href);
    if (!tocHref) continue;
    const entry = { label: item.label || '', order };

    if (!exactMap.has(tocHref)) exactMap.set(tocHref, entry);

    // 记录 tocHref 的每一段路径后缀，用于 O(1) 匹配 tocHref.endsWith('/' + secHref)
    let slashIdx = tocHref.indexOf('/');
    while (slashIdx !== -1) {
      const suffix = tocHref.slice(slashIdx + 1);
      if (suffix && !suffixMap.has(suffix)) suffixMap.set(suffix, entry);
      slashIdx = tocHref.indexOf('/', slashIdx + 1);
    }

    const base = tocHref.split('/').pop();
    if (base && !baseMap.has(base)) baseMap.set(base, entry);
  }

  return { exactMap, suffixMap, baseMap };
}

export function resolveChapterLabel(sectionHref, tocIndexOrFlatToc, idx) {
  const index = Array.isArray(tocIndexOrFlatToc)
    ? buildTocLookupIndex(tocIndexOrFlatToc)
    : tocIndexOrFlatToc;
  const secHref = normalizeEpubHref(sectionHref);
  let best = null;
  const consider = (candidate) => {
    if (candidate && (!best || candidate.order < best.order)) {
      best = candidate;
    }
  };

  if (index && secHref) {
    consider(index.exactMap.get(secHref));
    consider(index.suffixMap.get(secHref));

    // 检查 secHref 的路径后缀是否命中 exactMap，等价于 secHref.endsWith('/' + tocHref)
    let slashIdx = secHref.indexOf('/');
    while (slashIdx !== -1) {
      const suffix = secHref.slice(slashIdx + 1);
      if (suffix) consider(index.exactMap.get(suffix));
      slashIdx = secHref.indexOf('/', slashIdx + 1);
    }

    const secBase = secHref.split('/').pop();
    if (secBase) consider(index.baseMap.get(secBase));
  }

  return best && best.label ? best.label : `第 ${idx + 1} 章`;
}

/**
 * 快速读取 EPUB 章节目录元信息（不加载章节 XHTML 正文，用于范围选择与预览）
 * @param {string} filePath
 * @returns {Promise<Array<{ index: number, label: string }>>}
 */
export async function getEpubChapterMeta(filePath) {
  const [{ default: ePub }, { readFile }] = await Promise.all([
    import('epubjs'),
    import('@tauri-apps/plugin-fs')
  ]);

  const fileData = await readFile(filePath);
  const book = ePub(fileData.buffer);

  try {
    await book.ready;
    const nav = await book.loaded.navigation;
    const spine = await book.loaded.spine;
    const spineItems = spine?.items || [];
    const flatToc = flattenEpubToc(nav?.toc || []);
    const tocIndex = buildTocLookupIndex(flatToc);

    const meta = [];
    for (let idx = 0; idx < spineItems.length; idx++) {
      const section = spine.get(idx);
      if (!section) continue;
      meta.push({
        index: idx,
        label: resolveChapterLabel(section.href, tocIndex, idx)
      });
    }
    return meta;
  } finally {
    if (typeof book.destroy === 'function') {
      try { book.destroy(); } catch {}
    }
  }
}

const DEFAULT_EPUB_CONCURRENCY = 4;

function normalizeEpubConcurrency(value, fallback = DEFAULT_EPUB_CONCURRENCY) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.max(1, Math.floor(parsed));
}

/**
 * 离线提取整本 EPUB 的指定（或全部）章节标题与正文，并立即释放 DOM 资源以保持低内存占用
 * @param {string} filePath
 * @param {number[]|null} selectedIndices - 可选 0-based 章节索引数组，传 null 时提取全部章节
 * @param {number|{ concurrency?: number, readFile?: Function, createBook?: Function }} [concurrencyOrOptions=4] - 可选并发上限或配置对象
 * @returns {Promise<Array<{ index: number, label: string, text: string }>>}
 */
export async function extractEpubChapters(
  filePath,
  selectedIndices = null,
  concurrencyOrOptions = DEFAULT_EPUB_CONCURRENCY
) {
  const opts = typeof concurrencyOrOptions === 'object' && concurrencyOrOptions !== null
    ? concurrencyOrOptions
    : { concurrency: concurrencyOrOptions };
  const maxConcurrency = normalizeEpubConcurrency(opts.concurrency, DEFAULT_EPUB_CONCURRENCY);

  let createBookFn = opts.createBook;
  let readFileFn = opts.readFile;

  if (!createBookFn || !readFileFn) {
    const [epubMod, fsMod] = await Promise.all([
      createBookFn ? null : import('epubjs'),
      readFileFn ? null : import('@tauri-apps/plugin-fs')
    ]);
    if (!createBookFn) createBookFn = epubMod.default;
    if (!readFileFn) readFileFn = fsMod.readFile;
  }

  const fileData = await readFileFn(filePath);
  const book = createBookFn(fileData.buffer);

  try {
    await book.ready;
    const nav = await book.loaded.navigation;
    const spine = await book.loaded.spine;
    const spineItems = spine?.items || [];
    const flatToc = flattenEpubToc(nav?.toc || []);
    const tocIndex = buildTocLookupIndex(flatToc);
    const selectedSet = Array.isArray(selectedIndices) ? new Set(selectedIndices) : null;

    const tasks = [];
    for (let idx = 0; idx < spineItems.length; idx++) {
      if (selectedSet && !selectedSet.has(idx)) continue;

      const section = spine.get(idx);
      if (!section) continue;

      tasks.push({
        idx,
        section,
        label: resolveChapterLabel(section.href, tocIndex, idx)
      });
    }

    if (tasks.length === 0) {
      return [];
    }

    const chapters = new Array(tasks.length);
    const boundLoad = book.load.bind(book);

    await runConcurrent(tasks, maxConcurrency, async ({ idx, section, label }, taskIndex) => {
      try {
        const doc = await section.load(boundLoad);
        const text = extractTextFromEpubDoc(doc, label);
        chapters[taskIndex] = { index: idx, label, text };
      } finally {
        if (typeof section.unload === 'function') {
          try { section.unload(); } catch {}
        }
      }
    });

    return chapters;
  } finally {
    if (typeof book.destroy === 'function') {
      try { book.destroy(); } catch {}
    }
  }
}
