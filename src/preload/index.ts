import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { CH, type XbpmBridge } from "@shared/bridge";

function listen<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, value: T) => cb(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

/** The only door from the windows to the main process: named calls, no raw IPC and no Node in the page. */
const bridge: XbpmBridge = {
  platform: process.platform,
  getState: () => ipcRenderer.invoke(CH.state),
  onState: (cb) => listen(CH.stateEvent, cb),
  onCapture: (cb) => listen(CH.captureEvent, cb),
  onShowRun: (cb) => listen(CH.showRunEvent, cb),
  listProcesses: () => ipcRenderer.invoke(CH.processes),
  start: (req) => ipcRenderer.invoke(CH.start, req),
  markSeen: (runId) => ipcRenderer.invoke(CH.seen, runId),
  openRun: (runId) => ipcRenderer.invoke(CH.openRun, runId),
  copy: (text) => ipcRenderer.invoke(CH.copy, text),
  pasteBack: (text) => ipcRenderer.invoke(CH.paste, text),
  openPanel: () => ipcRenderer.send(CH.openPanel),
  tryPanel: () => ipcRenderer.send(CH.tryPanel),
  closePanel: () => ipcRenderer.send(CH.closePanel),
  dragStart: () => ipcRenderer.send(CH.dragStart),
  drag: (dx, dy) => ipcRenderer.send(CH.drag, dx, dy),
  dragEnd: () => ipcRenderer.send(CH.dragEnd),
  resize: (dw, dh) => ipcRenderer.send(CH.resize, dw, dh),
  openSettings: () => ipcRenderer.send(CH.openSettings),
  saveSettings: (patch) => ipcRenderer.invoke(CH.saveSettings, patch),
  setShortcut: (accelerator) => ipcRenderer.invoke(CH.setShortcut, accelerator),
  pauseShortcut: (paused) => ipcRenderer.invoke(CH.pauseShortcut, paused),
  signIn: (server) => ipcRenderer.invoke(CH.signIn, server),
  cancelSignIn: () => ipcRenderer.invoke(CH.cancelSignIn),
  signOut: () => ipcRenderer.invoke(CH.signOut),
  bubbleClick: () => ipcRenderer.send(CH.bubbleClick),
  installUpdate: () => ipcRenderer.invoke(CH.installUpdate),
  installUpdateFile: () => ipcRenderer.invoke(CH.installUpdateFile),
  checkUpdate: () => ipcRenderer.invoke(CH.checkUpdate),
  history: () => ipcRenderer.invoke(CH.history),
  historyRemove: (id) => ipcRenderer.invoke(CH.historyRemove, id),
  historyClear: () => ipcRenderer.invoke(CH.historyClear),
  openTasks: (id) => ipcRenderer.send(CH.taskOpen, id),
  onShowTask: (cb) => listen(CH.showTaskEvent, cb),
  takeTaskTarget: () => ipcRenderer.invoke(CH.taskTarget),
  listTasks: () => ipcRenderer.invoke(CH.tasksList),
  getTask: (id) => ipcRenderer.invoke(CH.taskGet, id),
  decideTask: (id, decision) => ipcRenderer.invoke(CH.taskDecide, id, decision),
  claimTask: (id, takeFrom) => ipcRenderer.invoke(CH.taskClaim, id, takeFrom),
  releaseTask: (id) => ipcRenderer.invoke(CH.taskRelease, id),
  renewTask: (id) => ipcRenderer.invoke(CH.taskRenew, id),
  openLink: (url) => ipcRenderer.invoke(CH.openLink, url),
  asset: (src) => ipcRenderer.invoke(CH.asset, src),
  upload: (file) => ipcRenderer.invoke(CH.upload, file),
  pinPanel: (pinned) => ipcRenderer.send(CH.pinPanel, pinned),
  pickFiles: () => ipcRenderer.invoke(CH.pickFiles),
  closeTasks: () => ipcRenderer.send(CH.tasksToPrompt),
  listAgents: (q, offset) => ipcRenderer.invoke(CH.agentsList, q, offset),
  openChat: (agentId, name) => ipcRenderer.send(CH.chatOpen, agentId, name),
  listChats: (query) => ipcRenderer.invoke(CH.chatList, query),
  startChat: (agentId) => ipcRenderer.invoke(CH.chatStart, agentId),
  getChat: (id) => ipcRenderer.invoke(CH.chatGet, id),
  sendChat: (id, text, files) => ipcRenderer.invoke(CH.chatSend, id, text, files),
  cancelChat: (id) => ipcRenderer.invoke(CH.chatCancel, id),
  updateChat: (id, patch) => ipcRenderer.invoke(CH.chatUpdate, id, patch),
  deleteChat: (id) => ipcRenderer.invoke(CH.chatDelete, id),
  watchChat: (chatId, runId) => ipcRenderer.send(CH.chatWatch, chatId, runId),
  onChatEvent: (cb) => listen(CH.chatEvent, cb),
};

contextBridge.exposeInMainWorld("xbpm", bridge);
