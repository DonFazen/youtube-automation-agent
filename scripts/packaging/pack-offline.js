// Package only the offline tools. Never package the working directory or channel data.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const source = require('../../package.json');
const output = path.join(root, 'temp');
fs.mkdirSync(output, { recursive: true });
const stage = fs.mkdtempSync(path.join(output, 'offline-'));
try {
  const commands = { 'storyboard-plan': 'scripts/import-storyboard.js', 'draft-captions': 'scripts/subtitle-drafts.js' };
  const files = ['LICENSE', 'utils/narration-shot-planner.js', 'dashboard/storyboard-import.js',
    'examples/train.txt', 'examples/storyboard.json', ...Object.values(commands)];
  for (const file of files) {
    const dest = path.join(stage, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const data = fs.readFileSync(path.join(root, file), 'utf8');
    if (Object.values(commands).includes(file)) {
      fs.writeFileSync(dest, '#!/usr/bin/env node\n' + data.replace(/\r\n/g, '\n'), { mode: 0o755 });
    } else fs.writeFileSync(dest, data);
  }
  fs.copyFileSync(path.join(root, 'scripts/packaging/index.js'), path.join(stage, 'index.js'));
  fs.copyFileSync(path.join(root, 'scripts/packaging/README.md'), path.join(stage, 'README.md'));
  fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({
    name: 'youtube-automation-offline-tools', version: source.version, private: true, main: 'index.js',
    description: 'Offline SRT, WebVTT and storyboard drafts from local files',
    license: source.license, author: source.author, contributors: source.contributors,
    repository: source.repository, homepage: source.homepage, bugs: source.bugs,
    engines: source.engines, bin: commands
  }, null, 2));
  // Use the npm CLI that launched the script, including on Windows.
  const npm = process.env.npm_execpath;
  if (!npm) throw Error('Run npm run pack:offline from the project root.');
  const packed = JSON.parse(execFileSync(process.execPath, [npm, 'pack', '--offline', '--ignore-scripts', '--json'],
    { cwd: stage, encoding: 'utf8' }));
  const [archive] = Array.isArray(packed) ? packed : Object.values(packed);
  const allowed = new Set([...files, 'index.js', 'README.md', 'package.json']);
  if (archive.files.length !== allowed.size || archive.files.some(entry => !allowed.has(entry.path))) {
    throw Error('Unexpected offline archive contents.');
  }
  // Test the actual tarball as a consumer in a disposable directory.
  const consumer = fs.mkdtempSync(path.join(output, 'consumer-'));
  try {
    const archivePath = path.join(stage, archive.filename);
    execFileSync(process.execPath, [npm, 'install', '--offline', '--ignore-scripts', '--no-audit',
      '--no-fund', '--prefix', consumer, archivePath], { cwd: consumer });
    execFileSync(process.execPath, ['-e', `
      const assert = require('node:assert/strict');
      const { spawnSync } = require('node:child_process');
      const fs = require('node:fs');
      const path = require('node:path');
      const { importPlan, textPlan, draft } = require('youtube-automation-offline-tools');
      const pkgPath = require.resolve('youtube-automation-offline-tools/package.json');
      const pkgDir = path.dirname(pkgPath);
      const pkg = require(pkgPath);
      const storyboardFile = require.resolve('youtube-automation-offline-tools/examples/storyboard.json');
      const trainFile = require.resolve('youtube-automation-offline-tools/examples/train.txt');
      const sample = require(storyboardFile);
      const result = importPlan(sample);
      assert.equal(result.scenes.length, sample.shots.length);
      assert.ok(textPlan(result).includes(sample.shots[0].text));
      assert.ok(draft('Hello.', 120).includes('00:00:00,500'));
      assert.ok(draft('Hello.', 120, true).startsWith('WEBVTT'));
      assert.throws(() => importPlan({}));

      function resolveBin(name) {
        const relTarget = pkg.bin && pkg.bin[name];
        assert.equal(typeof relTarget, 'string', 'Missing bin entry for ' + name);
        const entry = path.resolve(pkgDir, relTarget);
        const rel = path.relative(pkgDir, entry);
        assert.ok(rel && !rel.startsWith('..') && !path.isAbsolute(rel), 'Invalid bin path for ' + name);
        assert.ok(fs.statSync(entry).isFile(), 'Missing installed bin file for ' + name);
        return entry;
      }

      function runBin(entry, args, input) {
        const run = spawnSync(process.execPath, [entry, ...args], {
          encoding: 'utf8',
          input
        });
        assert.equal(run.status, 0, entry + ' failed: ' + run.stderr);
        return run;
      }

      const storyboardBin = resolveBin('storyboard-plan');
      const captionsBin = resolveBin('draft-captions');

      const cliPlanRun = runBin(storyboardBin, [storyboardFile]);
      assert.equal(cliPlanRun.stderr, '');
      const cliPlan = JSON.parse(cliPlanRun.stdout);
      assert.equal(cliPlan.scenes.length, sample.shots.length);
      assert.equal(cliPlan.plan.shots.length, result.plan.shots.length);

      const trainText = fs.readFileSync(trainFile, 'utf8');
      for (const [flags, headerPattern] of [
        [[], /^1\\n00:00:00,000 --> /],
        [['--vtt'], /^WEBVTT\\n\\n1\\n00:00:00\\.000 --> /]
      ]) {
        const fromFile = runBin(captionsBin, [trainFile, ...flags]);
        const fromStdin = runBin(captionsBin, ['-', ...flags], trainText);
        assert.equal(fromStdin.stdout, fromFile.stdout);
        assert.match(fromFile.stdout, headerPattern);
        assert.doesNotMatch(fromFile.stdout, /Draft only/);
        assert.match(fromFile.stderr, /Draft only/);
        assert.match(fromStdin.stderr, /Draft only/);
      }
    `], { cwd: consumer, stdio: 'inherit' });
  } finally {
    fs.rmSync(consumer, { recursive: true, force: true });
  }
  console.log(path.join(stage, archive.filename));
  console.log(archive.integrity);
} catch (error) {
  try {
    fs.rmSync(stage, { recursive: true, force: true });
  } catch {
    // Preserve the packaging error even if the operating system still holds a file.
  }
  throw error;
}
