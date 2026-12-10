// Синхронизация профиля через Google Диск.
// Два способа, одно и то же слияние (merge.js):
//   folder — папка, которую уже синхронизирует Google Drive для компьютера (или другая папка);
//   api    — напрямую Drive API, OAuth для настольного приложения, файлы только созданные этим приложением.
// Секреты и токены лежат в userData и в репозиторий не попадают. В окно приложения токены не отдаются.

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const M = require('./merge');

const FILES = [
  'library.json', 'purchases.json', 'wishlist.json', 'wish-history.json',
  'quixel.json', 'megascans-fab.json', 'user.json', 'custom-filters.json',
];
const DRIVE_FOLDER = 'Fab Library';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

function createDrive(deps) {
  const userData = () => deps.userData();
  const cfgPath = () => path.join(userData(), 'drive.json');
  const tokenPath = () => path.join(userData(), 'drive-tokens.json');
  let busy = false;
  let queued = null;
  let scheduleTimer = null;
  let scheduleFull = false;
  const scheduleNames = new Set();

  function loadCfg() {
    try {
      const j = JSON.parse(fs.readFileSync(cfgPath(), 'utf8'));
      if (!j || typeof j !== 'object') throw new Error('empty');
      j.profiles = j.profiles || {};
      if (j.auto == null) j.auto = true;
      return j;
    } catch (e) {
      return { mode: '', folder: '', clientId: '', clientSecret: '', folderId: '', auto: true, profiles: {} };
    }
  }
  function saveCfg(cfg) {
    fs.mkdirSync(userData(), { recursive: true });
    const { profiles, ...rest } = cfg;
    const out = { ...rest, profiles: profiles || {} };
    fs.writeFileSync(cfgPath(), JSON.stringify(out), { mode: 0o600 });
  }
  function loadTokens() {
    try { return JSON.parse(fs.readFileSync(tokenPath(), 'utf8')); } catch (e) { return null; }
  }
  function saveTokens(tokens) {
    fs.mkdirSync(userData(), { recursive: true });
    fs.writeFileSync(tokenPath(), JSON.stringify(tokens), { mode: 0o600 });
  }
  function clearTokens() {
    try { fs.unlinkSync(tokenPath()); } catch (e) { /* уже нет */ }
  }

  function profileState(cfg, id) {
    cfg.profiles = cfg.profiles || {};
    if (!id) return {};
    return cfg.profiles[id] || (cfg.profiles[id] = {});
  }

  function connectedCfg(cfg, tokens) {
    if (cfg.mode === 'folder') return !!cfg.folder;
    if (cfg.mode === 'api') return !!(tokens && tokens.refresh_token);
    return false;
  }

  function status() {
    const cfg = loadCfg();
    const id = (deps.getProfile() || {}).id || '';
    const ps = (cfg.profiles || {})[id] || {};
    const tokens = loadTokens();
    return {
      mode: cfg.mode || '',
      connected: connectedCfg(cfg, tokens),
      folder: cfg.mode === 'folder' ? (cfg.folder || '') : '',
      clientId: cfg.clientId || '',
      hasSecret: !!cfg.clientSecret,
      auto: cfg.auto !== false,
      lastSync: ps.lastSync || '',
      lastError: ps.lastError || '',
      busy,
    };
  }

  function emit(extra) {
    try { deps.send('drive:status', { ...status(), ...(extra || {}) }); } catch (e) { /* окно закрыто */ }
  }

  function safeId(id) {
    const s = String(id || '');
    if (!/^[\w.-]+$/.test(s) || s.includes('..')) throw new Error('Некорректный id профиля');
    return s;
  }

  function readLocal(dir, name) {
    const f = path.join(dir, name);
    if (!fs.existsSync(f)) return null;
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); }
    catch (e) { throw new Error('Не читается локальный файл ' + name); }
  }
  function writeLocal(dir, name, data) {
    const f = path.join(dir, name);
    if (fs.existsSync(f)) { try { fs.copyFileSync(f, f + '.bak'); } catch (e) { /* копия не обязательна */ } }
    if (deps.holdWatch) deps.holdWatch();
    try {
      fs.writeFileSync(f + '.tmp', JSON.stringify(data));
      fs.renameSync(f + '.tmp', f);
    } finally { if (deps.releaseWatch) deps.releaseWatch(); }
  }

  function guessDrive() {
    const home = process.env.USERPROFILE || process.env.HOME || '';
    const cands = ['Google Drive', 'My Drive', 'GoogleDrive', 'Мой диск'].map((n) => path.join(home, n));
    return cands.find((p) => { try { return fs.existsSync(p); } catch (e) { return false; } }) || home || undefined;
  }

  async function pickFolder(win) {
    const r = await deps.dialog.showOpenDialog(win, {
      title: 'Папка внутри Google Диска',
      buttonLabel: 'Выбрать',
      defaultPath: guessDrive(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ...status(), canceled: true };
    const dir = r.filePaths[0];
    const probe = path.join(dir, '.fab-write-test');
    try {
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
    } catch (e) {
      throw new Error('Не удалось записать в выбранную папку');
    }
    const cfg = loadCfg();
    cfg.mode = 'folder';
    cfg.folder = dir;
    saveCfg(cfg);
    emit();
    return status();
  }

  function b64url(buf) {
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function startLoopback() {
    return new Promise((resolve, reject) => {
      const server = http.createServer();
      server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
      server.on('error', reject);
    });
  }

  function waitCode(server, state) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { try { server.close(); } catch (e) {} reject(new Error('Время входа в Google истекло')); }, 180000);
      const page = (res, text) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><meta charset="utf-8"><title>Fab Library</title><p style="font-family:sans-serif;line-height:1.5">' + text + '</p>');
      };
      server.on('request', (req, res) => {
        let u;
        try { u = new URL(req.url, 'http://127.0.0.1'); } catch (e) { page(res, 'Некорректный ответ.'); return; }
        if (u.pathname !== '/' && u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
        const got = u.searchParams.get('state');
        const err = u.searchParams.get('error');
        const code = u.searchParams.get('code');
        if (got !== state) { page(res, 'Не совпало состояние входа. Закройте вкладку и попробуйте снова. / Sign-in state did not match. Close this tab and try again.'); return; }
        clearTimeout(timer);
        if (err) { page(res, 'Вход отменён. Можно закрыть вкладку. / Sign-in was cancelled.'); try { server.close(); } catch (e) {} resolve({ error: err }); return; }
        if (!code) { page(res, 'Нет кода авторизации. Можно закрыть вкладку.'); return; }
        page(res, 'Вход выполнен. Можно закрыть эту вкладку и вернуться в Fab Library. / Signed in. You can close this tab.');
        try { server.close(); } catch (e) {}
        resolve({ code });
      });
    });
  }

  async function tokenRequest(body) {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
      signal: AbortSignal.timeout(30000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (j.error_description || j.error || ('HTTP ' + r.status));
      throw new Error('Google не выдал токен: ' + msg);
    }
    return j;
  }

  async function connectApi(win, input) {
    const clientId = String((input && input.clientId) || '').trim();
    const clientSecret = String((input && input.clientSecret) || '').trim();
    if (!clientId) throw new Error('Нужен Client ID из Google Cloud');
    const cfg = loadCfg();
    cfg.clientId = clientId;
    if (clientSecret) cfg.clientSecret = clientSecret;
    else if (input && input.clientSecret === '') cfg.clientSecret = '';
    saveCfg(cfg);

    const verifier = b64url(crypto.randomBytes(32));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(16));
    const { server, port } = await startLoopback();
    const redirect = 'http://127.0.0.1:' + port;
    const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    auth.searchParams.set('client_id', clientId);
    auth.searchParams.set('redirect_uri', redirect);
    auth.searchParams.set('response_type', 'code');
    auth.searchParams.set('scope', SCOPE);
    auth.searchParams.set('code_challenge', challenge);
    auth.searchParams.set('code_challenge_method', 'S256');
    auth.searchParams.set('access_type', 'offline');
    auth.searchParams.set('prompt', 'consent');
    auth.searchParams.set('state', state);
    deps.progress('Открыл браузер: войдите в аккаунт Google');
    await deps.shell.openExternal(auth.href);
    let got;
    try { got = await waitCode(server, state); }
    catch (e) { try { server.close(); } catch (err) {} throw e; }
    if (!got || got.error || !got.code) throw new Error('Вход в Google отменён');

    const form = { code: got.code, client_id: clientId, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier };
    if (cfg.clientSecret) form.client_secret = cfg.clientSecret;
    const tok = await tokenRequest(form);
    const prev = loadTokens() || {};
    saveTokens({
      refresh_token: tok.refresh_token || prev.refresh_token,
      access_token: tok.access_token,
      expiry: Date.now() + (Number(tok.expires_in) || 3600) * 1000,
    });
    if (!loadTokens().refresh_token) throw new Error('Google не вернул постоянный токен. Войдите ещё раз и подтвердите доступ.');

    const fresh = loadCfg();
    fresh.mode = 'api';
    fresh.folderId = await ensureRoot(await accessToken());
    saveCfg(fresh);
    emit();
    return status();
  }

  function disconnect() {
    const cfg = loadCfg();
    cfg.mode = '';
    cfg.folderId = '';
    saveCfg(cfg);
    clearTokens();
    emit();
    return status();
  }

  function setAuto(v) {
    const cfg = loadCfg();
    cfg.auto = !!v;
    saveCfg(cfg);
    emit();
    return status();
  }

  async function accessToken() {
    const cfg = loadCfg();
    const tokens = loadTokens();
    if (!tokens || !tokens.refresh_token) throw new Error('Сессия Google истекла. Откройте «Диск» и войдите снова.');
    if (tokens.access_token && tokens.expiry > Date.now() + 60000) return tokens.access_token;
    const form = { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: cfg.clientId };
    if (cfg.clientSecret) form.client_secret = cfg.clientSecret;
    const tok = await tokenRequest(form);
    saveTokens({ refresh_token: tokens.refresh_token, access_token: tok.access_token, expiry: Date.now() + (Number(tok.expires_in) || 3600) * 1000 });
    return tok.access_token;
  }

  async function gfetch(url, opts, allowRetry) {
    const token = await accessToken();
    const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts && opts.headers || {}) }, signal: AbortSignal.timeout(120000) });
    if (r.status === 401 && allowRetry !== false) {
      const t = loadTokens() || {};
      t.expiry = 0;
      saveTokens(t);
      return gfetch(url, opts, false);
    }
    if (r.status === 403) throw new Error('Google Диск отказал в доступе. Проверьте, что Drive API включён, а ваш аккаунт добавлен в тестовые пользователи OAuth.');
    return r;
  }

  async function gjson(url, opts) {
    const r = await gfetch(url, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('Google Диск: ' + ((j.error && j.error.message) || r.status));
    return j;
  }

  function qEscape(s) { return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }

  async function findChild(parentId, name, mime) {
    const q = "name='" + qEscape(name) + "' and '" + qEscape(parentId) + "' in parents and trashed=false" + (mime ? " and mimeType='" + mime + "'" : '');
    const j = await gjson('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&fields=files(id,name,mimeType)&pageSize=10');
    return (j.files && j.files[0]) || null;
  }

  async function mkdir(parentId, name) {
    const found = await findChild(parentId, name, 'application/vnd.google-apps.folder');
    if (found) return found.id;
    const j = await gjson('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: parentId ? [parentId] : undefined }),
    });
    return j.id;
  }

  async function ensureRoot(tokenIgnored) {
    const cfg = loadCfg();
    if (cfg.folderId) {
      const r = await gfetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(cfg.folderId) + '?fields=id,trashed');
      if (r.ok) {
        const j = await r.json();
        if (j && j.id && !j.trashed) return j.id;
      }
    }
    const q = "mimeType='application/vnd.google-apps.folder' and name='" + qEscape(DRIVE_FOLDER) + "' and trashed=false";
    const j = await gjson('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&fields=files(id,name)&pageSize=5');
    if (j.files && j.files[0]) return j.files[0].id;
    const created = await gjson('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: DRIVE_FOLDER, mimeType: 'application/vnd.google-apps.folder' }),
    });
    return created.id;
  }

  async function listChildren(parentId) {
    const files = [];
    let page = '';
    do {
      const q = "'" + qEscape(parentId) + "' in parents and trashed=false";
      const url = 'https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&fields=nextPageToken,files(id,name)&pageSize=1000' + (page ? '&pageToken=' + encodeURIComponent(page) : '');
      const j = await gjson(url);
      files.push(...(j.files || []));
      page = j.nextPageToken || '';
    } while (page);
    return files;
  }

  async function apiRemote(profileId) {
    const root = await ensureRoot();
    const cfg = loadCfg();
    if (cfg.folderId !== root) { cfg.folderId = root; saveCfg(cfg); }
    const folderId = await mkdir(root, profileId);
    const byName = new Map((await listChildren(folderId)).map((f) => [f.name, f]));
    return {
      async read(name) {
        const f = byName.get(name);
        if (!f) return null;
        const r = await gfetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(f.id) + '?alt=media');
        if (r.status === 404) return null;
        const text = await r.text();
        if (!r.ok) throw new Error('Google Диск: ошибка чтения ' + name + ' (' + r.status + ')');
        try { return JSON.parse(text); }
        catch (e) { throw new Error('Файл ' + name + ' на Диске повреждён'); }
      },
      async write(name, data) {
        const body = JSON.stringify(data);
        const existing = byName.get(name);
        if (existing) {
          const r = await gfetch('https://www.googleapis.com/upload/drive/v3/files/' + encodeURIComponent(existing.id) + '?uploadType=media', {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body,
          });
          if (!r.ok) throw new Error('Google Диск: не удалось записать ' + name + ' (' + r.status + ')');
        } else {
          const boundary = 'fab' + crypto.randomBytes(8).toString('hex');
          const meta = JSON.stringify({ name, parents: [folderId], mimeType: 'application/json' });
          const payload = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta
            + '\r\n--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' + body + '\r\n--' + boundary + '--';
          const r = await gfetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name', {
            method: 'POST',
            headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
            body: payload,
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error('Google Диск: не удалось создать ' + name);
          byName.set(name, j);
        }
      },
    };
  }

  function folderRemote(profileId) {
    const cfg = loadCfg();
    const dir = path.join(cfg.folder, profileId);
    fs.mkdirSync(dir, { recursive: true });
    return {
      async read(name) {
        const f = path.join(dir, name);
        if (!fs.existsSync(f)) return null;
        try { return JSON.parse(fs.readFileSync(f, 'utf8')); }
        catch (e) { throw new Error('Файл ' + name + ' в папке Диска повреждён'); }
      },
      async write(name, data) {
        const f = path.join(dir, name);
        fs.writeFileSync(f + '.tmp', JSON.stringify(data));
        fs.renameSync(f + '.tmp', f);
      },
      async syncThumbs(localDir) {
        let toLocal = 0, toRemote = 0, n = 0;
        const list = (d) => { try { return fs.readdirSync(d).filter((fn) => /\.(jpg|jpeg|png|webp)$/i.test(fn)); } catch (e) { return []; } };
        for (const sub of ['fab', 'qx']) {
          const a = path.join(localDir, 'thumbs', sub);
          const b = path.join(dir, 'thumbs', sub);
          fs.mkdirSync(a, { recursive: true });
          fs.mkdirSync(b, { recursive: true });
          const A = new Set(list(a));
          const B = new Set(list(b));
          const copy = async (names, from, to, have, mark) => {
            for (const name of names) {
              if (have.has(name)) continue;
              try { fs.copyFileSync(path.join(from, name), path.join(to, name)); mark(); n++; } catch (e) { /* одно превью не блокирует остальные */ }
              if (n % 40 === 0) await new Promise((res) => setImmediate(res));
            }
          };
          await copy(A, a, b, B, () => { toRemote++; });
          await copy(B, b, a, A, () => { toLocal++; });
        }
        return { toLocal, toRemote };
      },
    };
  }

  async function openRemote(profileId) {
    const cfg = loadCfg();
    if (cfg.mode === 'folder') return folderRemote(profileId);
    if (cfg.mode === 'api') return apiRemote(profileId);
    throw new Error('Google Диск не подключён');
  }

  async function reconcile(reason, opts) {
    const cfg0 = loadCfg();
    const tokens = loadTokens();
    if (!connectedCfg(cfg0, tokens)) return { error: 'Google Диск не подключён', ...status() };
    const profile = deps.getProfile();
    if (!profile) return { error: 'Сначала войдите в аккаунт Fab — синхронизация привязана к профилю.', ...status() };
    if (busy || (deps.isCatalogSyncing && deps.isCatalogSyncing())) {
      const only = opts && opts.only;
      if (!queued) queued = { reason, only: only ? new Set(only) : null };
      else if (!only || !queued.only) queued.only = null;
      else for (const n of only) queued.only.add(n);
      return { queued: true, ...status() };
    }
    busy = true;
    emit();
    deps.progress('Google Диск: синхронизация…');
    let changed = false, pulled = false, pushed = false;
    const id = safeId(profile.id);
    try {
      const remote = await openRemote(id);
      const names = (opts && opts.only && opts.only.length) ? opts.only.filter((n) => FILES.includes(n)) : FILES;
      for (const name of names) {
        let local = readLocal(profile.dir, name);
        let rem = await remote.read(name);
        let pair = M.syncPair(local, rem, name);
        if (pair.writeRemote) {
          const again = await remote.read(name);
          if (!M.sameDoc(again, rem)) {
            rem = again;
            pair = M.syncPair(local, rem, name);
          }
          if (pair.writeRemote && pair.doc != null) { await remote.write(name, pair.doc); changed = true; pushed = true; }
        }
        if (pair.writeLocal && pair.doc != null) { writeLocal(profile.dir, name, pair.doc); changed = true; pulled = true; }
      }
      if (!(opts && opts.only) && remote.syncThumbs) {
        deps.progress('Google Диск: превью…');
        const thumbs = await remote.syncThumbs(profile.dir);
        if (thumbs.toLocal) { changed = true; pulled = true; }
        if (thumbs.toRemote) { changed = true; pushed = true; }
      }
      const cfg = loadCfg();
      const ps = profileState(cfg, profile.id);
      ps.lastSync = new Date().toISOString();
      ps.lastError = '';
      saveCfg(cfg);
      if (pulled) deps.send('data:changed', 'drive');
      busy = false;
      emit({ justFinished: true, changed, pulled, pushed, reason: reason || '' });
      return { ok: true, changed, pulled, pushed, ...status() };
    } catch (e) {
      const cfg = loadCfg();
      const ps = profileState(cfg, profile.id);
      ps.lastError = String(e.message || e);
      saveCfg(cfg);
      busy = false;
      emit({ justFinished: true, changed: false, reason: reason || '' });
      return { error: ps.lastError, ...status() };
    } finally {
      if (busy) busy = false;
      if (queued) {
        const q = queued;
        queued = null;
        await reconcile(q.reason || 'queued', q.only ? { only: [...q.only] } : {});
      }
    }
  }

  function schedule(only) {
    const cfg = loadCfg();
    if (cfg.auto === false || !connectedCfg(cfg, loadTokens())) return;
    if (!only) scheduleFull = true;
    else if (!scheduleFull) for (const n of only) scheduleNames.add(n);
    clearTimeout(scheduleTimer);
    scheduleTimer = setTimeout(() => {
      const full = scheduleFull;
      const names = [...scheduleNames];
      scheduleFull = false;
      scheduleNames.clear();
      reconcile('edit', full || !names.length ? {} : { only: names });
    }, 1200);
  }

  return { status, pickFolder, connectApi, disconnect, setAuto, reconcile, schedule, FILES };
}

module.exports = { createDrive, FILES };
