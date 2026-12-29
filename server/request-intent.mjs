import {createHash} from 'node:crypto';
import {TagSetError} from '../core/catalog/tag-sets.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function intentConflict(request, invalid = false) {
  const ru = /^ru(?:[-,;]|$)/i.test(request?.headers?.['accept-language'] || '');
  if (invalid) throw new TagSetError(400, ru
    ? 'Недопустимый номер запроса. Начните действие заново.'
    : 'The request identifier is invalid. Start the action again.', 'INVALID_REQUEST_KEY');
  throw new TagSetError(409, ru
    ? 'Запрос изменился или результат уже недоступен. Обновите проект и проверьте изменения.'
    : 'The request changed or the result is no longer available. Refresh the project and check your changes.',
    'IDEMPOTENCY_CONFLICT');
}

// Call after authorization. Each database has its own receipts. Never persist
// keys, account credentials, request bodies, or previously authorized replies.
// Both callbacks must be synchronous, including any writes to the catalog.
export function executeIntent(db, request, input, create, current, bodyKey) {
  const header = request?.headers?.['idempotency-key'];
  const key = header ?? bodyKey;
  const auth = request?.tectumRevalidateActor?.();
  if (auth && !auth.allowed) throw new TagSetError(auth.status, auth.error, auth.code);
  if (!request || key === undefined) return {value:create().value, replay:false};
  if (typeof key !== 'string' || !/^[\x20-\x7e]{1,128}$/.test(key) || key.includes(',')
      || key !== key.trim() || (bodyKey !== undefined && bodyKey !== key)) intentConflict(request, true);
  const intent = digest(key);
  const fingerprint = digest([request.tectumActor?.id ?? null, request.method, request.url.split('?')[0], input]);
  db.exec('SAVEPOINT request_intent');
  try {
    db.exec('CREATE TABLE IF NOT EXISTS request_receipts (intent TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT NOT NULL)');
    const receipt = db.prepare('SELECT fingerprint,result FROM request_receipts WHERE intent=?').get(intent);
    let value;
    if (receipt) {
      if (receipt.fingerprint !== fingerprint) intentConflict(request);
      value = current(JSON.parse(receipt.result));
      if (!value) intentConflict(request);
    } else {
      const created = create();
      value = created.value;
      db.prepare('INSERT INTO request_receipts(intent,fingerprint,result) VALUES (?,?,?)')
        .run(intent, fingerprint, JSON.stringify(created.reference));
    }
    db.exec('RELEASE request_intent');
    return {value, replay:Boolean(receipt)};
  } catch (error) {
    db.exec('ROLLBACK TO request_intent; RELEASE request_intent');
    throw error;
  }
}
