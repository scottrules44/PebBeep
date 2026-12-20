import { ipcMain } from 'electron';
import { BeeperClient } from './beeper-client';
import { MessageSync } from './message-sync';
import { FirebaseAuthManager } from './firebase-auth';
import * as keyStore from './key-store';
import type { RelayInterface } from '@pebbeep/shared';
import QRCode from 'qrcode';
import { getNotifyConfig, saveNotifyConfig, sendTestNotification, type NotifyConfig } from './phone-notify';

export function registerIpcHandlers(deps: {
  getBeeper: () => BeeperClient | null;
  getSync: () => MessageSync | null;
  getRelay: () => RelayInterface | null;
  getAuth: () => FirebaseAuthManager | null;
  showSettings: () => void;
  reconnect: () => Promise<void>;
}): void {
  // --- Auto-launch ---
  // An AppImage runs from a temporary mount; launch-at-login has to point at
  // the .AppImage file itself (APPIMAGE), or it breaks after a reboot.
  const autoLaunchPath = process.env.APPIMAGE || undefined;

  ipcMain.handle('get-auto-launch', async () => {
    try {
      const AutoLaunch = require('auto-launch');
      const al = new AutoLaunch({ name: 'PebBeep', path: autoLaunchPath });
      return { enabled: await al.isEnabled() };
    } catch { return { enabled: false }; }
  });

  ipcMain.handle('set-auto-launch', async (_event, enabled: boolean) => {
    try {
      const AutoLaunch = require('auto-launch');
      const al = new AutoLaunch({ name: 'PebBeep', isHidden: true, path: autoLaunchPath });
      if (enabled) await al.enable();
      else await al.disable();
      return { enabled };
    } catch { return { enabled: false }; }
  });

  // --- Status ---
  ipcMain.handle('get-status', async () => {
    const auth = deps.getAuth();
    const sync = deps.getSync();
    return {
      beeper: deps.getBeeper() ? 'connected' : (keyStore.getBeeperToken() ? 'connecting' : 'disconnected'),
      relay: deps.getRelay() ? 'connected' : 'disconnected',
      paired: keyStore.isPaired(),
      hasBeeperToken: !!keyStore.getBeeperToken(),
      publicKey: keyStore.getPublicKey(),
      peerPublicKey: keyStore.getPeerPublicKey(),
      relayMode: keyStore.getRelayMode(),
      signedIn: auth?.isSignedIn() ?? false,
      hasAuthCredentials: keyStore.hasAuthCredentials(),
      uid: auth?.getUid() ?? null,
      sync: sync?.getStatus() ?? { state: 'idle', lastSync: 0 },
    };
  });

  // --- Auth ---
  ipcMain.handle('auth-sign-in', async (_event, email: string, password: string) => {
    const auth = deps.getAuth();
    if (!auth) throw new Error('Firebase not configured');
    const result = await auth.signInWithEmail(email, password);
    keyStore.setUserId(result.uid);
    // Save credentials for auto-sign-in on next launch (password in keychain)
    await keyStore.setAuthCredentials(email, password);
    await deps.reconnect();
    return result;
  });

  ipcMain.handle('auth-sign-up', async (_event, email: string, password: string) => {
    const auth = deps.getAuth();
    if (!auth) throw new Error('Firebase not configured');
    const result = await auth.signUpWithEmail(email, password);
    keyStore.setUserId(result.uid);
    // Save credentials for auto-sign-in on next launch (password in keychain)
    await keyStore.setAuthCredentials(email, password);
    await deps.reconnect();
    return result;
  });

  ipcMain.handle('auth-reset-password', async (_event, email: string) => {
    const auth = deps.getAuth();
    if (!auth) throw new Error('Firebase not configured');
    await auth.resetPassword(email);
    return { sent: true };
  });

  ipcMain.handle('auth-sign-out', async () => {
    const auth = deps.getAuth();
    if (auth) await auth.signOut();
    // Clear saved credentials
    await keyStore.clearAuthCredentials();
    return { signedOut: true };
  });

  // --- Beeper ---
  ipcMain.handle('test-beeper-connection', async (_event, token: string) => {
    const client = new BeeperClient(token);
    const result = await client.testConnection();
    client.disconnect();
    return result;
  });

  ipcMain.handle('save-beeper-token', async (_event, token: string) => {
    await keyStore.setBeeperToken(token);
    await deps.reconnect();
    return { saved: true };
  });

  ipcMain.handle('disconnect-beeper', async () => {
    await keyStore.setBeeperToken('');
    const beeper = deps.getBeeper();
    if (beeper) beeper.disconnect();
    return { disconnected: true };
  });

  // --- Relay ---
  ipcMain.handle('save-relay-config', async (_event, config: {
    mode: 'firebase' | 'postgres';
    url?: string;
    postgresUrl?: string;
  }) => {
    keyStore.setRelayMode(config.mode);
    if (config.url) keyStore.setRelayUrl(config.url);
    if (config.postgresUrl) keyStore.setPostgresUrl(config.postgresUrl);
    await deps.reconnect();
    return { saved: true };
  });

  // --- Pairing ---
  ipcMain.handle('unpair', async () => {
    keyStore.setPeerPublicKey('');
    keyStore.store.set('paired', false);

    // Wipe all messages from relay
    const relay = deps.getRelay();
    if (relay) {
      try {
        const result = await relay.wipeAll();
        console.log('PebBeep: Relay wiped on unpair:', result.messagesDeleted, 'messages deleted');
      } catch (err) {
        console.log('PebBeep: Failed to wipe relay on unpair:', err);
      }
    }

    return { unpaired: true };
  });

  ipcMain.handle('set-peer-public-key', (_event, key: string) => {
    keyStore.setPeerPublicKey(key);
    return { paired: true };
  });

  ipcMain.handle('get-qr-code', async () => {
    const publicKey = keyStore.getPublicKey();
    const relayUrl = keyStore.getRelayUrl();
    const userId = keyStore.getUserId();
    const auth = deps.getAuth();
    const authToken = await auth?.getIdToken();

    const data = JSON.stringify({
      publicKey,
      relayUrl,
      userId,
      authToken: authToken ?? '',
      version: 1,
    });

    return QRCode.toDataURL(data, { width: 256 });
  });

  // --- Phone notifications (ntfy) ---
  ipcMain.handle('get-notify-config', async () => {
    return { ...getNotifyConfig(), hasToken: !!(await keyStore.getNtfyToken()) };
  });

  // token: undefined keeps the saved one, '' clears it
  ipcMain.handle('save-notify-config', async (_event, cfg: NotifyConfig & { token?: string }) => {
    saveNotifyConfig(cfg);
    if (cfg.token !== undefined) await keyStore.setNtfyToken(cfg.token);
    return { saved: true };
  });

  ipcMain.handle('test-notify', async (_event, cfg: NotifyConfig & { token?: string }) => {
    // Tests what's in the form without saving it
    await sendTestNotification(cfg, cfg.token || undefined);
    return { sent: true };
  });

  // --- Sync ---
  ipcMain.handle('force-sync', async () => {
    const sync = deps.getSync();
    if (sync) await sync.syncNow();
    return { synced: true };
  });

  // --- Account ---
  ipcMain.handle('wipe-data', async () => {
    const relay = deps.getRelay();
    if (relay) return relay.wipeAll();
    return { wiped: false, messagesDeleted: 0 };
  });

  ipcMain.handle('save-firebase-config', async (_event, config: {
    apiKey: string;
    authDomain: string;
    projectId: string;
    storageBucket: string;
    messagingSenderId: string;
    appId: string;
  }) => {
    keyStore.store.set('firebaseConfig' as any, config as any);
    return { saved: true, needsRestart: true };
  });
}
