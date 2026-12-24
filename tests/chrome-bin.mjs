#!/usr/bin/env node
// tests/chrome-bin.mjs — one resolver for the two external binaries the test
// lanes shell out to: Chrome/Chromium (CSP + download-cap + print-to-PDF) and
// pdftotext/poppler (printed-PDF text). Before this, each lane guessed
// 'google-chrome' / 'pdftotext' and a missing binary surfaced minutes in as
// an opaque spawn ENOENT (or, on Windows, never resolved at all).
//
// Resolution order, same for both tools:
//   1. explicit argument        (--chrome=… / --pdftotext=… passed by caller)
//   2. CHROME_BIN / PDFTOTEXT_BIN environment variable (CI pins this)
//   3. CHROME / PDFTOTEXT environment variable (legacy name)
//   4. known install paths for the platform
//   5. PATH lookup by the usual binary names
//
// An explicit argument/environment value that does not resolve is a LOUD,
// NAMED failure — it never silently falls through to a different binary,
// because a run that quietly used another Chrome than the one CI pinned is
// evidence about the wrong binary. Nothing found anywhere is likewise a
// named error listing everything that was tried, so CI fails in seconds
// saying exactly what is missing instead of timing out in a case.
//
// CLI (used by the workflows to resolve + pin before any long step):
//   node tests/chrome-bin.mjs chrome     # prints the resolved path
//   node tests/chrome-bin.mjs pdftotext
// Exit 2 with the named error on stderr when the binary is missing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const isWin = process.platform === 'win32';

function isExecutableFile(p) {
  try {
    if (!fs.statSync(p).isFile()) return false;
  } catch { return false; }
  if (isWin) return true;
  try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; }
}

function onPath(name) {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const cand = path.join(dir, name + ext);
      if (isExecutableFile(cand)) return cand;
    }
  }
  return null;
}

function knownChromePaths() {
  if (isWin) {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA || '';
    return [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ...(local ? [path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
      path.join(pf, 'Chromium', 'Application', 'chrome.exe'),
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ];
}

function knownPdftotextPaths() {
  if (isWin) {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    return [
      'C:\\ProgramData\\chocolatey\\bin\\pdftotext.exe',
      path.join(pf, 'poppler', 'Library', 'bin', 'pdftotext.exe'),
      path.join(pf, 'poppler', 'bin', 'pdftotext.exe'),
    ];
  }
  if (process.platform === 'darwin') return ['/opt/homebrew/bin/pdftotext', '/usr/local/bin/pdftotext'];
  return ['/usr/bin/pdftotext', '/usr/local/bin/pdftotext'];
}

const TOOLS = {
  chrome: {
    label: 'Chrome/Chromium',
    argName: '--chrome',
    envVars: ['CHROME_BIN', 'CHROME'],
    knownPaths: knownChromePaths,
    pathNames: isWin ? ['chrome', 'google-chrome', 'chromium'] : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome'],
    installHint: 'Install Google Chrome/Chromium, or set CHROME_BIN to its full path.',
  },
  pdftotext: {
    label: 'pdftotext (poppler)',
    argName: '--pdftotext',
    envVars: ['PDFTOTEXT_BIN', 'PDFTOTEXT'],
    knownPaths: knownPdftotextPaths,
    pathNames: ['pdftotext'],
    installHint: 'Install poppler (Linux: apt-get install poppler-utils; Windows: choco install poppler), or set PDFTOTEXT_BIN to its full path.',
  },
};

export class MissingBinaryError extends Error {
  constructor(tool, tried) {
    const spec = TOOLS[tool];
    super(
      spec.envVars[0] + ' missing: no ' + spec.label + ' binary found. Tried: ' + tried.join('; ') +
      '. ' + spec.installHint
    );
    this.name = 'MissingBinaryError';
    this.tool = tool;
  }
}

// Resolve one explicit value (argument or env var). A value containing a path
// separator must be that exact executable file; a bare name is looked up on
// PATH. Returns the resolved path or null — the caller decides loud vs fallthrough.
function resolveExplicit(value) {
  const v = String(value).trim();
  if (!v) return null;
  if (v.includes('/') || v.includes('\\')) return isExecutableFile(v) ? v : null;
  return onPath(v);
}

export function resolveBinary(tool, argValue) {
  const spec = TOOLS[tool];
  if (!spec) throw new Error('unknown tool for chrome-bin resolver: ' + tool);
  const tried = [];

  // 1–3. Explicit sources: set-but-unresolvable is a named failure, never a
  // silent fallthrough to some other binary.
  const explicit = [[spec.argName, argValue], ...spec.envVars.map((n) => [n, process.env[n]])];
  for (const [source, value] of explicit) {
    if (value === undefined || value === null || String(value).trim() === '') {
      tried.push(source + ' (unset)');
      continue;
    }
    const hit = resolveExplicit(value);
    if (hit) return hit;
    throw new MissingBinaryError(tool, [source + '=' + value + ' (set, but not an executable file / not on PATH)']);
  }

  // 4. Known install paths.
  for (const p of spec.knownPaths()) {
    if (isExecutableFile(p)) return p;
  }
  tried.push('known paths [' + spec.knownPaths().join(', ') + ']');

  // 5. PATH by usual names.
  for (const name of spec.pathNames) {
    const hit = onPath(name);
    if (!hit) continue;
    // 1.2.7: Git for Windows ships an xpdf pdftotext (C:\\Program Files\\Git\\
    // ucrt64\\bin) that lacks poppler's -bbox-layout and exits 99 on -v.
    // Accepting it killed the Windows lane in seconds; skip it so the
    // workflow installs real poppler via Chocolatey instead.
    if (tool === 'pdftotext' && /[\\/]Git[\\/]/i.test(hit)) {
      tried.push('PATH hit ' + hit + ' (Git xpdf pdftotext, not poppler - skipped)');
      continue;
    }
    return hit;
  }
  tried.push('PATH names [' + spec.pathNames.join(', ') + ']');

  throw new MissingBinaryError(tool, tried);
}

export function resolveChrome(argValue) { return resolveBinary('chrome', argValue); }
export function resolvePdftotext(argValue) { return resolveBinary('pdftotext', argValue); }

// CLI: print the resolved path so a workflow step can pin CHROME_BIN /
// PDFTOTEXT_BIN into GITHUB_ENV in seconds, before any long step runs.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tool = String(process.argv[2] || '');
  const flag = process.argv.slice(3).find((a) => a.startsWith('--' + tool + '='));
  if (!TOOLS[tool]) {
    console.error('usage: node tests/chrome-bin.mjs <chrome|pdftotext> [--' + (tool || 'chrome') + '=<path>]');
    process.exit(2);
  }
  try {
    console.log(resolveBinary(tool, flag ? flag.slice(tool.length + 3) : undefined));
  } catch (e) {
    console.error('FAIL ' + e.message);
    process.exit(2);
  }
}
