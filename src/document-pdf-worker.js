import { textT as t } from './text-i18n.js';
import { getDocument } from 'pdfjs-dist/build/pdf.mjs';
import 'pdfjs-dist/build/pdf.worker.mjs';

self.onmessage = async ({ data }) => {
  const task = getDocument({ data, useSystemFonts: false, useWasm: false, isEvalSupported: false });
  try {
    const document = await task.promise;
    if (document.numPages > 500) throw new Error(t('documentPdf.tooManyPages'));
    const locations = [];
    let length = 0;
    for (let n = 1; n <= document.numPages; n++) {
      const page = await document.getPage(n);
      const content = await page.getTextContent();
      const text = content.items.map(item => item.str || '').join(' ');
      length += text.length;
      if (length > 2_000_000) throw new Error(t('documentPdf.textTooLong'));
      locations.push({ label: t('documentPdf.page', { page: n }), page: n, text });
      self.postMessage({ progress: { done: n, total: document.numPages } });
      page.cleanup();
    }
    self.postMessage({ locations });
  } catch (error) {
    self.postMessage(error?.name === 'PasswordException' ? { code: 'ENCRYPTED' } : { error: error.message });
  } finally { await task.destroy(); }
};
