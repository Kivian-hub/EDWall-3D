
export async function getSubDir(dir, name, create = false) {
  return dir.getDirectoryHandle(name, { create });
}

export async function readFileIfExists(dir, filename) {
  try {
    const fh = await dir.getFileHandle(filename);
    const file = await fh.getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    if (error.name === 'NotFoundError') return null;
    throw error;
  }
}

export async function writeFileAtomic(dir, filename, data) {
  const fh = await dir.getFileHandle(filename, { create: true });
  const writable = await fh.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (err) {
    try { await writable.abort(); } catch {}
    throw err;
  }
}
