'use strict';
/* Gives the screens exactly three things: call the business rules, print, and use files.
 * Nothing else from the computer is reachable from the screens. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('adaptable', {
  call: (method, args) => ipcRenderer.invoke('api', method, args),
  print: (html, opts) => ipcRenderer.invoke('print', html, opts),
  printers: () => ipcRenderer.invoke('printers'),
  savePdf: (html, name, opts) => ipcRenderer.invoke('save-pdf', html, name, opts),
  backupNow: () => ipcRenderer.invoke('backup'),
  restorePick: () => ipcRenderer.invoke('restore-pick'),
  restoreApply: () => ipcRenderer.invoke('restore-apply'),
  openFile: kind => ipcRenderer.invoke('open-file', kind),
  saveFile: (name, base64, opts) => ipcRenderer.invoke('save-file', name, base64, opts),
  phone: action => ipcRenderer.invoke('phone', action),
  anywhere: (action, arg) => ipcRenderer.invoke('anywhere', action, arg),
  hq: (action, arg) => ipcRenderer.invoke('hq', action, arg),
  // A sale made on a phone through Liquid HQ, to print here (main.js shopPrint); the screen says how it went.
  onPhonePrint: fn => ipcRenderer.on('phone-print', (e, job) => fn(job)),
  phonePrintDone: (saleId, result) => ipcRenderer.send('phone-print-done', saleId, result),
  isDesktop: true
});
