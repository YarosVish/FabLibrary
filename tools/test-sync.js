// Проверки слияния и фильтра версий. Запуск: node --test tools/test-sync.js
const test = require('node:test');
const assert = require('node:assert');
const UE = require('../ui/ue');
const M = require('../merge');

test('версии сравниваются как числа: 5.10 новее 5.9', () => {
  assert.ok(UE.cmpUe('5.10', '5.9') > 0);
  assert.ok(UE.cmpUe('5.9', '5.10') < 0);
  assert.strictEqual(UE.cmpUe('5.8', '5.8'), 0);
  assert.deepEqual(UE.versionsOf(['5.9', '5.10', '5.8', 'UE_5_10', '5.6']), ['5.6', '5.8', '5.9', '5.10']);
});

test('разбор строк Fab', () => {
  assert.strictEqual(UE.parseUe('UE_5_10'), '5.10');
  assert.strictEqual(UE.parseUe('UE5.6'), '5.6');
  assert.strictEqual(UE.parseUe('UE 5.4'), '5.4');
  assert.strictEqual(UE.parseUe('5.10.1'), '5.10');
  assert.strictEqual(UE.parseUe('5'), '5');
  assert.strictEqual(UE.parseUe(''), null);
  assert.strictEqual(UE.parseUe('None'), null);
});

test('версии из форматов: пустое поле и отсутствие поля — разные случаи', () => {
  const hit = UE.fromFormats([{ technicalSpecs: { unrealEngineEngineVersions: ['UE_5_9', '5.8', 'UE_5_10'] } }]);
  assert.strictEqual(hit.seen, true);
  assert.deepEqual(hit.ue, ['5.8', '5.9', '5.10']);
  const empty = UE.fromFormats([{ technicalSpecs: { unrealEngineEngineVersions: [] } }]);
  assert.strictEqual(empty.seen, true);
  assert.deepEqual(empty.ue, []);
  const missing = UE.fromFormats([{ assetFormatType: { code: 'fbx' }, technicalSpecs: { triangles: 12 } }]);
  assert.strictEqual(missing.seen, false);
  const alias = UE.fromFormats([{ technicalSpecs: { engineVersions: ['5.6'] } }]);
  assert.deepEqual(alias.ue, ['5.6']);
});

test('фильтр: точная версия, эта или новее, паки без версии остаются', () => {
  const plugin = (ue) => ({ lt: 'tool-and-plugin', ue });
  const mesh = { lt: 'environment', t: 'Rock' };
  assert.strictEqual(UE.passesUe(plugin(['5.6', '5.8']), '', 'ge'), true);
  assert.strictEqual(UE.passesUe(plugin(['5.6', '5.8']), '5.8', 'eq'), true);
  assert.strictEqual(UE.passesUe(plugin(['5.6', '5.8']), '5.9', 'eq'), false);
  assert.strictEqual(UE.passesUe(plugin(['5.6', '5.10']), '5.9', 'ge'), true);
  assert.strictEqual(UE.passesUe(plugin(['5.6', '5.8']), '5.9', 'ge'), false);
  assert.strictEqual(UE.passesUe(plugin([]), '5.8', 'ge'), false);
  assert.strictEqual(UE.passesUe(mesh, '5.8', 'eq'), true);
  assert.strictEqual(UE.passesUe({ lt: 'game-system' }, '5.4', 'ge'), false);
  assert.deepEqual(UE.collectVersions([plugin(['5.10']), plugin(['5.9']), mesh]), ['5.9', '5.10']);
  assert.strictEqual(UE.latest([plugin(['5.9']), plugin(['5.10', '5.6'])]), '5.10');
});

test('старые подборки не пропадают и не переписываются, если на другой стороне пусто', () => {
  const local = {
    version: 1,
    items: [{ id: 'spb-embankment', name: 'Питерская набережная', tab: 'lib', pinned: true, created: '2026-11-05', note: 'гранит, мосты', ids: ['a', 'b'] }],
  };
  const pair = M.syncPair(local, { version: 1, items: [] }, 'custom-filters.json');
  assert.strictEqual(pair.writeLocal, false);
  assert.strictEqual(pair.writeRemote, true);
  assert.strictEqual(pair.doc.items.length, 1);
  assert.strictEqual(pair.doc.items[0].name, 'Питерская набережная');
  assert.deepEqual(pair.doc.items[0].ids, ['a', 'b']);
  assert.strictEqual(pair.doc.items[0].pinned, true);
  assert.ok(!pair.doc.deleted);
});

test('подборки объединяются по id, при равном времени id паков складываются', () => {
  const l = { version: 1, items: [{ id: 'spb', name: 'Питер', ids: ['a'], created: '2026-11-05', tab: 'lib' }] };
  const r = { version: 1, items: [
    { id: 'spb', name: 'Питер', ids: ['b'], created: '2026-11-05', tab: 'lib' },
    { id: 'other', name: 'Другая', ids: ['c'], created: '2026-12-01', tab: 'wish' },
  ] };
  const m = M.mergeCustom(l, r);
  assert.deepEqual(m.items.map((i) => i.id), ['spb', 'other']);
  assert.deepEqual([...m.items[0].ids].sort(), ['a', 'b']);
  assert.strictEqual(m.items[1].name, 'Другая');
});

test('у подборки побеждает более новая правка целиком', () => {
  const l = { version: 1, items: [{ id: 'spb', name: 'Старое', ids: ['a'], created: '2026-11-05', updated: '2026-12-02T00:00:00.000Z' }] };
  const r = { version: 1, items: [{ id: 'spb', name: 'Новое', ids: ['b'], created: '2026-11-05', updated: '2026-12-03T00:00:00.000Z', note: 'мосты' }] };
  const m = M.mergeCustom(l, r);
  assert.strictEqual(m.items[0].name, 'Новое');
  assert.deepEqual(m.items[0].ids, ['b']);
  assert.strictEqual(m.items[0].note, 'мосты');
});

test('удалённая подборка не возвращается со старого компьютера', () => {
  const prev = { version: 1, items: [{ id: 'a', name: 'A', ids: ['1'], created: '2026-01-01' }] };
  const removed = M.stampCustom(prev, { version: 1, items: [] });
  assert.ok(removed.deleted && removed.deleted.a);
  assert.strictEqual(removed.items.length, 0);
  const remote = { version: 1, items: [{ id: 'a', name: 'A', ids: ['1'], created: '2026-01-01' }] };
  const m = M.mergeCustom(removed, remote);
  assert.strictEqual(m.items.length, 0);
  assert.ok(m.deleted.a);
});

test('избранное складывается, снятие с более новой датой побеждает', () => {
  const union = M.mergeUser(
    { fav: ['b'], wish: { add: {}, meta: {}, hidden: {} } },
    { fav: ['a'], wish: { add: {}, meta: {}, hidden: {} } },
  );
  assert.deepEqual(union.fav, ['a', 'b']);
  assert.ok(!union.favAt);

  const base = { fav: ['a', 'b'], wish: { add: {}, meta: {}, hidden: {} } };
  const removed = M.stampUser(base, { fav: ['a'], wish: { add: {}, meta: {}, hidden: {} } });
  const merged = M.mergeUser(removed, base);
  assert.deepEqual(merged.fav, ['a']);
  assert.ok(merged.favRemoved.b);
});

test('заметки вишлиста: новее побеждает, старые без даты дополняют друг друга', () => {
  const newer = M.mergeUser(
    { fav: [], wish: { add: {}, meta: { x: { note: 'старая', updated: '2026-12-01T00:00:00.000Z' } }, hidden: {} } },
    { fav: [], wish: { add: {}, meta: { x: { note: 'новая', prio: 'Высокий', updated: '2026-12-02T00:00:00.000Z' } }, hidden: {} } },
  );
  assert.strictEqual(newer.wish.meta.x.note, 'новая');
  assert.strictEqual(newer.wish.meta.x.prio, 'Высокий');

  const legacy = M.mergeUser(
    { fav: [], wish: { add: {}, meta: { x: { note: 'заметка' } }, hidden: {} } },
    { fav: [], wish: { add: {}, meta: { x: { prio: 'Высокий' } }, hidden: {} } },
  );
  assert.strictEqual(legacy.wish.meta.x.note, 'заметка');
  assert.strictEqual(legacy.wish.meta.x.prio, 'Высокий');
});

test('свой вишлист объединяется, а более новое скрытие не даёт паку вернуться', () => {
  const empty = { fav: [], wish: { add: {}, meta: {}, hidden: {} } };
  const added = M.stampUser(empty, { fav: [], wish: { add: { id1: { url: 'u', added: '2026-12-01' } }, meta: {}, hidden: {} } });
  const hidden = M.stampUser(added, { fav: [], wish: { add: {}, meta: {}, hidden: { id1: true } } });
  const m = M.mergeUser(hidden, added);
  assert.ok(!m.wish.add.id1);
  assert.strictEqual(m.wish.hidden.id1, true);
  const again = M.stampUser(hidden, { fav: [], wish: { add: { id1: { url: 'u', added: '2026-12-10', title: 'T' } }, meta: {}, hidden: {} } });
  const back = M.mergeUser(again, hidden);
  assert.ok(back.wish.add.id1);
  assert.ok(!back.wish.hidden.id1);
});

test('старый user.json не переписывается, если на Диске его ещё нет', () => {
  const legacy = { fav: ['a', 'b'], wish: { add: { x: { url: 'u', added: '2026-01-01' } }, meta: { x: { note: 'n' } }, hidden: {} } };
  const pair = M.syncPair(legacy, null, 'user.json');
  assert.strictEqual(pair.writeLocal, false);
  assert.strictEqual(pair.writeRemote, true);
  assert.deepEqual(pair.doc.fav, ['a', 'b']);
  assert.strictEqual(pair.doc.wish.meta.x.note, 'n');
});

test('каталог: побеждает более новая метка, даже если паков стало меньше', () => {
  const older = { updated: '2026-12-01', updatedAt: '2026-12-01T00:00:00.000Z', items: [{ id: 1 }, { id: 2 }, { id: 3 }] };
  const newer = { updated: '2026-12-02', updatedAt: '2026-12-02T00:00:00.000Z', items: [{ id: 1 }] };
  assert.strictEqual(M.mergeCatalog(older, newer), newer);
  assert.strictEqual(M.mergeCatalog(newer, older), newer);
  const day = { updated: '2026-12-10', items: [{ id: 1 }, { id: 2 }] };
  const iso = { updated: '2026-12-10', updatedAt: '2026-12-10T18:00:00.000Z', items: [{ id: 1 }] };
  assert.strictEqual(M.mergeCatalog(day, iso), iso);
  const sameA = { updated: '2026-12-01', items: [{ id: 1 }] };
  const sameB = { updated: '2026-12-01', items: [{ id: 1 }, { id: 2 }] };
  assert.strictEqual(M.mergeCatalog(sameA, sameB), sameB);
});

test('история цен вишлиста складывается без дублей', () => {
  const m = M.mergeHistory(
    { a: [['2026-01-02', 8], ['2026-01-01', 10]] },
    { a: [['2026-01-02', 8], ['2026-01-03', 7]], b: [['2026-02-01', 3]] },
  );
  assert.deepEqual(m.a, [['2026-01-01', 10], ['2026-01-02', 8], ['2026-01-03', 7]]);
  assert.deepEqual(m.b, [['2026-02-01', 3]]);
});

test('папка на диске: более новый каталог заменяет локальный, подборки объединяются', async () => {
  const os = require('os');
  const fs = require('fs');
  const path = require('path');
  const { createDrive } = require('../drive');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fab-drive-'));
  const userData = path.join(root, 'ud');
  const folder = path.join(root, 'gdrive');
  const dir = path.join(root, 'profile');
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(path.join(folder, 'epic'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'thumbs', 'fab'), { recursive: true });
  const localCustom = { version: 1, items: [{ id: 'spb-embankment', name: 'Питерская набережная', ids: ['a', 'b'], created: '2026-11-05', tab: 'lib', pinned: true, note: 'гранит' }] };
  fs.writeFileSync(path.join(dir, 'custom-filters.json'), JSON.stringify(localCustom));
  fs.writeFileSync(path.join(dir, 'library.json'), JSON.stringify({ updated: '2026-12-01', updatedAt: '2026-12-01T00:00:00.000Z', items: [{ id: 'old' }] }));
  fs.writeFileSync(path.join(dir, 'user.json'), JSON.stringify({ fav: ['keep'], wish: { add: {}, meta: { x: { note: 'заметка' } }, hidden: {} } }));
  fs.writeFileSync(path.join(folder, 'epic', 'library.json'), JSON.stringify({ updated: '2026-12-09', updatedAt: '2026-12-09T00:00:00.000Z', items: [{ id: 'new' }] }));
  fs.writeFileSync(path.join(folder, 'epic', 'custom-filters.json'), JSON.stringify({ version: 1, items: [{ id: 'other', name: 'Другая', ids: ['c'], created: '2026-12-01', tab: 'lib' }] }));
  fs.writeFileSync(path.join(folder, 'epic', 'user.json'), JSON.stringify({ fav: ['remote'], wish: { add: {}, meta: {}, hidden: {} } }));
  fs.writeFileSync(path.join(userData, 'drive.json'), JSON.stringify({ mode: 'folder', folder, auto: true, profiles: {} }));
  const drive = createDrive({
    userData: () => userData,
    getProfile: () => ({ id: 'epic', name: 'me', dir }),
    send: () => {},
    dialog: {},
    shell: {},
    isCatalogSyncing: () => false,
    progress: () => {},
  });
  const r = await drive.reconcile('manual');
  assert.strictEqual(r.ok, true);
  const lib = JSON.parse(fs.readFileSync(path.join(dir, 'library.json'), 'utf8'));
  assert.deepEqual(lib.items, [{ id: 'new' }]);
  assert.ok(fs.existsSync(path.join(dir, 'library.json.bak')));
  const custom = JSON.parse(fs.readFileSync(path.join(dir, 'custom-filters.json'), 'utf8'));
  const spb = custom.items.find((i) => i.id === 'spb-embankment');
  assert.ok(spb);
  assert.deepEqual(spb.ids, ['a', 'b']);
  assert.strictEqual(spb.note, 'гранит');
  assert.strictEqual(spb.pinned, true);
  assert.ok(custom.items.find((i) => i.id === 'other'));
  const user = JSON.parse(fs.readFileSync(path.join(dir, 'user.json'), 'utf8'));
  assert.deepEqual(user.fav, ['keep', 'remote']);
  assert.strictEqual(user.wish.meta.x.note, 'заметка');
  const remoteCustom = JSON.parse(fs.readFileSync(path.join(folder, 'epic', 'custom-filters.json'), 'utf8'));
  assert.ok(remoteCustom.items.find((i) => i.id === 'spb-embankment'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('два компьютера с разным избранным сходятся к одному файлу', () => {
  let A = { fav: ['b'], wish: { add: {}, meta: {}, hidden: {} } };
  let B = { fav: ['a'], wish: { add: {}, meta: {}, hidden: {} } };
  for (let i = 0; i < 4; i++) {
    const ab = M.syncPair(A, B, 'user.json');
    if (ab.writeLocal) A = ab.doc;
    if (ab.writeRemote) B = ab.doc;
    const ba = M.syncPair(B, A, 'user.json');
    if (ba.writeLocal) B = ba.doc;
    if (ba.writeRemote) A = ba.doc;
  }
  assert.deepEqual(A, B);
  assert.deepEqual(A.fav, ['a', 'b']);
});
