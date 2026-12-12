import { contextBridge, ipcRenderer } from 'electron';
import { installNimiElectronRuntimeBridge } from '@nimiplatform/kit/shell/electron/preload-cjs';

installNimiElectronRuntimeBridge({ contextBridge, ipcRenderer });

contextBridge.exposeInMainWorld('deerflowSettings', {
  subscribe: (receive: (intent: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, intent: unknown) => receive(intent);
    ipcRenderer.on('deerflow:settings', handler);
    return () => { ipcRenderer.removeListener('deerflow:settings', handler); };
  },
});
