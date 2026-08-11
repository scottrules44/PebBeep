#!/usr/bin/env node
// Stamps a version into the package.json files that ship in a release build.
// Used by .github/workflows/build.yml so electron-builder picks up the
// auto-computed version. Usage: node scripts/set-version.js 1.3.0
const fs = require('fs');
const path = require('path');

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`Usage: node scripts/set-version.js <major.minor.patch> (got: ${version || 'nothing'})`);
  process.exit(1);
}

const targets = ['package.json', path.join('desktop', 'package.json')];
const root = path.resolve(__dirname, '..');

for (const target of targets) {
  const file = path.join(root, target);
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  pkg.version = version;
  fs.writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  console.log(`${target} -> ${version}`);
}
