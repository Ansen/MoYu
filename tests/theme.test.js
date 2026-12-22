import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  THEME_STORAGE_KEY,
  THEME_MODES,
  THEME_WINDOW_BG,
  THEME_META_COLOR,
  THEME_CANVAS_PALETTE,
  normalizeThemeMode,
  resolveIsDark,
  getWindowBackgroundColor,
  getCanvasPalette,
} from '../src/config/theme.js';

function walkFiles(dirPath, exts) {
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

export function testThemeConfig() {
  console.log('--- Running Unified Theme Configuration & Token Parity Unit Tests ---');

  assert.equal(THEME_STORAGE_KEY, 'theme');
  assert.deepEqual(THEME_MODES, ['system', 'light', 'dark']);
  assert.equal(normalizeThemeMode('dark'), 'dark');
  assert.equal(normalizeThemeMode('light'), 'light');
  assert.equal(normalizeThemeMode('system'), 'system');
  assert.equal(normalizeThemeMode('invalid'), 'system');
  assert.equal(normalizeThemeMode(null), 'system');

  assert.equal(resolveIsDark('dark', false), true);
  assert.equal(resolveIsDark('light', true), false);
  assert.equal(resolveIsDark('system', true), true);
  assert.equal(resolveIsDark('system', false), false);
  console.log('✓ Theme mode normalization and dark-mode resolution validated.');

  assert.equal(getWindowBackgroundColor(false), THEME_WINDOW_BG.light);
  assert.equal(getWindowBackgroundColor(true), THEME_WINDOW_BG.dark);
  assert.equal(THEME_WINDOW_BG.light, '#ffffff');
  assert.equal(THEME_WINDOW_BG.dark, '#1e1e1e');

  // Verify light and dark canvas palettes have identical keys and valid values
  const lightKeys = Object.keys(THEME_CANVAS_PALETTE.light).sort();
  const darkKeys = Object.keys(THEME_CANVAS_PALETTE.dark).sort();
  assert.deepEqual(lightKeys, darkKeys);
  assert.deepEqual(getCanvasPalette(true), THEME_CANVAS_PALETTE.dark);
  assert.deepEqual(getCanvasPalette(false), THEME_CANVAS_PALETTE.light);
  console.log('✓ Canvas palette light/dark key parity validated.');

  // Verify semantic CSS tokens exist in both :root and .dark in src/index.css
  const indexCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  const requiredTokens = [
    '--surface-app',
    '--surface-chrome',
    '--surface-subtle',
    '--surface-card',
    '--surface-elevated',
    '--surface-muted',
    '--surface-hover',
    '--surface-active',
    '--surface-input',
    '--surface-stripe',
    '--surface-popover',
    '--line-subtle',
    '--line-default',
    '--line-strong',
    '--ink-primary',
    '--ink-base',
    '--ink-secondary',
    '--ink-muted',
    '--morse-played-bg',
    '--morse-active-bg',
  ];
  for (const token of requiredTokens) {
    const matches = indexCss.match(new RegExp(`${token}\\s*:`, 'g')) || [];
    assert.ok(matches.length >= 2, `Expected CSS token ${token} in both :root and .dark`);
  }
  console.log(`✓ All ${requiredTokens.length} semantic CSS tokens defined in both :root and .dark.`);

  // Verify index.html, public/theme-init.js & Rust window_state.rs stay aligned with THEME_WINDOW_BG / THEME_META_COLOR
  const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const themeInitJs = fs.readFileSync(path.resolve('public/theme-init.js'), 'utf8');
  assert.ok(indexHtml.includes('/theme-init.js'), 'index.html missing external theme-init.js script');
  assert.ok(themeInitJs.includes(THEME_WINDOW_BG.dark), 'theme-init.js missing dark window bg');
  assert.ok(themeInitJs.includes(THEME_WINDOW_BG.light), 'theme-init.js missing light window bg');
  assert.ok(themeInitJs.includes(THEME_META_COLOR.dark), 'theme-init.js missing dark meta theme color');

  const windowStateRs = fs.readFileSync(path.resolve('src-tauri/src/window_state.rs'), 'utf8');
  assert.ok(windowStateRs.includes('(0x1e, 0x1e, 0x1e, 255)'), 'window_state.rs dark rgba out of sync');
  assert.ok(windowStateRs.includes('(0xff, 0xff, 0xff, 255)'), 'window_state.rs light rgba out of sync');
  console.log('✓ index.html & src-tauri/src/window_state.rs aligned with centralized THEME_WINDOW_BG.');

  // Guardrail: prevent regression to scattered dark:bg-[#...] / dark:border-[#...] / dark:text-[#...] in JSX
  const jsxFiles = walkFiles(path.resolve('src'), ['.jsx']);
  const scatteredPattern = /dark:(?:bg|border|text|from|via|to|ring|placeholder|divide)-\[#[0-9a-fA-F]{3,8}\]/g;
  const offenders = [];
  for (const file of jsxFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const hits = content.match(scatteredPattern);
    if (hits && hits.length > 0) {
      offenders.push(`${path.relative(process.cwd(), file)}: ${hits.join(', ')}`);
    }
  }
  assert.equal(
    offenders.length,
    0,
    `Found scattered arbitrary dark hex classes in JSX:\n${offenders.join('\n')}`
  );
  console.log(`✓ Zero scattered arbitrary dark hex classes across ${jsxFiles.length} JSX files.`);

  console.log('All Unified Theme Configuration tests passed successfully!\n');
}

test('Unified theme configuration and token parity', testThemeConfig);
