// Check the inline Markdown links, ATX headings and picture markup used by this project.
// Exact Git names matter even on a case-insensitive Windows checkout.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEMVER } from './release-identity.mjs';

function visibleLines(text) {
  let fence;
  return text.split(/\r?\n/).map(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/i)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = undefined;
      return '';
    }
    if (marker) { fence = marker; return ''; }
    return line;
  });
}

function anchors(lines) {
  const result = new Set();
  for (const line of lines) {
    const heading = line.match(/^ {0,3}#{1,6}\s+(.+)/)?.[1];
    if (!heading) continue;
    const base = heading.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .toLowerCase().trim().replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replaceAll(' ', '-');
    let id = base;
    for (let i = 1; result.has(id); i++) id = base + '-' + i;
    result.add(id);
  }
  return result;
}

export function checkLinks(files, roots) {
  const pages = new Map();
  const directories = new Set(['.']);
  for (const [name, content] of files) {
    for (let dir = posix.dirname(name); dir !== '.'; dir = posix.dirname(dir)) directories.add(dir);
    if (!name.endsWith('.md')) continue;
    const lines = visibleLines(content);
    pages.set(name, { lines, ids: anchors(lines), links: new Set() });
  }
  let count = 0;
  for (const [name, page] of pages) {
    page.lines.forEach((line, i) => {
      const refs = line.matchAll(/\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)|\b(?:src|srcset|href)="([^"]+)"/gi);
      for (const match of refs) {
        const url = match[1] ?? match[2];
        if (/^(?:https?:|mailto:)/i.test(url)) continue;
        const at = name + ':' + (i + 1) + ' → ' + url;
        const [ref, hash] = url.split('#');
        const path = decodeURIComponent(ref.split('?')[0]);
        const target = path ? posix.join(posix.dirname(name), path).replace(/\/$/, '') : name;
        assert.ok(!posix.isAbsolute(path) && (files.has(target) || directories.has(target)), at);
        if (hash && pages.has(target)) assert.ok(pages.get(target).ids.has(decodeURIComponent(hash)), at);
        if (pages.has(target)) page.links.add(target);
        count++;
      }
    });
  }
  for (const root of roots) {
    assert.ok(pages.has(root), 'Missing documentation entry ' + root);
    const reached = new Set([root]);
    for (const path of reached) for (const target of pages.get(path).links) reached.add(target);
    const missing = [...pages.keys()].filter(name => !name.startsWith('.github/') && !reached.has(name));
    assert.equal(missing.length, 0, 'Unreachable from ' + root + ' → ' + missing.join(', '));
  }
  return count;
}

export function checkInstallExamples(text) {
  assert.doesNotMatch(text, /\bnpm\s+(?:install|i)\b[^\r\n]*@edwall-3d\/(?:nwd|rvm)-parser\b/i,
    'Use a local parser tarball until registry publication has been verified');
}

export function checkDownloads(name, text) {
  const lines = visibleLines(text);
  const visible = lines.join('\n');
  const notices = new Map([
    ['README.md', 'This is an early alpha version of the product, tested on synthetic data.'],
    ['README.ru.md', 'Ранняя альфа-версия продукта, протестированная на синтетических данных.']
  ]);
  const notice = notices.get(name);
  if (notice) {
    assert.equal(visible.split(notice).length, 2, name + ' needs exactly one release notice');
    const suite = 'https://github.com/Kivian-hub/EDWall-Hub/releases/latest/download/';
    const links = visible.split(suite).slice(1);
    assert.ok(links.length && links.every(tail => tail.startsWith('EDWall-Portable.zip)')), name + ' needs the Portable suite link');
  }
  assert.doesNotMatch(notice ? visible.replace(notice, '') : visible, /alpha|альфа|EDWall-3D-Test|\/releases\/download\//iu,
    name + ' contains an outdated release reference');
  const base = 'https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/';
  const downloads = [
    ['EDWall-3D-Portable.zip', 'Portable ZIP'],
    ['EDWall-3D-Server-Windows.zip', 'Server for Windows'],
    ['SHA256SUMS.txt', 'SHA256SUMS.txt'],
  ];
  const installer = 'EDWall-3D-' + SEMVER + '-Setup.exe';
  if (notice) assert.ok(visible.includes(base + installer), name + ' needs the current Windows installer');
  assert.ok(visible.includes('EDWall-3D.exe') && !visible.includes('START.html'), name + ' needs the Windows executable');
  for (const link of visible.matchAll(/https:\/\/github\.com\/Kivian-hub\/EDWall-3D\/releases\/latest\/download\/([^\s)]+)/g)) {
    assert.ok(link[1] === installer || downloads.some(([file]) => file === link[1]), name + ' advertises an unknown download');
  }
  for (const [file, caption] of downloads) {
    const link = '[' + caption + '](' + base + file + ')';
    assert.ok(lines.some(line => line.includes(link) && (file === 'SHA256SUMS.txt' || line.startsWith('|'))),
      name + ' needs a direct download link for ' + file);
  }
}

function checkScreenshots(files) {
  const screenshots = ['overview', 'valve', 'conflict-origins', 'passport-pdf', 'section', 'linking-review', 'dashboard-viewer', 'windows-search'];
  const names = ['social-preview.png', 'demo-walkthrough.gif', 'demo-walkthrough-ru.gif'];
  for (const language of ['en', 'ru']) {
    for (const shot of screenshots) names.push(shot + '-' + language + '.png');
  }
  const images = [...files.keys()].filter(name => name.startsWith('docs/images/'));
  assert.deepEqual(images.sort(), names.map(name => 'docs/images/' + name).sort(), 'Check the English and Russian screenshot sets');
  for (const name of images) {
    const bytes = readFileSync(name);
    if (name.endsWith('.gif')) {
      assert.equal(bytes.toString('ascii', 0, 6), 'GIF89a', name);
      assert.deepEqual([bytes.readUInt16LE(6), bytes.readUInt16LE(8)], [1120, 700], name);
    } else {
      assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a', name);
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)],
        name.startsWith('docs/images/windows-search-') ? [1280, 800] : [1440, 900], name);
    }
  }
}

export function verifyDocs(paths) {
  const files = new Map(paths.map(name => [name, name.endsWith('.md') ? readFileSync(name, 'utf8') : '']));
  const count = checkLinks(files, ['README.md', 'README.ru.md']);
  checkScreenshots(files);
  for (const text of files.values()) checkInstallExamples(text);
  for (const name of ['README.md', 'README.ru.md', 'docs/RELEASE-NOTES.md']) {
    const text = files.get(name);
    checkDownloads(name, text);
    assert.ok(text.includes('EDWall-3D.html') && text.includes('EDWall-3D.exe'), name + ' needs both startup instructions');
  }
  for (const parser of ['nwd', 'rvm']) {
    const archive = 'edwall-3d-' + parser + '-parser-' + SEMVER + '.tgz';
    for (const name of ['docs/DEVELOPMENT.md', 'packages/' + parser + '-parser/README.md']) {
      assert.ok(files.get(name)?.includes(archive), name + ' needs ' + archive);
    }
  }
  console.log('Documentation verified. ' + count + ' internal references. All guides reachable from both READMEs.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.chdir(resolve(import.meta.dirname, '..'));
  verifyDocs(execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean));
}
