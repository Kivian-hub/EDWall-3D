import assert from 'node:assert/strict';
import JSZip from 'jszip';

export async function exerciseSetSources(page) {
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  const click = id => page.locator('#' + id).click();
  async function append(button, name, repeated = false) {
    await button.click();
    await click('set-append');
    await page.locator('#set-existing').selectOption({label:name});
    assert.equal(await page.locator('#set-name').isVisible(),false);
    if (repeated) assert.match(await page.locator('#set-append-note').innerText(), /уже есть/);
    await page.getByRole('dialog',{name:'Сохранить набор'}).getByRole('button',{name:'Добавить',exact:true}).click();
    await page.locator('#set-dialog').waitFor({state:'hidden'});
  }
  async function save(button, name, count) {
    await button.click();
    const dialog = page.locator('#set-dialog');
    await dialog.waitFor();
    assert.match(await dialog.locator('#set-dialog-note').innerText(), new RegExp('Тегов — ' + count + '(?:$| )'));
    await dialog.locator('#set-name').fill(name);
    await dialog.getByRole('button', { name:'Сохранить', exact:true }).click();
    await dialog.waitFor({ state:'hidden' });
  }
  await click('catalog-toggle-data');
  assert.equal(await page.locator('[data-compare-tables], #ds-revision-dialog, #dataset-open').count(), 0);
  await click('excel-open');
  const data = ['Тег,Статус', ...Array.from({length:82}, (_,i)=>'QA-'+(100+i)+',OK'), 'QA-100,OK','qa-100,OK','B-002,OFF'];
  await page.locator('#excel-file').setInputFiles({ name:'test.csv',mimeType:'text/csv',buffer:Buffer.from(data.join('\n')) });
  await page.locator('#excel-tag-column').selectOption('0');
  await click('excel-submit');
  await page.locator('#excel-sheet-table tbody tr').first().waitFor();
  assert.equal(await page.locator('#set-list [data-set-id]').count(), 0);
  await save(page.locator('#excel-save-set'), 'Все строки',84);
  await page.locator('#excel-table-filter').fill('QA-1');
  await save(page.locator('#excel-save-set'), 'Отбор',83);
  await page.locator('#excel-table-filter').fill('B-002');
  await append(page.locator('#excel-save-set'),'Отбор');
  await append(page.locator('#excel-save-set'),'Отбор');
  await page.locator('#excel-table-filter').fill('missing-code');
  await page.waitForFunction(() => document.getElementById('excel-save-set').disabled);
  await click('excel-tables-close');
  await click('documents-open');
  const doc = new JSZip();
  doc.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>QA-100 QA-100 QA-101 B-002</w:t></w:r></w:p></w:document>');
  await page.locator('#documents-file').setInputFiles({ name:'Теги.docx', mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer:await doc.generateAsync({type:'nodebuffer'}) });
  await click('documents-submit');
  await page.locator('.document-tags input').fill('QA-');
  assert.equal(await page.locator('.document-tags li').count(),2);
  await save(page.locator('.document-tags .detail-action'), 'Из документа',2);
  const documentFilter = page.locator('.document-tags input');
  await documentFilter.selectText();
  await documentFilter.press('Backspace');
  await page.locator('.document-tags li').filter({hasText:'B-002'}).waitFor();
  assert.equal(await page.locator('.document-tags li').count(), 3);
  await append(page.locator('.document-tags .detail-action'),'Из документа');
  await click('documents-close');
  await click('excel-open');
  await page.locator('#excel-file').setInputFiles({ name:'other.csv',mimeType:'text/csv',buffer:Buffer.from('Тег,Статус\nQA-100,OK\nC-003,OK') });
  await page.locator('#excel-tag-column').selectOption('0');
  await append(page.locator('#excel-submit-set'),'Из документа');
  await page.locator('#excel-dialog').waitFor({state:'hidden'});
  await click('catalog-toggle-search');
  await page.locator('#search').fill('QA-10');
  await save(page.locator('#search-save-set'),'Из поиска',11);
  await append(page.locator('#search-save-set'),'Из документа');
  await append(page.locator('#search-save-set'),'Из документа',true);
  await click('catalog-toggle-sets');
  await page.getByRole('button',{name:'Показать набор Отбор',exact:true}).click();
  await page.locator('#selection-panel').getByText('Тегов в выборке — 84',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Показать набор Из документа'}).click();
  await page.locator('#selection-panel').getByText('Тегов в выборке — 13',{exact:true}).waitFor();
  assert.equal(await page.locator('#set-list [data-set-id]').count(),4);
  assert.deepEqual(errors,[]);
}
