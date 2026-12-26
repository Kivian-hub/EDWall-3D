// Capture before print layout collapses the interactive viewport.
export function bindScenePrint(getViewer, language) {
  let sheet;
  function clear() {
    sheet?.remove();
    sheet = null;
  }
  window.addEventListener('afterprint', clear);
  window.addEventListener('beforeprint', () => {
    clear();
    const viewer = getViewer();
    if (!viewer?.printFrame || document.querySelector('dialog[open]')) return;
    const ru = language() === 'ru';
    const heading = document.createElement('h1');
    heading.textContent = ru ? 'EDWall-3D · Текущий вид' : 'EDWall-3D · Current view';
    const context = document.createElement('p');
    const project = document.querySelector('#active-project:not([hidden]) option:checked');
    const revision = document.querySelector('#project-revision-badge:not([hidden])');
    const fields = [project, document.getElementById('model-name'), revision];
    context.textContent = [...new Set(fields.map(node => node?.textContent.trim()).filter(Boolean))].join(' · ');
    const status = document.createElement('p');
    status.textContent = ru
      ? 'Снимок недоступен. Дождитесь полной загрузки модели и повторите печать.'
      : 'View unavailable. Allow the model to finish loading and print again.';
    let frame;
    try { frame = viewer.printFrame(); } catch { /* Use a visible failure notice. */ }
    sheet = document.createElement('section');
    sheet.className = 'scene-print';
    sheet.append(heading, context, frame || status);
    document.body.append(sheet);
  });
}
