import { app, BrowserWindow } from 'electron';

// Suppress Electron's internal "Render frame was disposed" warnings
// These are harmless — happen when IPC fires before window is fully loaded
for (const stream of [process.stdout, process.stderr]) {
  const origWrite = stream.write.bind(stream);
  stream.write = (chunk: any, ...args: any[]): boolean => {
    if (typeof chunk === 'string' && chunk.includes('Render frame was disposed')) return true;
    return origWrite(chunk, ...args);
  };
}
import path from 'path';
import AutoLaunch from 'auto-launch';
import { BeeperClient } from './beeper-client';
import { MessageSync } from './message-sync';
import { FirebaseRelay } from './relay-firebase';
import { PostgresRelay } from './relay-postgres';
import { FirebaseAuthManager, getFirebaseConfig } from './firebase-auth';
import { PebBeepTray } from './tray';
import { registerIpcHandlers } from './ipc-handlers';
import * as keyStore from './key-store';
import { initializeKeys } from './key-store';
import type { RelayInterface } from '@pebbeep/shared';

let mainWindow: BrowserWindow | null = null;
let handshakePoller: ReturnType<typeof setInterval> | null = null;
let tray: PebBeepTray | null = null;
let beeperClient: BeeperClient | null = null;
let messageSync: MessageSync | null = null;
let relay: RelayInterface | null = null;
let firebaseAuth: FirebaseAuthManager | null = null;
let isQuitting = false;
let rendererReady = false;

/** Safely send IPC to renderer — fully suppresses frame-disposed errors */
function sendToRenderer(channel: string, data: any): void {
  if (!rendererReady) return;
  if (!mainWindow) return;
  try {
    if (mainWindow.isDestroyed()) return;
  } catch { return; }
  try {
    mainWindow.webContents.send(channel, data);
  } catch (e: any) {
    // Suppress "Render frame was disposed" — harmless during window transitions
    if (!String(e).includes('disposed')) {
      console.error('PebBeep: sendToRenderer error:', e);
    }
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 460,
    height: 640,
    show: false,
    resizable: true,
    // macOS: traffic lights over the content. Windows/Linux: keep the native
    // frame but hide Electron's default File/Edit/View menu bar.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : { autoHideMenuBar: true }),
    title: 'PebBeep',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    backgroundColor: '#111118',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Show only after content is fully loaded
  win.once('ready-to-show', () => {
    rendererReady = true;
    win.show();
  });

  win.webContents.on('destroyed', () => {
    rendererReady = false;
  });

  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      win.hide();
    }
  });

  return win;
}

function showSettings(): void {
  if (!mainWindow) {
    mainWindow = createWindow();
  }
  mainWindow.show();
  mainWindow.focus();
}

async function connectBeeper(): Promise<void> {
  const token = keyStore.getBeeperToken();
  if (!token) {
    console.log('PebBeep: No Beeper token — skipping connection');
    return;
  }

  console.log('PebBeep: Connecting to Beeper...');
  beeperClient?.disconnect();
  beeperClient = new BeeperClient(token);

  const test = await beeperClient.testConnection();
  if (!test.connected) {
    console.log('PebBeep: Beeper connection FAILED — is Beeper Desktop running?');
    tray?.setState('error');
    return;
  }

  console.log('PebBeep: Beeper connected! Starting WebSocket...');
  beeperClient.connectWebSocket();
  tray?.setState('connected');
}

async function connectRelay(): Promise<void> {
  const mode = keyStore.getRelayMode();

  if (mode === 'postgres') {
    const url = keyStore.getPostgresUrl();
    if (!url) return;
    const pg = new PostgresRelay(url);
    await pg.migrate();
    relay = pg;
  } else {
    const url = keyStore.getRelayUrl();
    if (!url) return;

    const token = await firebaseAuth?.getIdToken();
    if (!token) {
      console.log('PebBeep: No auth token available for relay');
      return;
    }

    relay = new FirebaseRelay(url, token);

    firebaseAuth?.on('tokenRefreshed', (newToken: string) => {
      if (relay instanceof FirebaseRelay) {
        relay.updateAuthToken(newToken);
      }
    });
  }
}

function startSync(): void {
  if (!beeperClient || !relay) return;

  messageSync?.stop();
  messageSync = new MessageSync(beeperClient, relay, 'free');

  messageSync.on('statusUpdate', (status) => {
    if (status.state === 'error') {
      tray?.setState('error');
    } else if (status.state === 'syncing') {
      tray?.setState('syncing');
    } else {
      tray?.setState('connected');
    }
    sendToRenderer('status-update', status);
  });

  messageSync.start();
}

async function reconnect(): Promise<void> {
  messageSync?.stop();
  try {
    await connectBeeper();
    await connectRelay();
    startSync();

    // Notify renderer of current state so UI updates
    sendToRenderer('beeper-status', {
      connected: beeperClient !== null,
      paired: keyStore.isPaired(),
    });
  } catch (err) {
    console.error('PebBeep: reconnect failed:', err);
  }
}

/**
 * Poll the relay for handshake messages (Pebble pairing).
 * Runs independently — doesn't need Beeper connected.
 */
async function startHandshakePoller(): Promise<void> {
  if (handshakePoller) return; // already running

  // Wait a moment for token to be ready
  await new Promise(r => setTimeout(r, 2000));

  const relayUrl = keyStore.getRelayUrl();
  const token = await firebaseAuth?.getIdToken();
  console.log('PebBeep: Handshake poller - relay:', relayUrl ? 'yes' : 'no', 'token:', token ? 'yes' : 'no');
  if (!relayUrl || !token) {
    console.log('PebBeep: Cannot start handshake poller - missing relay URL or auth token');
    return;
  }

  console.log('PebBeep: Starting handshake poller (every 5s)');

  const poll = async () => {
    try {
      const authToken = await firebaseAuth?.getIdToken();
      if (!authToken) {
        console.log('PebBeep: Handshake poll skipped - no token');
        return;
      }

      const url = `${relayUrl}/messages?since=0&limit=10&direction=outgoing`;
      console.log('PebBeep: Polling for handshake...');
      const res = await fetch(url, {
        headers: { 'Authorization': `Bearer ${authToken}` },
      });
      if (!res.ok) {
        console.log('PebBeep: Handshake poll failed:', res.status);
        return;
      }

      const data = await res.json();
      const msgs = data.messages || [];
      console.log('PebBeep: Handshake poll found', msgs.length, 'messages');
      for (const msg of msgs) {
        console.log('PebBeep:   msg chatId:', msg.chatId, 'direction:', msg.direction);
        if (msg.chatId === '__handshake__') {
          const pebblePublicKey = Buffer.from(msg.ciphertext, 'base64').toString('utf-8');
          if (pebblePublicKey && pebblePublicKey.length > 20) {
            console.log('PebBeep: Handshake detected! Auto-pairing with Pebble');
            keyStore.setPeerPublicKey(pebblePublicKey);

            // Show window and notify renderer
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.show();
              mainWindow.focus();
            }
            sendToRenderer('paired', { pebblePublicKey });
            sendToRenderer('status-update', { state: 'idle', lastSync: Date.now() });

            // Delete handshake message
            await fetch(`${relayUrl}/messages/${encodeURIComponent(msg.id)}`, {
              method: 'DELETE',
              headers: { 'Authorization': `Bearer ${authToken}` },
            });

            // Stop polling — we're paired
            if (handshakePoller) {
              clearInterval(handshakePoller);
              handshakePoller = null;
            }
            console.log('PebBeep: Paired! Stopped handshake poller');
            return;
          }
        }
      }
    } catch (err) {
      // Relay unreachable — keep trying
    }
  };

  // Poll every 5 seconds for handshake
  poll();
  handshakePoller = setInterval(poll, 5000);
}

// Set app name
app.setName('PebBeep');

// Auto-launch at login
const autoLauncher = new AutoLaunch({
  name: 'PebBeep',
  isHidden: true,
});

// One copy only: a second one (e.g. launched at login and then opened by
// hand) would run its own sync and push every message to the relay twice.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showSettings());
}

// Windows groups taskbar entries and notifications by this id
if (process.platform === 'win32') app.setAppUserModelId('com.pebbeep.desktop');

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;

  // Initialize encryption keys on first run
  await initializeKeys();
  try {
    await keyStore.migrateSecretsToKeychain();
  } catch (err) {
    console.error('PebBeep: Could not move secrets to the keychain:', err);
  }
  await keyStore.loadBeeperToken();

  // Initialize Firebase Auth
  const firebaseConfig = getFirebaseConfig();
  firebaseAuth = new FirebaseAuthManager(firebaseConfig);
  firebaseAuth.initialize();

  firebaseAuth.on('signedIn', async ({ uid }: { uid: string }) => {
    console.log('PebBeep: Signed in as', uid);
    keyStore.setUserId(uid);
    sendToRenderer('auth-state-changed', { signedIn: true, uid });

    // Start polling for handshake (Pebble pairing) immediately
    startHandshakePoller();
  });

  firebaseAuth.on('signedOut', () => {
    console.log('PebBeep: Signed out');
    sendToRenderer('auth-state-changed', { signedIn: false });
  });

  firebaseAuth.on('error', (err: any) => {
    console.error('PebBeep: Auth error:', err);
  });

  // Auto-sign-in with saved credentials (password kept in the keychain)
  const saved = await keyStore.getAuthCredentials();
  if (saved) {
    console.log('PebBeep: Auto-signing in');
    try {
      await firebaseAuth.signInWithEmail(saved.email, saved.password);
    } catch (err) {
      console.error('PebBeep: Auto-sign-in failed:', err);
    }
  }

  // Register IPC handlers
  registerIpcHandlers({
    getBeeper: () => beeperClient,
    getSync: () => messageSync,
    getRelay: () => relay,
    getAuth: () => firebaseAuth,
    showSettings,
    reconnect,
  });

  // Create tray
  tray = new PebBeepTray({
    onSettings: showSettings,
    onSyncNow: () => messageSync?.syncNow(),
    onTogglePause: () => {
      if (messageSync) {
        const status = messageSync.getStatus();
        if (status.state === 'idle') {
          messageSync.pause();
          tray?.setState('paused');
        } else {
          messageSync.resume();
          tray?.setState('connected');
        }
      }
    },
  });

  // Show settings window — wait for renderer before connecting
  showSettings();

  // Wait for renderer to be ready before starting sync
  await new Promise<void>((resolve) => {
    if (rendererReady) { resolve(); return; }
    const check = setInterval(() => {
      if (rendererReady) { clearInterval(check); resolve(); }
    }, 100);
    // Timeout after 10 seconds
    setTimeout(() => { clearInterval(check); resolve(); }, 10000);
  });

  // Auto-connect if token exists
  const token = keyStore.getBeeperToken();
  if (token) {
    await reconnect();
  }
});

app.on('window-all-closed', () => {
  // Don't quit — tray app
});

app.on('activate', () => {
  showSettings();
});

app.on('before-quit', () => {
  isQuitting = true;
  messageSync?.stop();
  beeperClient?.disconnect();
  firebaseAuth?.destroy();
  tray?.destroy();
});
