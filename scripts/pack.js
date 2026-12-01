#!/usr/bin/env node
/**
 * Packages dist/chrome and dist/firefox into versioned ZIP artifacts using web-ext,
 * reading the current version dynamically from package.json.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;
const artifactsDir = path.join(ROOT, 'dist', 'artifacts');

const webExtBin = path.join(
  ROOT,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'web-ext.cmd' : 'web-ext'
);

for (const target of ['firefox', 'chrome']) {
  const sourceDir = path.join(ROOT, 'dist', target);
  if (!fs.existsSync(sourceDir)) {
    console.error(`Missing build output: ${sourceDir}. Run "npm run build" first.`);
    process.exit(1);
  }

  const filename = `sticky_tiktok_stickers_exporter-${target}-${version}.zip`;
  execFileSync(
    webExtBin,
    [
      'build',
      '--source-dir',
      sourceDir,
      '--artifacts-dir',
      artifactsDir,
      '--filename',
      filename,
      '--overwrite-dest',
    ],
    { stdio: 'inherit', cwd: ROOT }
  );
}
