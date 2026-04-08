/**
 * PebBeep Timeline Pin Pusher
 *
 * Pushes timeline pins to the Pebble watch when new messages arrive.
 * Requires the user's timeline token (obtained from PebbleKit JS).
 */

const TIMELINE_API = 'https://timeline-api.getpebble.com/v1/user/pins';

let timelineToken: string | null = null;

/**
 * Set the timeline token (received from Pebble via relay handshake).
 */
export function setTimelineToken(token: string): void {
  timelineToken = token;
  console.log('PebBeep: [TIMELINE] Token set:', token.substring(0, 16) + '...');
}

/**
 * Get the current timeline token.
 */
export function getTimelineToken(): string | null {
  return timelineToken;
}

/**
 * Push a message notification as a timeline pin.
 */
export async function pushMessagePin(opts: {
  sender: string;
  text: string;
  chatName: string;
  timestamp: number;
  service?: string;
}): Promise<boolean> {
  if (!timelineToken) {
    console.log('PebBeep: [TIMELINE] No token — cannot push pin');
    return false;
  }

  const pinId = `pebbeep-msg-${opts.timestamp}`;
  const pinTime = new Date(opts.timestamp).toISOString();

  const pin = {
    id: pinId,
    time: pinTime,
    layout: {
      type: 'genericPin',
      title: opts.sender,
      subtitle: opts.service ? `[${opts.service}] ${opts.chatName}` : opts.chatName,
      body: opts.text,
      tinyIcon: 'system://images/NOTIFICATION_GENERIC',
      primaryColor: '#6366F1',
      backgroundColor: '#FFFFFF',
    },
    createNotification: {
      layout: {
        type: 'genericNotification',
        title: opts.sender,
        subtitle: opts.service ? `[${opts.service}] ${opts.chatName}` : opts.chatName,
        body: opts.text,
        tinyIcon: 'system://images/NOTIFICATION_GENERIC',
      },
    },
    actions: [
      {
        title: 'Open in PebBeep',
        type: 'openWatchApp',
        launchCode: 1,
      },
    ],
  };

  try {
    const res = await fetch(`${TIMELINE_API}/${pinId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Token': timelineToken,
      },
      body: JSON.stringify(pin),
    });

    if (res.ok) {
      console.log(`PebBeep: [TIMELINE] Pin pushed: "${opts.sender}: ${opts.text.substring(0, 30)}"`);
      return true;
    } else {
      const body = await res.text();
      console.log(`PebBeep: [TIMELINE] Pin push failed: ${res.status} ${body.substring(0, 100)}`);
      return false;
    }
  } catch (err) {
    console.log(`PebBeep: [TIMELINE] Pin push error: ${err}`);
    return false;
  }
}
