/**
 * 批量导出命名与路径工具函数（纯函数，无运行环境依赖）
 */

const INVALID_FILENAME_CHARS_RE = /[/\\:*?"<>|]/g;

/**
 * 清洗单个文件名片段，防止跨平台非法字符与尾部点号问题
 * @param {string} segment
 * @param {number} maxLen
 * @returns {string}
 */
export function sanitizeFilenameSegment(segment, maxLen = 80) {
  let normalized = '';
  for (const ch of String(segment || '')) {
    normalized += ch.charCodeAt(0) < 32 ? '_' : ch;
  }

  const cleaned = normalized
    .replace(INVALID_FILENAME_CHARS_RE, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/g, '')
    .trim();

  if (!cleaned) return 'untitled';
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trim().replace(/\.+$/g, '') || 'untitled';
}

/**
 * 去除文件扩展名 (.txt / .epub 等)
 * @param {string} fileName
 * @returns {string}
 */
export function stripExtension(fileName) {
  return String(fileName || '').replace(/\.(txt|epub)$/i, '');
}

/**
 * 获取路径的末尾文件/目录名
 * @param {string} targetPath
 * @returns {string}
 */
export function getPathBasename(targetPath) {
  const normalized = String(targetPath || '').replace(/[/\\]+$/g, '');
  if (!normalized) return '';
  const parts = normalized.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

/**
 * 获取路径的父目录
 * @param {string} targetPath
 * @returns {string}
 */
export function getParentDir(targetPath) {
  const raw = String(targetPath || '').replace(/[/\\]+$/g, '');
  if (!raw) return '';
  const lastSlash = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
  if (lastSlash < 0) return '';
  if (lastSlash === 2 && /^[a-zA-Z]:/.test(raw)) {
    return raw.slice(0, 3);
  }
  if (lastSlash === 0) {
    return raw.slice(0, 1);
  }
  return raw.slice(0, lastSlash);
}

/**
 * 拼接目录路径与子路径/文件名
 * @param {string} dirPath
 * @param {string} childName
 * @returns {string}
 */
export function joinPath(dirPath, childName) {
  const base = String(dirPath || '');
  const sep = base.includes('\\') ? '\\' : '/';
  const cleanBase = base.replace(/[/\\]+$/g, '');
  const cleanChild = String(childName || '').replace(/^[/\\]+/g, '');
  if (!cleanBase) return cleanChild;
  if (!cleanChild) return cleanBase;
  return `${cleanBase}${sep}${cleanChild}`;
}

/**
 * 按规则生成不含扩展名的输出音频文件名：
 * - 单 .txt 文件: 文件名
 * - 单 .epub 文件: 文件名-章节名
 * - 目录内 .txt: 目录名-(子目录...-)文件名
 * - 目录内 .epub: 目录名-(子目录...-)文件名-章节名
 * @param {object} params
 * @returns {string}
 */
export function buildBatchMp3Stem({
  inputType = 'file',
  rootDirName = '',
  relativeDirs = [],
  fileName = '',
  chapterName = ''
}) {
  const cleanFile = sanitizeFilenameSegment(stripExtension(fileName));
  const cleanChapter = chapterName ? sanitizeFilenameSegment(chapterName) : '';

  if (inputType === 'folder') {
    const parts = [sanitizeFilenameSegment(rootDirName || 'folder')];
    if (Array.isArray(relativeDirs)) {
      for (const sub of relativeDirs) {
        if (sub && String(sub).trim()) {
          parts.push(sanitizeFilenameSegment(sub));
        }
      }
    }
    parts.push(cleanFile);
    if (cleanChapter) {
      parts.push(cleanChapter);
    }
    return parts.join('-');
  }

  return cleanChapter ? `${cleanFile}-${cleanChapter}` : cleanFile;
}

/**
 * 在当前批次内分配不冲突的唯一文件名 (Windows 大小写不敏感查重)
 * @param {string} stem
 * @param {string} ext
 * @param {Set<string>} usedNames
 * @returns {string}
 */
export function allocateUniqueFilename(stem, ext = 'mp3', usedNames = new Set()) {
  const safeExt = String(ext || 'mp3').replace(/^\.+/, '');
  let candidate = `${stem}.${safeExt}`;
  let counter = 2;

  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${stem} (${counter}).${safeExt}`;
    counter += 1;
  }

  usedNames.add(candidate.toLowerCase());
  return candidate;
}
