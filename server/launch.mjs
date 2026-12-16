import { installLocalSockets } from './local-sockets.mjs';
installLocalSockets();
import { spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const envPort = Number(process.env.CADLINK_PORT || process.env.PORT || 8775);
const port = Number.isInteger(envPort) && envPort > 0 && envPort <= 65535 ? envPort : 8775;
const workspace = `http://127.0.0.1:${port}/`;
const project = fileURLToPath(new URL('..', import.meta.url));
const noBrowser = process.argv.includes('--no-browser');

function openBrowser(url) {
  const cmd = process.platform === 'win32'
    ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]];
  const browser = spawn(cmd[0], cmd[1], {
    windowsHide: true, detached: true, stdio: 'ignore'
  });
  browser.unref();
}

async function isReady() {
  try {
    const response = await fetch(new URL('/api/health', workspace), { redirect: 'error', signal: AbortSignal.timeout(500) });
    const payload = await response.json();
    return response.ok && (payload.app === 'cadlink' || payload.app === 'synapse' || payload.app === 'ifc-tag-portal');
  } catch {
    return false;
  }
}

async function launch() {
  if (!await isReady()) {
    const log = openSync(new URL('../cadlink.log', import.meta.url), 'a');
    try {
      const child = spawn(process.execPath, ['server/server.mjs'], {
        cwd: project, windowsHide: true, detached: true, stdio: ['ignore', log, log]
      });
      child.unref();
    } finally {
      closeSync(log);
    }
    const deadline = Date.now() + 12000;
    while (!await isReady()) {
      if (Date.now() > deadline) throw new Error('CadLink did not start in time. See cadlink.log for details.');
      await wait(250);
    }
  }
  if (!noBrowser) {
    openBrowser(workspace);
  }
  console.log(workspace);
}

launch().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
