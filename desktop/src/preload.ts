import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('pebbeep', {
  platform: process.platform,

  // Auto-launch
  getAutoLaunch: () => ipcRenderer.invoke('get-auto-launch'),
  setAutoLaunch: (enabled: boolean) => ipcRenderer.invoke('set-auto-launch', enabled),

  // Status
  getStatus: () => ipcRenderer.invoke('get-status'),

  // Auth
  signIn: (email: string, password: string) => ipcRenderer.invoke('auth-sign-in', email, password),
  signUp: (email: string, password: string) => ipcRenderer.invoke('auth-sign-up', email, password),
  resetPassword: (email: string) => ipcRenderer.invoke('auth-reset-password', email),
  signOut: () => ipcRenderer.invoke('auth-sign-out'),

  // Beeper
  testBeeperConnection: (token: string) => ipcRenderer.invoke('test-beeper-connection', token),
  saveBeeperToken: (token: string) => ipcRenderer.invoke('save-beeper-token', token),
  disconnectBeeper: () => ipcRenderer.invoke('disconnect-beeper'),

  // Relay
  saveRelayConfig: (config: {
    mode: 'firebase' | 'postgres';
    url?: string;
    postgresUrl?: string;
  }) => ipcRenderer.invoke('save-relay-config', config),

  // Pairing
  setPeerPublicKey: (key: string) => ipcRenderer.invoke('set-peer-public-key', key),
  unpair: () => ipcRenderer.invoke('unpair'),
  getQrCode: () => ipcRenderer.invoke('get-qr-code'),

  // Phone notifications
  getNotifyConfig: () => ipcRenderer.invoke('get-notify-config'),
  saveNotifyConfig: (config: any) => ipcRenderer.invoke('save-notify-config', config),
  testNotify: (config: any) => ipcRenderer.invoke('test-notify', config),

  // Sync
  forceSync: () => ipcRenderer.invoke('force-sync'),

  // Account
  wipeData: () => ipcRenderer.invoke('wipe-data'),
  saveFirebaseConfig: (config: any) => ipcRenderer.invoke('save-firebase-config', config),

  // Events
  onStatusUpdate: (callback: (status: any) => void) => {
    ipcRenderer.on('status-update', (_event, status) => callback(status));
  },
  onAuthStateChanged: (callback: (state: any) => void) => {
    ipcRenderer.on('auth-state-changed', (_event, state) => callback(state));
  },
  onPaired: (callback: (data: any) => void) => {
    ipcRenderer.on('paired', (_event, data) => callback(data));
  },
  onBeeperStatus: (callback: (data: any) => void) => {
    ipcRenderer.on('beeper-status', (_event, data) => callback(data));
  },
});
