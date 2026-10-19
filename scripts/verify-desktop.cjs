const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
app.setPath('userData', path.join(root, 'work', 'desktop-test-profile'));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1320, height: 880, useContentSize: true, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false } });
  await win.loadFile(path.join(root, 'renderer', 'index.html'));
  assert.equal(await win.webContents.executeJavaScript('typeof AudioSegmenter'), 'function');
  await win.webContents.executeJavaScript(`
    document.querySelector('#settingsBtn').click();
    document.querySelector('#localBackend').value = 'hy-mt';
    document.querySelector('#terminology').value = 'rollback=回滚\\nVoiceBridge=语桥';
  `);
  const opened = await win.webContents.executeJavaScript("({classes:document.querySelector('#settingsDrawer').className, saved:document.querySelector('#terminology').value, init:typeof saveSettings})");
  await fs.mkdir(path.join(root, 'work'), { recursive: true });
  await fs.writeFile(path.join(root, 'work', 'desktop-open-check.json'), JSON.stringify(opened));
  assert.match(opened.classes, /open/);
  await win.webContents.executeJavaScript("document.querySelector('#settingsDrawer').getAnimations().forEach(animation => animation.finish())");
  await new Promise(resolve => setTimeout(resolve, 350));
  await fs.mkdir(path.join(root, 'work'), { recursive: true });
  await fs.writeFile(path.join(root, 'work', 'settings-preview.png'), (await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript("document.querySelector('#saveSettingsBtn').click()");
  const saved = await win.webContents.executeJavaScript("JSON.parse(localStorage.getItem('voicebridge-local-settings'))");
  assert.equal(saved.terms.rollback, '回滚');
  await win.reload();
  await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  assert.equal(await win.webContents.executeJavaScript("document.querySelector('#terminology').value.includes('rollback=回滚')"), true);
  await fs.writeFile(path.join(root, 'work', 'desktop-check.json'), JSON.stringify({ok:true, settings:saved}));
  console.log('Desktop settings persistence and script loading passed');
  win.destroy();
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
