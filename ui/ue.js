// Версии Unreal Engine: разбор строк Fab («5.10», «UE_5_10», «UE 5.6») и сравнение по числам.
// 5.10 новее 5.9 — обычная сортировка строк так не считает.
(function (root) {
  function cmpUe(a, b) {
    const pa = String(a == null ? '' : a).split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b == null ? '' : b).split('.').map((n) => parseInt(n, 10) || 0);
    const n = Math.max(pa.length, pb.length);
    for (let i = 0; i < n; i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  }

  // «UE_5_10» → «5.10», «UE5.6» → «5.6», «5.10.1» → «5.10» (патч к фильтру не нужен).
  function parseUe(v) {
    if (v == null) return null;
    let s = String(v).trim();
    if (!s || /^(none|null|undefined|n\/a|-)$/i.test(s)) return null;
    s = s.replace(/^UE[_\-\s]*/i, '').replace(/_/g, '.');
    const m = s.match(/(\d+)(?:\.(\d+))?/);
    if (!m) return null;
    const major = parseInt(m[1], 10);
    if (!Number.isFinite(major)) return null;
    if (m[2] == null) return String(major);
    return major + '.' + parseInt(m[2], 10);
  }

  function versionsOf(raw) {
    const set = new Set();
    for (const v of raw || []) {
      const p = parseUe(v);
      if (p) set.add(p);
    }
    return [...set].sort(cmpUe);
  }

  const SPEC_KEYS = ['unrealEngineEngineVersions', 'unrealEngineVersions', 'compatibleEngineVersions', 'engineVersions'];

  // seen=false значит, что Fab вообще не прислал поле версий (не путать с пустым списком).
  function fromFormats(formats) {
    const raw = [];
    let seen = false;
    for (const f of formats || []) {
      const specs = f && f.technicalSpecs;
      if (!specs || typeof specs !== 'object') continue;
      for (const k of SPEC_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(specs, k)) continue;
        seen = true;
        if (Array.isArray(specs[k])) raw.push(...specs[k]);
      }
    }
    return { seen, ue: versionsOf(raw) };
  }

  // Плагины и игровые системы без списка версий нельзя считать совместимыми с выбранным движком.
  const GATED = new Set(['tool-and-plugin', 'game-system', 'game-template']);

  function passesUe(it, version, mode) {
    if (!version) return true;
    const want = parseUe(version) || String(version);
    const vers = versionsOf((it && it.ue) || []);
    if (vers.length) {
      if (mode === 'eq') return vers.includes(want);
      return vers.some((v) => cmpUe(v, want) >= 0);
    }
    return !(it && GATED.has(it.lt));
  }

  function collectVersions(items) {
    const raw = [];
    for (const it of items || []) if (it && it.ue) raw.push(...it.ue);
    return versionsOf(raw);
  }

  function latest(items) {
    const all = collectVersions(items);
    return all.length ? all[all.length - 1] : '';
  }

  const api = { cmpUe, parseUe, versionsOf, fromFormats, passesUe, collectVersions, latest, GATED, SPEC_KEYS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.UE = api;
})(typeof window !== 'undefined' ? window : globalThis);
