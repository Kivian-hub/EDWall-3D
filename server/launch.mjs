import './env-compat.mjs';
import { installLocalSockets } from './local-sockets.mjs';
installLocalSockets();
import { spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const envPort = Number(process.env.TECTUM_PORT || process.env.PORT || 8775);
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

// This is an own-process loopback health probe, not user/connector egress. It
// uses node:http because the server has not accepted a browser policy yet.
function isReady() {
  return new Promise((resolve) => {
    const request = httpGet(new URL('/api/health', workspace), { timeout: 500 }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; if (body.length > 16384) request.destroy(); });
      response.on('end', () => {
        try {
          const payload = JSON.parse(body);
          resolve(response.statusCode >= 200 && response.statusCode < 300
            && (payload.app === 'tectum' || payload.app === 'synapse' || payload.app === 'ifc-tag-portal'));
        } catch { resolve(false); }
      });
    });
    request.on('timeout', () => { request.destroy(); resolve(false); });
    request.on('error', () => resolve(false));
  });
}

async function launch() {
  if (!await isReady()) {
    const log = openSync(new URL('../tectum.log', import.meta.url), 'a');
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
      if (Date.now() > deadline) throw new Error('EDWall-3D did not start in time. See tectum.log for details.');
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
