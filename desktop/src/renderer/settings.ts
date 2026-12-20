declare global {
  interface Window {
    pebbeep: {
      platform: string;
      getStatus: () => Promise<any>;
      signIn: (email: string, password: string) => Promise<{ uid: string }>;
      signUp: (email: string, password: string) => Promise<{ uid: string }>;
      resetPassword: (email: string) => Promise<{ sent: boolean }>;
      signOut: () => Promise<{ signedOut: boolean }>;
      testBeeperConnection: (token: string) => Promise<{ connected: boolean; platform?: string }>;
      saveBeeperToken: (token: string) => Promise<{ saved: boolean }>;
      disconnectBeeper: () => Promise<{ disconnected: boolean }>;
      saveRelayConfig: (config: any) => Promise<{ saved: boolean }>;
      setPeerPublicKey: (key: string) => Promise<{ paired: boolean }>;
      getQrCode: () => Promise<string>;
      forceSync: () => Promise<{ synced: boolean }>;
      wipeData: () => Promise<{ wiped: boolean; messagesDeleted: number }>;
      unpair: () => Promise<{ unpaired: boolean }>;
      getNotifyConfig: () => Promise<{ enabled: boolean; topicUrl: string; detail: string; hasToken: boolean }>;
      saveNotifyConfig: (config: any) => Promise<{ saved: boolean }>;
      testNotify: (config: any) => Promise<{ sent: boolean }>;
      onStatusUpdate: (callback: (status: any) => void) => void;
      onAuthStateChanged: (callback: (state: any) => void) => void;
      onPaired: (callback: (data: any) => void) => void;
      onBeeperStatus: (callback: (data: any) => void) => void;
    };
  }
}

// The top drag strip leaves room for the macOS window buttons; Windows and
// Linux have a native title bar instead.
document.body.classList.add(`platform-${window.pebbeep.platform}`);

// --- Helpers ---
const $ = (id: string) => document.getElementById(id)!;
const setStatus = (id: string, msg: string, type: 'success' | 'error' | '' = '') => {
  const el = $(id);
  el.textContent = msg;
  el.className = 'status-msg' + (type ? ' ' + type : '');
};

// --- Tabs ---
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    tab.classList.add('active');
    $(`tab-${(tab as HTMLElement).dataset.tab}`)!.classList.add('active');
  });
});

// --- Auth ---
function showAuth(signedIn: boolean, uid?: string) {
  $('auth-signed-out').style.display = signedIn ? 'none' : 'block';
  $('auth-signed-in').style.display = signedIn ? 'block' : 'none';
  if (signedIn) {
    $('auth-uid-display').textContent = uid ? `Signed in (${uid.substring(0, 8)}...)` : 'Signed in';
    $('auth-check').classList.add('done');
  } else {
    $('auth-check').classList.remove('done');
  }
}

$('auth-signin').addEventListener('click', async () => {
  const email = ($('auth-email') as HTMLInputElement).value;
  const pw = ($('auth-password') as HTMLInputElement).value;
  if (!email || !pw) { setStatus('auth-status', 'Enter email and password', 'error'); return; }
  setStatus('auth-status', 'Signing in...');
  try {
    const r = await window.pebbeep.signIn(email, pw);
    showAuth(true, r.uid);
    setStatus('auth-status', '');
  } catch (e: any) { setStatus('auth-status', e.message || 'Sign in failed', 'error'); }
});

$('auth-signup').addEventListener('click', async () => {
  const email = ($('auth-email') as HTMLInputElement).value;
  const pw = ($('auth-password') as HTMLInputElement).value;
  if (!email || !pw) { setStatus('auth-status', 'Enter email and password', 'error'); return; }
  if (pw.length < 6) { setStatus('auth-status', 'Password must be 6+ characters', 'error'); return; }
  setStatus('auth-status', 'Creating account...');
  try {
    const r = await window.pebbeep.signUp(email, pw);
    showAuth(true, r.uid);
    setStatus('auth-status', '');
  } catch (e: any) { setStatus('auth-status', e.message || 'Sign up failed', 'error'); }
});

$('auth-forgot').addEventListener('click', async (e) => {
  e.preventDefault();
  const email = ($('auth-email') as HTMLInputElement).value;
  if (!email) { setStatus('auth-status', 'Enter your email first', 'error'); return; }
  setStatus('auth-status', 'Sending reset email...');
  try {
    await window.pebbeep.resetPassword(email);
    setStatus('auth-status', 'Reset email sent! Check your inbox.', 'success');
  } catch (e: any) { setStatus('auth-status', e.message || 'Failed to send reset email', 'error'); }
});

$('auth-signout').addEventListener('click', async () => {
  await window.pebbeep.signOut();
  showAuth(false);
  setStatus('auth-status', '');
});

// --- Beeper ---
function showBeeperConnected(connected: boolean, platform?: string) {
  $('beeper-setup').style.display = connected ? 'none' : 'block';
  $('beeper-connected').style.display = connected ? 'block' : 'none';
  if (connected) {
    $('beeper-check').classList.add('done');
    $('beeper-platform').textContent = platform ? `Connected to Beeper (${platform})` : 'Connected to Beeper Desktop';
  } else {
    $('beeper-check').classList.remove('done');
  }
}

$('test-beeper').addEventListener('click', async () => {
  const token = ($('beeper-token') as HTMLInputElement).value;
  if (!token) { setStatus('beeper-status', 'Enter a token', 'error'); return; }
  setStatus('beeper-status', 'Testing connection...');
  try {
    const r = await window.pebbeep.testBeeperConnection(token);
    if (r.connected) {
      setStatus('beeper-status', `Connection OK! (${r.platform || 'Beeper Desktop'})`, 'success');
    } else {
      setStatus('beeper-status', 'Cannot connect — is Beeper Desktop running with API enabled?', 'error');
    }
  } catch (e: any) {
    setStatus('beeper-status', 'Cannot connect — is Beeper Desktop running?', 'error');
  }
});

$('save-beeper').addEventListener('click', async () => {
  const token = ($('beeper-token') as HTMLInputElement).value;
  if (!token) { setStatus('beeper-status', 'Enter a token', 'error'); return; }
  setStatus('beeper-status', 'Connecting...');
  try {
    const test = await window.pebbeep.testBeeperConnection(token);
    if (!test.connected) {
      setStatus('beeper-status', 'Cannot connect — is Beeper Desktop running with API enabled?', 'error');
      return;
    }
    await window.pebbeep.saveBeeperToken(token);
    showBeeperConnected(true, test.platform);
    setStatus('beeper-status', '');
  } catch (e: any) {
    setStatus('beeper-status', e.message || 'Connection failed', 'error');
  }
});

$('beeper-disconnect').addEventListener('click', async () => {
  await window.pebbeep.disconnectBeeper();
  showBeeperConnected(false);
});

// --- Relay ---
document.querySelectorAll('input[name="relay-mode"]').forEach(r => {
  r.addEventListener('change', () => {
    $('postgres-config').style.display = (r as HTMLInputElement).value === 'postgres' ? 'block' : 'none';
  });
});

$('save-relay').addEventListener('click', async () => {
  const mode = (document.querySelector('input[name="relay-mode"]:checked') as HTMLInputElement).value;
  const config: any = { mode };
  if (mode === 'postgres') {
    config.postgresUrl = ($('postgres-url') as HTMLInputElement).value;
  }
  await window.pebbeep.saveRelayConfig(config);
  setStatus('relay-status', 'Saved!', 'success');
  $('relay-check').classList.add('done');
});

// --- Pairing ---
function showPaired(paired: boolean, publicKey?: string) {
  $('pairing-done').style.display = paired ? 'block' : 'none';
  $('pairing-setup').style.display = paired ? 'none' : 'block';
}

$('unpair-btn').addEventListener('click', async () => {
  if (!confirm('Unpair your Pebble watch? This clears all messages and encryption keys.')) return;
  await window.pebbeep.unpair();
  showPaired(false);
});

$('gen-qr').addEventListener('click', async () => {
  const c = $('qr-container');
  c.innerHTML = '<p class="hint">Generating...</p>';
  try {
    const url = await window.pebbeep.getQrCode();
    c.innerHTML = `<img src="${url}" width="200" height="200">`;
  } catch { c.innerHTML = '<p class="hint">Sign in first</p>'; }
});

// --- Auto-launch ---
$('auto-launch-toggle').addEventListener('change', async () => {
  const enabled = ($('auto-launch-toggle') as HTMLInputElement).checked;
  await (window as any).pebbeep.setAutoLaunch(enabled);
});

// --- Account ---
$('wipe-data').addEventListener('click', async () => {
  if (!confirm('Delete all messages from relay? This cannot be undone.')) return;
  const r = await window.pebbeep.wipeData();
  alert(`Deleted ${r.messagesDeleted} messages.`);
});

// --- Phone notifications (ntfy) ---
function readNotifyForm() {
  const token = ($('notify-token') as HTMLInputElement).value;
  return {
    enabled: ($('notify-enabled') as HTMLInputElement).checked,
    topicUrl: ($('notify-url') as HTMLInputElement).value.trim(),
    detail: ($('notify-detail') as HTMLSelectElement).value,
    // Blank keeps the saved token
    token: token ? token : undefined,
  };
}

async function loadNotifyForm() {
  try {
    const c = await window.pebbeep.getNotifyConfig();
    ($('notify-enabled') as HTMLInputElement).checked = c.enabled;
    ($('notify-url') as HTMLInputElement).value = c.topicUrl;
    ($('notify-detail') as HTMLSelectElement).value = c.detail;
    ($('notify-token') as HTMLInputElement).placeholder =
      c.hasToken ? 'Access token saved (type to replace)' : 'Access token (optional)';
    $('notify-check').classList.toggle('done', c.enabled && !!c.topicUrl);
  } catch {}
}

$('notify-test').addEventListener('click', async () => {
  const cfg = readNotifyForm();
  if (!cfg.topicUrl) { setStatus('notify-status', 'Enter your ntfy topic URL', 'error'); return; }
  setStatus('notify-status', 'Sending...');
  try {
    await window.pebbeep.testNotify(cfg);
    setStatus('notify-status', 'Sent! Check your phone and watch.', 'success');
  } catch (e: any) { setStatus('notify-status', e.message || 'Test failed', 'error'); }
});

$('notify-save').addEventListener('click', async () => {
  const cfg = readNotifyForm();
  if (cfg.enabled && !cfg.topicUrl) { setStatus('notify-status', 'Enter your ntfy topic URL', 'error'); return; }
  try {
    await window.pebbeep.saveNotifyConfig(cfg);
    ($('notify-token') as HTMLInputElement).value = '';
    await loadNotifyForm();
    setStatus('notify-status', 'Saved', 'success');
  } catch (e: any) { setStatus('notify-status', e.message || 'Save failed', 'error'); }
});

// --- Init ---
async function init() {
  loadNotifyForm();
  try {
    const s = await window.pebbeep.getStatus();
    $('public-key').textContent = s.publicKey || 'Not generated';

    // Auth: show signed in if already authenticated or has saved credentials
    if (s.signedIn) {
      showAuth(true, s.uid);
    } else if (s.hasAuthCredentials) {
      showAuth(true, '(signing in...)');
    }

    // Beeper: show connected if connected or has saved token (will auto-connect)
    if (s.beeper === 'connected' || s.hasBeeperToken) {
      showBeeperConnected(true, s.beeper === 'connected' ? undefined : 'Connecting...');
    }

    // Relay
    if (s.relay === 'connected') $('relay-check').classList.add('done');

    // Pairing: show paired if keys exist
    if (s.paired && s.peerPublicKey) {
      showPaired(true);
    }

    // Load auto-launch state
    try {
      const al = await (window as any).pebbeep.getAutoLaunch();
      ($('auto-launch-toggle') as HTMLInputElement).checked = al.enabled;
    } catch {}

    // Auto-generate QR if signed in and not paired
    if (s.signedIn && !s.paired) {
      try {
        const url = await window.pebbeep.getQrCode();
        $('qr-container').innerHTML = `<img src="${url}" width="200" height="200">`;
      } catch {}
    }

    updateBadge(s);
  } catch { /* app still loading */ }
}

function updateBadge(s: any) {
  const b = $('status-badge');
  if (s.paired && s.beeper === 'connected' && s.signedIn) {
    b.textContent = 'Connected'; b.className = 'badge badge-ok';
  } else if (s.signedIn) {
    b.textContent = 'Setup'; b.className = 'badge badge-warn';
  } else {
    b.textContent = 'Offline'; b.className = 'badge';
  }
}

init();

window.pebbeep.onStatusUpdate((s) => {
  const b = $('status-badge');
  if (s.state === 'idle') { b.textContent = 'Connected'; b.className = 'badge badge-ok'; }
  else if (s.state === 'syncing') { b.textContent = 'Syncing'; b.className = 'badge badge-sync'; }
  else if (s.state === 'error') { b.textContent = 'Error'; b.className = 'badge badge-err'; }
  if (s.lastSync) $('sync-info').textContent = `Last sync: ${new Date(s.lastSync).toLocaleTimeString()}`;
});

window.pebbeep.onAuthStateChanged((s) => showAuth(s.signedIn, s.uid));

window.pebbeep.onPaired(() => {
  showPaired(true);
  const b = $('status-badge');
  b.textContent = 'Paired';
  b.className = 'badge badge-ok';
});

window.pebbeep.onBeeperStatus((data: any) => {
  if (data.connected) showBeeperConnected(true);
  if (data.paired) showPaired(true);
  // Re-run badge update
  window.pebbeep.getStatus().then(updateBadge).catch(() => {});
});

export {};
