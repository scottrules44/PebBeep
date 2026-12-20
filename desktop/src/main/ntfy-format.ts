/**
 * Pure helpers for ntfy phone notifications: no Electron imports, so they
 * can be unit tested with plain Node.
 */
export type NotifyDetail = 'full' | 'sender' | 'generic';

/** Split https://host/base/topic into the server root and the topic name. */
export function parseTopicUrl(topicUrl: string): { server: string; topic: string } {
  const url = new URL(topicUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Topic URL must start with https://');
  }
  const parts = url.pathname.split('/').filter(Boolean);
  const topic = parts.pop();
  if (!topic) throw new Error('Topic URL needs a topic, e.g. https://ntfy.sh/my-topic');
  const base = parts.length ? '/' + parts.join('/') : '';
  return { server: `${url.origin}${base}/`, topic };
}

export function buildNotification(detail: NotifyDetail, msg: {
  sender: string; text: string; chatName: string; service?: string;
}): { title: string; message: string } {
  const chat = msg.chatName && msg.chatName !== msg.sender ? ` (${msg.chatName})` : '';
  switch (detail) {
    case 'full':
      return { title: `${msg.sender}${chat}`, message: msg.text };
    case 'sender':
      return { title: 'PebBeep', message: `New message from ${msg.sender}${chat}` };
    default:
      return { title: 'PebBeep', message: 'New message' };
  }
}
