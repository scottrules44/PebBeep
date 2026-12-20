/**
 * PebBeep phone notifications via ntfy (https://ntfy.sh, or self-hosted).
 *
 * PebbleKit JS only runs while the PebBeep watchapp is open, so the desktop
 * pushes a notification to the user's phone as well. The ntfy app shows it
 * and the Pebble app forwards it to the watch like any other notification,
 * which works on iOS without a companion app.
 *
 * ntfy sees whatever is sent, so the amount of detail is the user's choice:
 * full text, sender only, or a bare "New message".
 */
import * as keyStore from './key-store';
import { NotifyDetail, parseTopicUrl, buildNotification } from './ntfy-format';

export type { NotifyDetail };

export interface NotifyConfig {
  enabled: boolean;
  /** Full topic URL, e.g. https://ntfy.sh/my-secret-topic */
  topicUrl: string;
  detail: NotifyDetail;
}

const DEFAULTS: NotifyConfig = { enabled: false, topicUrl: '', detail: 'sender' };

export function getNotifyConfig(): NotifyConfig {
  const saved = keyStore.store.get('phoneNotify' as any) as Partial<NotifyConfig> | undefined;
  return { ...DEFAULTS, ...(saved || {}) };
}

export function saveNotifyConfig(cfg: NotifyConfig): void {
  keyStore.store.set('phoneNotify' as any, {
    enabled: !!cfg.enabled,
    topicUrl: (cfg.topicUrl || '').trim(),
    detail: cfg.detail,
  } as any);
}

// `token` undefined: use the saved one from the keychain.
async function publish(cfg: NotifyConfig, title: string, message: string, tags: string[],
                       tokenOverride?: string): Promise<void> {
  const { server, topic } = parseTopicUrl(cfg.topicUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = tokenOverride !== undefined ? tokenOverride : await keyStore.getNtfyToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  // JSON publishing keeps non-ASCII titles intact (HTTP headers can't).
  const res = await fetch(server, {
    method: 'POST',
    headers,
    body: JSON.stringify({ topic, title, message, tags }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ntfy ${res.status}: ${body.substring(0, 120)}`);
  }
}

/** Push one incoming message. Never throws; returns whether it was sent. */
export async function notifyPhone(msg: {
  sender: string; text: string; chatName: string; service?: string;
}): Promise<boolean> {
  const cfg = getNotifyConfig();
  if (!cfg.enabled || !cfg.topicUrl) return false;
  try {
    const { title, message } = buildNotification(cfg.detail, msg);
    await publish(cfg, title, message, msg.service && cfg.detail === 'full' ? [msg.service] : []);
    console.log('PebBeep: [NOTIFY] Sent phone notification');
    return true;
  } catch (err) {
    console.log(`PebBeep: [NOTIFY] Failed: ${err}`);
    return false;
  }
}

/**
 * Send a test notification with the given (unsaved) settings. A token typed
 * into the form is used as is; leave it undefined to use the saved one.
 * Throws on failure.
 */
export async function sendTestNotification(cfg: NotifyConfig, token?: string): Promise<void> {
  const { title, message } = buildNotification(cfg.detail, {
    sender: 'Alice', chatName: 'Alice', text: 'This is a PebBeep test notification',
  });
  await publish(cfg, title, message, [], token);
}
