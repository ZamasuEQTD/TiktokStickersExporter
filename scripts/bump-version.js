#!/usr/bin/env node
/**
 * Synchronizes version across package.json, src/manifest.chrome.json, and src/manifest.firefox.json.
 * Usage: node scripts/bump-version.js <new-version>
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const newVersion = process.argv[2];

if (!newVersion || !/^\d+\.\d+\.\d+$/.test(newVersion)) {
  console.error('Usage: node scripts/bump-version.js <major.minor.patch>');
  process.exit(1);
}

const files = [
  path.join(ROOT, 'package.json'),
  path.join(ROOT, 'src', 'manifest.chrome.json'),
  path.join(ROOT, 'src', 'manifest.firefox.json'),
];

for (const filePath of files) {
  const json = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  json.version = newVersion;
  fs.writeFileSync(filePath, `${JSON.stringify(json, null, 2)}\n`, 'utf8');
  console.log(`[bump-version] Updated ${path.relative(ROOT, filePath)} -> ${newVersion}`);
}
