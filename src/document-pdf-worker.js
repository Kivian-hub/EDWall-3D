import { getDocument } from 'pdfjs-dist/build/pdf.mjs';
import 'pdfjs-dist/build/pdf.worker.mjs';

self.onmessage = async ({ data }) => {
  const task = getDocument({ data, useSystemFonts: false, useWasm: false, isEvalSupported: false });
  try {
    const document = await task.promise;
    if (document.numPages > 500) throw new Error('В одном PDF допускается до 500 страниц.');
    const locations = [];
    let length = 0;
    for (let n = 1; n <= document.numPages; n++) {
      const page = await document.getPage(n);
      const content = await page.getTextContent();
      const text = content.items.map(item => item.str || '').join(' ');
      length += text.length;
      if (length > 2_000_000) throw new Error('Текст PDF превышает лимит индексации.');
      locations.push({ label: 'Страница ' + n, page: n, text });
      page.cleanup();
    }
    self.postMessage({ locations });
  } catch (error) {
    self.postMessage({ error: error.message });
  } finally { await task.destroy(); }
};
