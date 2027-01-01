import { exportTagsWorkbookBytes } from '../core/excel/excel-export.mjs';
import { currentLanguage, setI18nText, t } from './i18n.js';
import { chooseProjection } from './audit-selection.js';
import { auditScope } from './audit-scope.js';

const limit = 32 * 1024 * 1024;
const receiptType = 'edwall.portable.receipt.v1';
const sendType = 'edwall.portable.send.v1';
const readyType = 'edwall.portable.ready.v1';
const hex = bytes => Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('');
const digest = async bytes => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));

function receiveStandard(sender, nonce, accept) {
  const { port1: port, port2 } = new MessageChannel();
  return new Promise(resolve => {
    let sha256 = '';
    function finish(ok) {
      clearTimeout(timeout);
      try {
        port.postMessage({ type: receiptType, nonce, sha256, status: ok ? 'received' : 'rejected', count: ok ? 23 : 0 });
      } finally { port.close(); resolve(ok); }
    }
    const timeout = setTimeout(() => finish(false), 180000);
    port.onmessageerror = () => finish(false);
    port.onmessage = async ({ data }) => {
      clearTimeout(timeout);
      port.onmessage = port.onmessageerror = null;
      try {
        const { bytes, standard } = data;
        if (/^[0-9a-f]{64}$/.test(data.sha256) && typeof data.sha256 === 'string') sha256 = data.sha256;
        if (data.type !== sendType || data.nonce !== nonce || data.sender !== 'Standard' ||
            data.receiver !== '3D' || data.count !== 23 || !sha256 ||
            ![standard?.project, standard?.revision].every(x => typeof x === 'string' && x.trim()) ||
            !(bytes instanceof ArrayBuffer) || !bytes.byteLength || bytes.byteLength > limit ||
            await digest(bytes) !== sha256) return finish(false);
        finish(await accept(new File([bytes], 'EDWall-Standard.xlsx'), standard, sha256));
      } catch { finish(false); }
    };
    sender.postMessage({ type: readyType, receiver: '3D', nonce }, '*', [port2]);
  });
}

// Opaque file origins cannot authenticate a sibling by origin alone. Bind the
// invitation to the one window opened here and transfer only on its private port.
function connectAudit(nonce) {
  const suite = /\/Apps\/3D\/[^/]+$/i.test(location.pathname);
  const target = new URL(suite ? '../Audit/EDWall-Audit-Portable-0.1.0rc8/Audit-Portable.html' : 'Audit-Portable.html', location.href);
  target.search = new URLSearchParams({ lang: currentLanguage(), theme: document.documentElement.dataset.theme || 'light' });
  const root = document.documentElement;
  if (root.hasAttribute('data-interface-chosen')) target.searchParams.set('ui', root.dataset.interface);
  target.hash = 'edwall-3d=' + nonce;
  const child = window.open(target.href, '_blank');
  if (!child) throw new Error(t('exchange.blocked'));
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', ready);
      reject(new Error(t('exchange.missing')));
    }, 45000);
    function ready(event) {
      if (!event.isTrusted || event.source !== child || event.origin !== 'null' ||
          event.data?.type !== readyType || event.data.nonce !== nonce ||
          event.data.receiver !== 'Audit' || event.ports.length !== 1) return;
      clearTimeout(timeout);
      window.removeEventListener('message', ready);
      resolve(event.ports[0]);
    }
    window.addEventListener('message', ready);
  });
}

async function deliver(port, nonce, tags, standard, project, recheck) {
  const count = tags.length;
  const xlsx = await exportTagsWorkbookBytes(tags, 'en', project);
  if (xlsx.byteLength > limit) throw new Error(t('exchange.size'));
  const bytes = xlsx.buffer.slice(xlsx.byteOffset, xlsx.byteOffset + xlsx.byteLength);
  const sha256 = await digest(bytes);
  await recheck();
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(t('exchange.timeout'))), 180000);
    port.onmessage = ({ data }) => {
      clearTimeout(timeout);
      if (data?.type === receiptType && data.nonce === nonce && data.sha256 === sha256 &&
          data.status === 'received' && data.count === count) resolve();
      else reject(new Error(t('exchange.rejected')));
    };
    const payload = { type: sendType, sender: '3D', receiver: 'Audit', nonce, sha256, standard, project, count, bytes };
    payload.source = 'model';
    port.postMessage(payload, [bytes]);
  });
  return sha256;
}

export function startExchange({ runtime, soma, modelTags, getTags, selectedTags, store, sceneCounts, confirmDialog, open, initialize, notify }) {
  if (location.protocol !== 'file:' || window.top !== window) return initialize();
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'audit-send';
  button.className = 'workflow-tab';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.id = 'audit-status';
  status.hidden = true;
  document.getElementById('workflow-nav').append(button, status);
  setI18nText(button, 'exchange.send');
  function show(state, message) {
    status.dataset.state = state;
    status.textContent = message;
    status.hidden = false;
    notify(message);
  }
  button.onclick = async () => {
    const project = runtime.getCatalog();
    const catalog = getTags();
    const standard = soma.identity();
    const folder = store.getFolderHandle();
    const { projectName } = store.getState();
    button.disabled = true;
    let port;
    try {
      const { projectKey } = await import('../core/documents/registry-store.mjs');
      const key = projectKey(project.db, projectName);
      if (!key) throw new Error(t('exchange.changed'));
      const tags = await modelTags();
      if (!tags.length || tags.length > 100000) return show('error', t('exchange.rows'));
      const scope = input => auditScope(input, folder).catch(() => { throw new Error(t('exchange.accessError')); });
      const { rows, policy } = await scope(tags);
      const unchanged = () => {
        if (runtime.getCatalog() !== project || getTags() !== catalog || store.getFolderHandle() !== folder ||
            store.getState().projectName !== projectName || projectKey(project.db, projectName) !== key || JSON.stringify(soma.identity()) !== JSON.stringify(standard)) {
          throw new Error(t('exchange.changed'));
        }
      };
      unchanged();
      if (!rows.length) return show('error', t('exchange.noAccess', { total: tags.length }));
      const selected=selectedTags();
      const picked=JSON.stringify(selected.map(r=>[r.code,r.geometryIds]));
      const options=chooseProjection(rows,selected,key);
      const message = projected => [
        t('exchange.project', { project: options.project.value }),
        standard ? t('exchange.standard', standard) : t('exchange.noStandard'),
        '',
        t('exchange.scope', { total: tags.length, ...sceneCounts() }),
        t('exchange.allowed', { excluded: tags.length - rows.length, count:new Set(projected.map(row=>row.code)).size }),
        ...(projected.some(row=>row.modelFields)?[t('exchange.objectCount',{count:projected.length})]:[]),
        t(policy ? 'exchange.policy' : 'exchange.local'),
        '',
        t('exchange.excluded', { count:catalog.length - tags.length }),
        t('exchange.contents'), t('exchange.portable')
      ].join('\n');
      const note=document.getElementById('confirm-note');
      const submit=document.getElementById('confirm-submit');
      function update(){
        let projected=[];
        try { projected=options.projection(); } catch { /* empty or ambiguous selection */ }
        submit.disabled=!projected.length;
        note.textContent=message(projected);
      }
      options.container.addEventListener('change',update);
      try {
        note.after(options.container);
        const confirmed=confirmDialog({title:t('exchange.preview'),message:message([]),confirmLabel:t('exchange.send'),danger:false});
        update();
        if(!await confirmed)return;
      } finally { options.container.remove();submit.disabled=false; }
      unchanged();
      const outgoing=options.projection();
      const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
      show('sending', t('exchange.sending', { count: outgoing.length }));
      port = await connectAudit(nonce);
      unchanged();
      const sha256 = await deliver(port, nonce, outgoing, standard, options.project.value, async () => {
        const latest = await modelTags();
        const next = await scope(latest);
        unchanged();
        if (JSON.stringify(selectedTags().map(r=>[r.code,r.geometryIds]))!==picked || policy !== next.policy || JSON.stringify(latest) !== JSON.stringify(tags) ||
            JSON.stringify(next.rows) !== JSON.stringify(rows)) {
          throw new Error(t('exchange.changed'));
        }
      });
      const saved = await log(project, { direction: 'outbound', sha256, count: outgoing.length, standard });
      show('received', t('exchange.received', { count: outgoing.length }) + saved);
    } catch (error) { show('error', error.message); }
    finally { port?.close(); button.disabled = false; }
  };

  async function log(project, receipt) {
    try {
      const { recordHandoff } = await import('./portable-journal.js');
      runtime.updateJournal(project, db => recordHandoff(db, receipt));
      return '';
    } catch { return ' ' + t('journal.noReceipt'); }
  }

  const match = /^#edwall-standard=([0-9a-f]{32})$/.exec(location.hash);
  if (!match) return initialize();
  const sender = window.opener;
  window.opener = null;
  history.replaceState(null, '', location.href.split('#')[0]);
  if (!sender) return initialize();
  notify(t('exchange.loading'));
  return receiveStandard(sender, match[1], async (file, standard, sha256) => {
    if (!await open()) return false;
    await initialize();
    const project = runtime.getCatalog();
    const accepted = await soma.receive(file, standard);
    if (accepted) {
      const warning = await log(project, { direction: 'inbound', sha256, count: 23, standard });
      if (warning) notify(warning);
    }
    return accepted;
  }).catch(() => false).then(ok => {
    if (!ok) {
      notify(t('exchange.invalid'));
      if (document.getElementById('soma-open').disabled) return initialize();
    }
  });
}
