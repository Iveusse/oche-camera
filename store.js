// Enregistrement local (IndexedDB) et fabrication d'un zip sans compression.
let dbp; const open = () => dbp || (dbp = new Promise((ok, ko) => { const r = indexedDB.open('oche-camera', 2); r.onupgradeneeded = () => { const d = r.result; const has = (n) => d.objectStoreNames.contains(n); if (!has('frames')) d.createObjectStore('frames'); if (!has('turns')) d.createObjectStore('turns', { keyPath: 'id' }); if (!has('odd')) d.createObjectStore('odd', { keyPath: 'id' }); }; r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); }));
const run = async (s, mode, f) => { const db = await open(); return new Promise((ok, ko) => { const t = db.transaction(s, mode); const r = f(t.objectStore(s)); t.oncomplete = () => ok(r && r.result); t.onerror = () => ko(t.error); t.onabort = () => ko(t.error); }); };
export const putFrame = (id, blob) => run('frames', 'readwrite', (s) => s.put(blob, id));
export const getFrame = (id) => run('frames', 'readonly', (s) => s.get(id));
export const putTurn = (t) => run('turns', 'readwrite', (s) => s.put(t));
export const allTurns = () => run('turns', 'readonly', (s) => s.getAll());
// incidents (fausse lecture écartée, cible perdue, caméra figée) : on garde les 40 derniers
export const allOdd = () => run('odd', 'readonly', (s) => s.getAll());
export const putOdd = async (o) => { await run('odd', 'readwrite', (s) => s.put(o)); const l = await allOdd(); for (const x of l.slice(0, Math.max(0, l.length - 40))) { await run('odd', 'readwrite', (s) => s.delete(x.id)); if (x.image) await run('frames', 'readwrite', (s) => s.delete(x.image)); } };
export const wipe = async () => { await run('odd', 'readwrite', (s) => s.clear()); await run('frames', 'readwrite', (s) => s.clear()); await run('turns', 'readwrite', (s) => s.clear()); };

const T = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export async function zip(files) { // [{ name, blob }]
  const parts = []; const dir = []; let off = 0;
  for (const f of files) {
    const data = new Uint8Array(await f.blob.arrayBuffer()); const name = new TextEncoder().encode(f.name); const c = crc(data);
    const h = (sig, extra) => { const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let p = 0; const w2 = (x) => { v.setUint16(p, x, true); p += 2; }; const w4 = (x) => { v.setUint32(p, x, true); p += 4; }; w4(sig); if (extra) w2(20); w2(20); w2(0x800); w2(0); w2(0); w2(0x5b81); w4(c); w4(data.length); w4(data.length); w2(name.length); w2(0); if (extra) { w2(0); w2(0); w2(0); w4(0); w4(off); } return new Uint8Array(v.buffer); };
    dir.push(h(0x02014b50, true), name); parts.push(h(0x04034b50, false), name, f.blob); off += 30 + name.length + data.length;
  }
  const dl = dir.reduce((a, d) => a + d.length, 0); const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, dl, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...dir, e.buffer], { type: 'application/zip' });
}
