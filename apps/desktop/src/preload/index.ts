import { contextBridge, type IpcRendererEvent, ipcRenderer } from "electron";
import { INVOKE_CHANNELS, SCAN_EVENT_CHANNEL } from "../shared/channels.ts";
import type { DeadweightApi, ScanUpdate } from "../shared/contract.ts";

const api: DeadweightApi = {
  startScan: () => ipcRenderer.invoke(INVOKE_CHANNELS.startScan),
  onScanEvent(callback) {
    // The page only gets the update: the event would hand it ipcRenderer.
    const listener = (_event: IpcRendererEvent, update: ScanUpdate) =>
      callback(update);
    ipcRenderer.on(SCAN_EVENT_CHANNEL, listener);
    return () => {
      ipcRenderer.off(SCAN_EVENT_CHANNEL, listener);
    };
  },
  trashItems: (scanId, itemIds) =>
    ipcRenderer.invoke(INVOKE_CHANNELS.trashItems, scanId, itemIds),
  revealItem: (scanId, itemId) =>
    ipcRenderer.invoke(INVOKE_CHANNELS.revealItem, scanId, itemId),
  emptyTrash: () => ipcRenderer.invoke(INVOKE_CHANNELS.emptyTrash),
  getDiskUsage: () => ipcRenderer.invoke(INVOKE_CHANNELS.getDiskUsage),
  openPrivacySettings: () =>
    ipcRenderer.invoke(INVOKE_CHANNELS.openPrivacySettings),
  getAppInfo: () => ipcRenderer.invoke(INVOKE_CHANNELS.getAppInfo),
};

contextBridge.exposeInMainWorld("deadweight", api);
