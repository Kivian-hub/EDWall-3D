// One queue per open project. A queued write owns its original destination.
export function createProjectSaves({ write, changed }) {
  let session;
  function reset(folder, name, mode) {
    session = {
      destination: Object.freeze({ folder, name, mode }),
      version: 0, saved: 0, pending: 0, timer: null, tail: Promise.resolve(),
      exportBytes: null, lastSavedAt: null, lastError: null, warning: null
    };
  }
  reset(null, 'Локальный проект', 'memory');

  function state() {
    const { version, saved, pending, lastSavedAt, lastError, warning } = session;
    return { dirty: version !== saved, saving: pending > 0, lastSavedAt, lastError, warning };
  }

  function commit(s, getBytes) {
    clearTimeout(s.timer);
    s.timer = null;
    const version = ++s.version;
    s.exportBytes = getBytes;
    s.pending++;
    s.lastError = null;
    const job = s.tail.then(async () => {
      try {
        // The getter may be asynchronous (a worker snapshot) or synchronous.
        // Awaiting it here keeps one serialized write queue for both forms.
        const bytes = await getBytes();
        if (!bytes) throw new Error('Не удалось получить данные для сохранения.');
        s.warning = await write(s.destination, bytes);
        s.saved = version;
        s.lastSavedAt = Date.now();
        s.lastError = null;
        if (version === s.version) s.exportBytes = null;
      } catch (error) {
        s.lastError = error.message || 'Ошибка сохранения';
        throw error;
      } finally {
        s.pending--;
        if (s === session) changed();
      }
    });
    s.tail = job.catch(() => {});
    changed();
    return job;
  }

  function scheduleSave(getBytes) {
    const s = session;
    s.version++;
    s.exportBytes = getBytes;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      if (s === session) void commit(s, getBytes).catch(() => {});
    }, 1800);
    changed();
  }

  async function drain() {
    const s = session;
    // Recheck the version if a mutation arrived during a slow disk write.
    for (;;) {
      if (s.timer !== null) await commit(s, s.exportBytes);
      await s.tail;
      if (s !== session) throw new Error('Открыт другой проект.');
      if (s.lastError && !s.pending) throw new Error(s.lastError);
      if (s.version === s.saved && !s.pending) return;
    }
  }

  return {
    state, reset, drain, scheduleSave,
    saveDbBytes: bytes => commit(session, () => bytes),
    flushSave: getBytes => commit(session, getBytes)
  };
}
