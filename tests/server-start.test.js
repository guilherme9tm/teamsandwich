const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

test('production start runs without .env and binds the Render port on all interfaces', async () => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'sandwich-start-'));
  const probe = net.createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const command = require('../package.json').scripts.start.split(' ');
  assert.equal(command.shift(), 'node');
  command[command.length - 1] = path.resolve(__dirname, '../server.js');
  const child = spawn(process.execPath, command, { cwd, windowsHide: true,
    env: { ...process.env, PORT: String(port), HOST: '', RENDER: 'true', NODE_ENV: 'production' } });
  const closed = once(child, 'close');
  let output = '', errors = '';
  child.stderr.on('data', data => { errors += data; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server startup timed out')), 10000);
      child.stdout.on('data', data => {
        output += data;
        if (output.includes(`http://0.0.0.0:${port}`)) { clearTimeout(timer); resolve(); }
      });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited early (${code}): ${errors}`)); });
    });
    assert.equal((await fetch(`http://127.0.0.1:${port}/index.html`)).status, 200);
    assert.equal(child.exitCode, null);
    assert.ok(!errors.includes('ENOENT'));
  } finally {
    if (child.exitCode === null) child.kill();
    await closed;
    assert.equal(path.dirname(path.resolve(cwd)), path.resolve(os.tmpdir()));
    await fs.rm(cwd, { recursive: true, force: true });
  }
});
