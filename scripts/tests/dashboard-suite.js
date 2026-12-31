'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { fork, execFile } = require('node:child_process');
const { once } = require('node:events');
const { promisify } = require('node:util');
const root = path.resolve(__dirname, '../..');

async function serve() {
  const { YouTubeAutomationAgent } = require(path.join(process.cwd(), 'index.js'));
  const agent = new YouTubeAutomationAgent();
  if (!await agent.initialize() || !agent.setupRequired) throw Error('Expected Setup Mode');
  const server = agent.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.send(server.address().port);
  process.once('disconnect', () => process.exit(0));
}

async function verify() {
  if (process.argv.includes('--layout')) return verifyWorkspace(['dashboard-layout.js']);
  // Each studio suite saves designs and needs its own initially empty workspace.
  await verifyWorkspace(['creator-studio-regressions-browser.js']);
  await verifyWorkspace(['creator-studio-browser.js', 'dashboard-navigation.js', 'storyboard-browser.js']);
}

async function verifyWorkspace(scripts) {
  const temp = path.join(root, 'temp');
  await fs.mkdir(temp, { recursive: true });
  const cwd = await fs.mkdtemp(path.join(temp, 'dashboard-test-'));
  let child;
  try {
    // Only copy application code. Do not load the operator's .env, database or credentials.
    for (const name of ['index.js', 'package.json', 'dashboard', 'agents', 'utils', 'schedules', 'database', 'integrations/flowpilot-local/extension/lib']) {
      await fs.cp(path.join(root, name), path.join(cwd, name), {
        recursive: true,
        filter: async file => {
          const entry = await fs.lstat(file);
          return entry.isDirectory() || (entry.isFile() && /\.(js|html|css|sql|svg)$|[/\\]package\.json$/.test(file));
        }
      });
    }
    const env = { STUDIO_SETUP_MODE: 'true', LOG_LEVEL: 'error' };
    for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    child = fork(path.join(__dirname, "dashboard-suite.js"), ['--serve'], { cwd, env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Setup Mode startup timed out')), 45000);
      const done = fn => value => { clearTimeout(timer); fn(value); };
      child.once('message', done(resolve));
      child.once('error', done(reject));
      child.once('exit', done(code => reject(Error('Studio exited during startup: ' + code))));
    });
    if (!Number.isInteger(port)) throw Error('Missing local port');
    for (const script of scripts) {
      const result = await promisify(execFile)(process.execPath, [path.join(__dirname, script)], {
        env: { ...process.env, STUDIO_ACCEPTANCE_URL: 'http://127.0.0.1:' + port },
        timeout: script === 'dashboard-layout.js' ? 300000 : 120000
      });
      process.stdout.write(result.stdout);
    }
  } finally {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
    await fs.rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}

(process.send && process.argv[2] === '--serve' ? serve() : verify()).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
