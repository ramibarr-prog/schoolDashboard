#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'project_bundle.txt');

const EXCLUDED_DIRS = new Set(['tests', 'css', 'dist', 'node_modules', '.git', 'vendor', 'assets', 'icons', 'installer', 'scripts', 'sql', '.vscode']);
const EXCLUDED_EXTS = new Set(['.zip', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico', '.xlsx', '.xls', '.csv', '.pdf', '.url']);

// Chrome extension scripts and legacy/unconnected SQLite/bookmarklet helpers excluded to keep the bundle focused on dashboard core
const EXCLUDED_FILES = new Set([
  'project_bundle.txt',
  'js/db.js',
  'js/dbSchema.js',
  'js/etl.js',
  'js/mashovBookmarklet.js',
  'js/mashovConnector.js',
  'js/mashovExtensionBridge.js',
  'js/mashovExtensionWorker.js',
  'js/mashovPopup.js',
  'js/mashovPromptContent.js',
  'js/views/mashovBookmarkletView.js'
]);

function listDirFiles(relDir, filterFn) {
  const absDir = path.join(ROOT, relDir);
  if (!fs.existsSync(absDir)) return [];
  return fs.readdirSync(absDir, { withFileTypes: true })
    .filter(d => d.isFile())
    .map(d => `${relDir}/${d.name}`)
    .filter(rel => {
      if (EXCLUDED_FILES.has(rel)) return false;
      const ext = path.extname(rel).toLowerCase();
      if (EXCLUDED_EXTS.has(ext)) return false;
      return filterFn ? filterFn(rel) : true;
    })
    .sort((a, b) => a.localeCompare(b, 'en'));
}

function existing(list) {
  return list.filter(rel => !EXCLUDED_FILES.has(rel) && fs.existsSync(path.join(ROOT, rel)));
}

// Ordered layers: most critical architecture/rules/core first, cloud scripts last
const layer1Docs = existing(['AGENTS.md', 'README.txt', 'project_description.txt', 'firestore.rules']);
const layer2Html = existing(['index.html', 'accommodations.html']);
const layer3Core = existing(['js/app.js', 'js/config.js', 'js/storage.js', 'js/syncMerge.js']);
const coreSet = new Set(layer3Core);
const layer4Engines = listDirFiles('js', rel => rel.endsWith('.js') && !coreSet.has(rel));
const layer5Views = listDirFiles('js/views', rel => rel.endsWith('.js'));
const layer6Cloud = listDirFiles('cloud');

const LAYERS = [
  { title: '1. תיעוד וחוקי בית', files: layer1Docs },
  { title: '2. שלד HTML', files: layer2Html },
  { title: '3. ליבת האפליקציה והמצב', files: layer3Core },
  { title: '4. מנועי חישוב ולוגיקה', files: layer4Engines },
  { title: '5. תצוגות', files: layer5Views },
  { title: '6. ענן / Apps Script', files: layer6Cloud }
];

const entries = [];
for (const layer of LAYERS) {
  for (const rel of layer.files) {
    const firstSeg = rel.split('/')[0];
    if (EXCLUDED_DIRS.has(firstSeg)) continue;
    const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
    const lineCount = raw ? raw.split('\n').length : 0;
    const bytes = Buffer.byteLength(raw, 'utf8');
    entries.push({ rel, layer: layer.title, raw, lineCount, bytes });
  }
}

const totalLines = entries.reduce((sum, e) => sum + e.lineCount, 0);
const sep = '='.repeat(80);

const tocLines = ['TABLE OF CONTENTS', '-----------------'];
for (const layer of LAYERS) {
  const layerEntries = entries.filter(e => e.layer === layer.title);
  if (!layerEntries.length) continue;
  tocLines.push(`\n[${layer.title}]`);
  layerEntries.forEach(e => {
    tocLines.push(`  - ${e.rel} (${e.lineCount} lines)`);
  });
}

const header = [
  'PROJECT SOURCE BUNDLE (STREAMLINED)',
  '',
  'Ordered first-party dashboard source, Firestore rules, and documentation for architecture/AI review.',
  'Regenerate with: node scripts/build-bundle.cjs',
  'Excluded: tests/, css/, dist/, vendor/, js/vendor/, Chrome extension & legacy SQLite/bookmarklet scripts, binaries, and Excel data.',
  `Included files: ${entries.length} | Source lines: ${totalLines}`,
  '',
  tocLines.join('\n'),
  ''
].join('\n');

const parts = [header];
for (const e of entries) {
  parts.push(`${sep}\nFILE: ${e.rel} (${e.lineCount} lines)\n${sep}\n${e.raw}${e.raw.endsWith('\n') ? '\n' : '\n\n'}`);
}

const output = parts.join('\n');
fs.writeFileSync(OUT_FILE, output, 'utf8');

const outBytes = Buffer.byteLength(output, 'utf8');
const outLines = output.split('\n').length;
const top5 = [...entries].sort((a, b) => b.bytes - a.bytes).slice(0, 5);

console.log(`Generated project_bundle.txt: ${entries.length} files, ${(outBytes / 1024).toFixed(1)} KB, ${outLines} lines`);
console.log('Top 5 largest files:');
top5.forEach((e, i) => {
  console.log(`  ${i + 1}. ${e.rel} — ${(e.bytes / 1024).toFixed(1)} KB (${e.lineCount} lines)`);
});
