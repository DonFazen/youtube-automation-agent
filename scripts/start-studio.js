'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    console.error('Studio startup stopped. Check the output above and see docs/troubleshooting.md.');
    process.exit(result.status || 1);
  }
}

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 9) || !process.env.npm_execpath) {
  console.error('Install Node.js 24 with npm, then use npm run studio.');
  process.exit(1);
}
console.log('YouTube Automation Agent · Local studio');
console.log('Bilal Khurshid · Project Lead & Lead Developer');
process.env.STUDIO_SETUP_MODE = 'true';
process.env.HOST = '127.0.0.1';
if (!fs.existsSync(path.join(root, 'node_modules'))) {
  console.log('First run. Installing locked dependencies and the Chromium headless shell.');
  run([process.env.npm_execpath, 'ci', '--no-fund', '--no-audit']);
  run(['node_modules/playwright/cli.js', 'install', 'chromium', '--only-shell']);
}
run(['scripts/doctor.js']);
if (!process.argv.includes('--check')) run(['index.js']);
