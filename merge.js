// Слияние данных профиля между компьютерами.
// Каталог (библиотека, покупки, вишлист, Quixel): побеждает более новая метка updatedAt/updated.
// Избранное, заметки и подборки: объединение по id, при расхождении побеждает более новая правка.
// Пустые служебные поля наружу не пишем, чтобы старый файл без синхронизации не менялся зря.

const timeOf = (v) => {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  const s = String(v);
  const t = Date.parse(s.length === 10 ? s + 'T00:00:00.000Z' : s);
  return Number.isFinite(t) ? t : 0;
};

// В одном процессе правки могут случиться в одну миллисекунду (добавил пак и сразу скрыл).
// Тогда более поздняя правка должна всё равно быть «новее».
let lastStamp = 0;
function nowIso() {
  let t = Date.now();
  if (t <= lastStamp) t = lastStamp + 1;
  lastStamp = t;
  return new Date(t).toISOString();
}

function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  const keys = Object.keys(v).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
}

function sameDoc(a, b) {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return stable(a) === stable(b);
}

function normUser(u) {
  u = u && typeof u === 'object' ? u : {};
  const w = u.wish && typeof u.wish === 'object' ? u.wish : {};
  return {
    fav: Array.isArray(u.fav) ? u.fav.map(String) : [],
    favAt: { ...(u.favAt || {}) },
    favRemoved: { ...(u.favRemoved || {}) },
    wish: {
      add: { ...(w.add || {}) },
      meta: { ...(w.meta || {}) },
      hidden: { ...(w.hidden || {}) },
      hiddenAt: { ...(w.hiddenAt || {}) },
      metaRemoved: { ...(w.metaRemoved || {}) },
    },
    updated: u.updated || '',
  };
}

function cleanUser(u) {
  const wish = { add: u.wish.add, meta: u.wish.meta, hidden: u.wish.hidden };
  if (Object.keys(u.wish.hiddenAt).length) wish.hiddenAt = u.wish.hiddenAt;
  if (Object.keys(u.wish.metaRemoved).length) wish.metaRemoved = u.wish.metaRemoved;
  const out = { fav: u.fav, wish };
  if (Object.keys(u.favAt).length) out.favAt = u.favAt;
  if (Object.keys(u.favRemoved).length) out.favRemoved = u.favRemoved;
  if (u.updated) out.updated = u.updated;
  return out;
}

function shallowSame(a, b) {
  if (!a || !b) return false;
  const skip = new Set(['updated']);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => !skip.has(k)));
  for (const k of keys) if (stable(a[k]) !== stable(b[k])) return false;
  return true;
}

// Вызывается при сохранении из интерфейса: ставит время правки, чтобы второй компьютер мог выбрать более новую.
function stampUser(prev, next) {
  const now = nowIso();
  const a = normUser(prev);
  const b = normUser(next);
  const favAt = { ...a.favAt };
  const favRemoved = { ...a.favRemoved };
  const prevFav = new Set(a.fav);
  const nextFav = new Set(b.fav);
  for (const id of nextFav) if (!prevFav.has(id)) { favAt[id] = now; delete favRemoved[id]; }
  for (const id of prevFav) if (!nextFav.has(id)) { favRemoved[id] = now; delete favAt[id]; }

  const add = {};
  for (const id of new Set([...Object.keys(a.wish.add), ...Object.keys(b.wish.add)])) {
    const pa = a.wish.add[id];
    const nb = b.wish.add[id];
    if (!nb) continue;
    add[id] = !pa || !shallowSame(pa, nb) ? { ...nb, updated: now } : { ...nb, updated: pa.updated || nb.updated || '' };
    if (!add[id].updated) delete add[id].updated;
  }

  const hidden = { ...b.wish.hidden };
  const hiddenAt = { ...a.wish.hiddenAt };
  for (const id of Object.keys(hidden)) if (!a.wish.hidden[id]) hiddenAt[id] = now;
  for (const id of Object.keys(a.wish.hidden)) if (!hidden[id]) delete hiddenAt[id];

  const meta = {};
  const metaRemoved = { ...a.wish.metaRemoved };
  for (const id of new Set([...Object.keys(a.wish.meta), ...Object.keys(b.wish.meta)])) {
    const pa = a.wish.meta[id];
    const nb = b.wish.meta[id];
    if (!nb) { if (pa) metaRemoved[id] = now; continue; }
    delete metaRemoved[id];
    meta[id] = !pa || !shallowSame(pa, nb) ? { ...nb, updated: now } : { ...nb, updated: pa.updated || nb.updated || '' };
    if (!meta[id].updated) delete meta[id].updated;
  }

  return cleanUser({ fav: [...nextFav], favAt, favRemoved, wish: { add, meta, hidden, hiddenAt, metaRemoved }, updated: now });
}

function pickNewerItem(A, B) {
  const ta = timeOf(A && (A.updated || A.added)) || (A ? 1 : 0);
  const tb = timeOf(B && (B.updated || B.added)) || (B ? 1 : 0);
  if (A && B) {
    if (ta === tb && !A.updated && !B.updated) {
      const item = { ...A };
      for (const k of Object.keys(B)) {
        if (item[k] == null || item[k] === '') item[k] = B[k];
        else if (k === 'note' && B.note && String(B.note) !== String(A.note) && String(B.note).length > String(A.note).length) item.note = B.note;
      }
      return item;
    }
    return ta >= tb ? { ...B, ...A } : { ...A, ...B };
  }
  return A ? { ...A } : (B ? { ...B } : null);
}

function mergeUser(local, remote) {
  const a = normUser(local);
  const b = normUser(remote);
  const favIds = new Set([
    ...a.fav, ...b.fav,
    ...Object.keys(a.favAt), ...Object.keys(b.favAt),
    ...Object.keys(a.favRemoved), ...Object.keys(b.favRemoved),
  ]);
  const fav = [];
  const favAt = {};
  const favRemoved = {};
  for (const id of favIds) {
    const addT = Math.max(timeOf(a.favAt[id]) || (a.fav.includes(id) ? 1 : 0), timeOf(b.favAt[id]) || (b.fav.includes(id) ? 1 : 0));
    const ra = timeOf(a.favRemoved[id]);
    const rb = timeOf(b.favRemoved[id]);
    const remT = Math.max(ra, rb);
    if (addT > 0 && addT >= remT) {
      fav.push(id);
      const at = timeOf(a.favAt[id]) >= timeOf(b.favAt[id]) ? (a.favAt[id] || b.favAt[id] || '') : (b.favAt[id] || a.favAt[id] || '');
      if (at) favAt[id] = at;
    } else if (remT > 0) {
      favRemoved[id] = ra >= rb ? a.favRemoved[id] : b.favRemoved[id];
    }
  }
  fav.sort();

  const hideIds = new Set([
    ...Object.keys(a.wish.add), ...Object.keys(b.wish.add),
    ...Object.keys(a.wish.hidden), ...Object.keys(b.wish.hidden),
    ...Object.keys(a.wish.hiddenAt), ...Object.keys(b.wish.hiddenAt),
  ]);
  const add = {};
  const hidden = {};
  const hiddenAt = {};
  for (const id of hideIds) {
    const item = pickNewerItem(a.wish.add[id], b.wish.add[id]);
    const ha = timeOf(a.wish.hiddenAt[id]) || (a.wish.hidden[id] ? 1 : 0);
    const hb = timeOf(b.wish.hiddenAt[id]) || (b.wish.hidden[id] ? 1 : 0);
    const ht = Math.max(ha, hb);
    const it = item ? (timeOf(item.updated) || timeOf(item.added) || 1) : 0;
    if (item && it >= ht) add[id] = item;
    else if (ht > 0) {
      hidden[id] = true;
      const stamp = ha >= hb ? (a.wish.hiddenAt[id] || '') : (b.wish.hiddenAt[id] || '');
      if (stamp) hiddenAt[id] = stamp;
    }
  }

  const metaIds = new Set([
    ...Object.keys(a.wish.meta), ...Object.keys(b.wish.meta),
    ...Object.keys(a.wish.metaRemoved), ...Object.keys(b.wish.metaRemoved),
  ]);
  const meta = {};
  const metaRemoved = {};
  for (const id of metaIds) {
    const A = a.wish.meta[id];
    const B = b.wish.meta[id];
    let item = null;
    if (A && B) item = pickNewerItem(A, B);
    else item = A ? { ...A } : (B ? { ...B } : null);
    const ra = timeOf(a.wish.metaRemoved[id]);
    const rb = timeOf(b.wish.metaRemoved[id]);
    const rt = Math.max(ra, rb);
    const it = item ? (timeOf(item.updated) || 1) : 0;
    if (item && it >= rt) meta[id] = item;
    else if (rt) metaRemoved[id] = ra >= rb ? a.wish.metaRemoved[id] : b.wish.metaRemoved[id];
  }

  const updated = timeOf(a.updated) >= timeOf(b.updated) ? (a.updated || b.updated || '') : (b.updated || '');
  return cleanUser({ fav, favAt, favRemoved, wish: { add, meta, hidden, hiddenAt, metaRemoved }, updated });
}

function normCustom(c) {
  c = c && typeof c === 'object' ? c : {};
  const items = Array.isArray(c.items) ? c.items.filter((it) => it && it.id != null && String(it.id)) : [];
  return { version: c.version || 1, items, deleted: { ...(c.deleted || {}) } };
}

function itemTime(it) {
  return timeOf(it && (it.updated || it.created));
}

function withoutUpdated(it) {
  const copy = { ...it };
  delete copy.updated;
  return copy;
}

function packCustom(version, items, deleted) {
  const out = { version: version || 1, items };
  if (deleted && Object.keys(deleted).length) out.deleted = deleted;
  return out;
}

function stampCustom(prev, next) {
  const now = nowIso();
  const a = normCustom(prev);
  const b = normCustom(next);
  const prevMap = new Map(a.items.map((it) => [String(it.id), it]));
  const deleted = { ...a.deleted };
  const items = b.items.map((it) => {
    const id = String(it.id);
    const p = prevMap.get(id);
    prevMap.delete(id);
    delete deleted[id];
    if (!p || stable(withoutUpdated(p)) !== stable(withoutUpdated(it))) return { ...it, id, updated: now };
    const updated = p.updated || it.updated || '';
    return updated ? { ...it, id, updated } : { ...it, id };
  });
  for (const [id] of prevMap) deleted[id] = now;
  return packCustom(b.version || a.version || 1, items, deleted);
}

function mergeCustom(local, remote) {
  const a = normCustom(local);
  const b = normCustom(remote);
  const deleted = {};
  for (const id of new Set([...Object.keys(a.deleted), ...Object.keys(b.deleted)])) {
    deleted[id] = timeOf(a.deleted[id]) >= timeOf(b.deleted[id]) ? (a.deleted[id] || b.deleted[id]) : b.deleted[id];
  }
  const map = new Map();
  const order = [];
  for (const src of [...a.items, ...b.items]) {
    const id = String(src.id);
    const it = { ...src, id };
    if (!map.has(id)) { order.push(id); map.set(id, { ...it, ids: [...(it.ids || [])] }); continue; }
    const cur = map.get(id);
    const ta = itemTime(cur) || 1;
    const tb = itemTime(it) || 1;
    if (tb > ta) map.set(id, { ...it, ids: [...(it.ids || [])] });
    else if (ta === tb) {
      const ids = [...new Set([...(cur.ids || []), ...(it.ids || [])].map(String))];
      const merged = { ...cur, ...it, ids };
      if (!it.name) merged.name = cur.name;
      if (!it.note) merged.note = cur.note;
      if (cur.pinned) merged.pinned = true;
      map.set(id, merged);
    }
  }
  const items = [];
  for (const id of order) {
    const it = map.get(id);
    const dt = timeOf(deleted[id]);
    const ut = itemTime(it) || 1;
    if (dt > ut) continue;
    delete deleted[id];
    items.push(it);
  }
  const keep = {};
  for (const [id, t] of Object.entries(deleted)) {
    const it = map.get(id);
    if (!it || timeOf(t) > (itemTime(it) || 1)) keep[id] = t;
  }
  return packCustom(Math.max(a.version || 1, b.version || 1), items, keep);
}

function docTime(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return 0;
  return timeOf(doc.updatedAt || doc.updated);
}

function mergeCatalog(local, remote) {
  if (remote == null) return local;
  if (local == null) return remote;
  const tl = docTime(local);
  const tr = docTime(remote);
  if (tr > tl) return remote;
  if (tl > tr) return local;
  const nl = Array.isArray(local.items) ? local.items.length : 0;
  const nr = Array.isArray(remote.items) ? remote.items.length : 0;
  return nr > nl ? remote : local;
}

function mergeHistory(local, remote) {
  const a = local && typeof local === 'object' && !Array.isArray(local) ? local : {};
  const b = remote && typeof remote === 'object' && !Array.isArray(remote) ? remote : {};
  const skip = new Set(['updated', 'updatedAt', 'version']);
  const out = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (skip.has(id)) continue;
    const pts = [];
    const seen = new Set();
    for (const p of [...(Array.isArray(a[id]) ? a[id] : []), ...(Array.isArray(b[id]) ? b[id] : [])]) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const k = String(p[0]) + '\0' + String(p[1]);
      if (seen.has(k)) continue;
      seen.add(k);
      pts.push([p[0], p[1]]);
    }
    pts.sort((x, y) => String(x[0]).localeCompare(String(y[0])) || (Number(x[1]) - Number(y[1])));
    if (pts.length) out[id] = pts;
  }
  return out;
}

const CATALOG = new Set(['library.json', 'purchases.json', 'wishlist.json', 'quixel.json', 'megascans-fab.json']);

function mergeFile(name, local, remote) {
  if (local == null && remote == null) return null;
  if (name === 'user.json') return mergeUser(local, remote);
  if (name === 'custom-filters.json') return mergeCustom(local, remote);
  if (name === 'wish-history.json') return mergeHistory(local, remote);
  if (CATALOG.has(name)) return mergeCatalog(local, remote);
  return remote == null ? local : (docTime(remote) > docTime(local) ? remote : local);
}

function syncPair(local, remote, name) {
  if (local == null && remote == null) return { doc: null, writeLocal: false, writeRemote: false };
  const doc = mergeFile(name, local, remote);
  return { doc, writeLocal: !sameDoc(doc, local), writeRemote: !sameDoc(doc, remote) };
}

module.exports = {
  timeOf, stable, sameDoc, stampUser, mergeUser, stampCustom, mergeCustom,
  mergeCatalog, mergeHistory, mergeFile, syncPair, CATALOG,
};
