// Ярлык на рабочем столе Windows.
// Обычный запуск — «Запуск.bat» (он сам ставит Node и Electron и открывает приложение).
// Собранный exe запускается напрямую. Ответ «спрашивали уже» лежит в userData, не в профиле Epic,
// чтобы вопрос был один на установку, ещё до входа в аккаунт.

const fs = require('fs');
const nativePath = require('path');
const path = nativePath.win32;

const LINK_NAME = 'Fab Library.lnk';

function readState(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!j || typeof j !== 'object') throw new Error('empty');
    return { asked: !!j.asked, wanted: !!j.wanted };
  } catch (e) {
    return { asked: false, wanted: false };
  }
}

function writeState(file, state) {
  fs.mkdirSync(nativePath.dirname(file), { recursive: true });
  const body = JSON.stringify({ asked: !!state.asked, wanted: !!state.wanted });
  fs.writeFileSync(file + '.tmp', body);
  fs.renameSync(file + '.tmp', file);
}

// Куда должен вести ярлык. exists подменяется в тестах.
function planLaunch(appDir, opts = {}) {
  const exists = opts.exists || fs.existsSync;
  const execPath = opts.execPath || '';
  if (opts.isPackaged) {
    return { target: execPath, cwd: path.dirname(execPath), args: '', icon: execPath, via: 'exe' };
  }
  const bat = path.join(appDir, 'Запуск.bat');
  const electronExe = path.join(appDir, 'node_modules', 'electron', 'dist', 'electron.exe');
  if (exists(bat)) {
    return { target: bat, cwd: appDir, args: '', icon: exists(electronExe) ? electronExe : execPath, via: 'bat' };
  }
  return { target: execPath, cwd: appDir, args: '.', icon: execPath, via: 'electron' };
}

function psQuote(s) {
  return "'" + String(s == null ? '' : s).replace(/'/g, "''") + "'";
}

// Запасной путь, если API Electron не смог записать .lnk. UTF-16, чтобы имя «Запуск.bat» не сломалось.
function powershellScript(lnk, spec) {
  const icon = (spec.icon || spec.target || '') + ',0';
  return [
    '$ws = New-Object -ComObject WScript.Shell',
    '$sc = $ws.CreateShortcut(' + psQuote(lnk) + ')',
    '$sc.TargetPath = ' + psQuote(spec.target),
    '$sc.WorkingDirectory = ' + psQuote(spec.cwd),
    '$sc.Arguments = ' + psQuote(spec.args || ''),
    '$sc.WindowStyle = 7',
    "$sc.Description = 'Fab Library'",
    '$sc.IconLocation = ' + psQuote(icon),
    '$sc.Save()',
  ].join('\r\n');
}

function encodePowershell(script) {
  return Buffer.from(String(script), 'utf16le').toString('base64');
}

function createShortcut(lnk, spec, deps) {
  const options = {
    target: spec.target,
    cwd: spec.cwd,
    description: 'Fab Library',
    icon: spec.icon || spec.target,
    iconIndex: 0,
    appUserModelId: 'local.fablibrary',
  };
  if (spec.args) options.args = spec.args;
  let ok = false;
  if (deps && deps.writeLink) {
    try { ok = deps.writeLink(lnk, options) === true; } catch (e) { ok = false; }
  }
  if (!ok && deps && deps.powershell) {
    try { ok = deps.powershell(powershellScript(lnk, spec)) === true; } catch (e) { ok = false; }
  }
  if (!ok) throw new Error('Не удалось создать ярлык');
  return true;
}

module.exports = {
  LINK_NAME, readState, writeState, planLaunch, psQuote, powershellScript, encodePowershell, createShortcut,
};
