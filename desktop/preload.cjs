'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('migoDesktop',{
 restoreBackup:()=>ipcRenderer.invoke('migo:restore'),
 status:()=>ipcRenderer.invoke('migo:status'),
 direct:()=>ipcRenderer.invoke('migo:direct'),
 saveModelConnection:input=>ipcRenderer.invoke('migo:model-connection',input),
 saveModelReasoning:selection=>ipcRenderer.invoke('migo:model-reasoning',selection),
 checkCodex:()=>ipcRenderer.invoke('migo:codex-check'),
 selectWorkbook:()=>ipcRenderer.invoke('migo:workbook'),
 openResults:()=>ipcRenderer.invoke('migo:results'),
 openLogs:()=>ipcRenderer.invoke('migo:logs'),
 minimize:()=>ipcRenderer.send('migo:minimize'),
 maximize:()=>ipcRenderer.send('migo:maximize'),
 close:()=>ipcRenderer.send('migo:close')
});
