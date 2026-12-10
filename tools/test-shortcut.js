const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const osPath = require('path');
const path = osPath.win32;
const shortcut = require('../shortcut');

test('ярлык из обычной папки ведёт на Запуск.bat и в её каталог', () => {
  const appDir = 'D:\\FabLibrary';
  const exists = (p) => p.endsWith('Запуск.bat') || p.endsWith('electron.exe');
  const plan = shortcut.planLaunch(appDir, { exists, execPath: 'C:\\electron\\electron.exe', isPackaged: false });
  assert.strictEqual(plan.via, 'bat');
  assert.strictEqual(plan.target, path.join(appDir, 'Запуск.bat'));
  assert.strictEqual(plan.cwd, appDir);
  assert.strictEqual(plan.args, '');
  assert.ok(plan.icon.endsWith('electron.exe'));
});

test('собранный exe запускается сам, без bat', () => {
  const plan = shortcut.planLaunch('C:\\app', { isPackaged: true, execPath: 'C:\\dist\\Fab Library.exe', exists: () => false });
  assert.strictEqual(plan.via, 'exe');
  assert.strictEqual(plan.target, 'C:\\dist\\Fab Library.exe');
  assert.strictEqual(plan.cwd, 'C:\\dist');
  assert.strictEqual(plan.args, '');
});

test('если bat нет, ярлык открывает electron . из папки приложения', () => {
  const plan = shortcut.planLaunch('/opt/fab', { execPath: '/usr/bin/electron', exists: () => false });
  assert.strictEqual(plan.via, 'electron');
  assert.strictEqual(plan.args, '.');
  assert.strictEqual(plan.cwd, '/opt/fab');
});

test('ответ запоминается и второй раз вопрос не считается новым', () => {
  const dir = fs.mkdtempSync(osPath.join(os.tmpdir(), 'fab-shortcut-'));
  const file = osPath.join(dir, 'shortcut.json');
  assert.strictEqual(shortcut.readState(file).asked, false);
  shortcut.writeState(file, { asked: true, wanted: false });
  const again = shortcut.readState(file);
  assert.strictEqual(again.asked, true);
  assert.strictEqual(again.wanted, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('создание ярлыка вызывает запись .lnk на bat и не трогает запасной путь, если запись удалась', () => {
  const spec = shortcut.planLaunch('D:\\Fab Library', {
    exists: (p) => p.endsWith('Запуск.bat'),
    execPath: 'D:\\Fab Library\\node_modules\\electron\\dist\\electron.exe',
  });
  let written = null;
  let ps = 0;
  shortcut.createShortcut('C:\\Users\\me\\Desktop\\Fab Library.lnk', spec, {
    writeLink: (lnk, options) => { written = { lnk, options }; return true; },
    powershell: () => { ps++; return true; },
  });
  assert.strictEqual(ps, 0);
  assert.strictEqual(written.options.target, path.join('D:\\Fab Library', 'Запуск.bat'));
  assert.strictEqual(written.options.cwd, 'D:\\Fab Library');
  assert.strictEqual(written.options.appUserModelId, 'local.fablibrary');
});

test('если API ярлыка не сработал, запасной скрипт PowerShell указывает на Запуск.bat', () => {
  const spec = shortcut.planLaunch('D:\\Fab', { exists: (p) => String(p).endsWith('Запуск.bat'), execPath: 'D:\\Fab\\electron.exe' });
  let script = '';
  shortcut.createShortcut('C:\\Desktop\\Fab Library.lnk', spec, {
    writeLink: () => false,
    powershell: (s) => { script = s; return true; },
  });
  assert.match(script, /Запуск\.bat/);
  assert.match(script, /WorkingDirectory/);
  const decoded = Buffer.from(shortcut.encodePowershell(script), 'base64').toString('utf16le');
  assert.ok(decoded.includes('Запуск.bat'));
});
