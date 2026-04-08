import { EventEmitter } from 'events';
import { WebSocket } from 'ws' ;

const BEEPER_BASE_URL = 'http://localhost:23373';

export interface BeeperChat {
  id: string;
  title: string;
  type: 'single' | 'group';
  accountId: string;
  lastActivity: string;
  unreadCount: number;
  preview?: string;
}

export interface BeeperMessage {
  id: string;
  chatId: string;
  accountId: string;
  senderId: string;
  senderName?: string;
  text?: string;
  timestamp: string;
  isSender: boolean;
  type: string;
}

export class BeeperClient extends EventEmitter {
  private token: string;
  private ws: InstanceType<typeof WebSocket> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(token: string) {
    super();
    this.token = token;
  }

  private headers(): Record<string, string> {
    return {
      'Authorization': `Bearer ${this.token}`,
      'Content-Type': 'application/json',
    };
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    // Encode # as %23 in path (prevents fragment parsing) but leave : and other chars raw
    const safePath = path.replace(/#/g, '%23');
    const url = `${BEEPER_BASE_URL}${safePath}`;
    const res = await fetch(url, {
      method,
      headers: this.headers(),
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      throw new Error(`Beeper API ${method} ${path}: ${res.status} ${res.statusText}`);
    }
    return res.json() as Promise<T>;
  }

  /**
   * Test connection to Beeper Desktop API.
   */
  async testConnection(): Promise<{ connected: boolean; platform?: string }> {
    try {
      const info = await this.request<{ platform?: string }>('GET', '/v1/info');
      return { connected: true, platform: info.platform };
    } catch {
      return { connected: false };
    }
  }

  /**
   * List recent chats sorted by last activity.
   */
  async listChats(limit = 20): Promise<BeeperChat[]> {
    const res = await this.request<{ items: any[] }>('GET', `/v1/chats?limit=${limit}`);
    return (res.items || []).map((c: any) => ({
      id: c.id,
      title: c.title || 'Unknown',
      type: c.type,
      accountId: c.accountID,
      lastActivity: c.lastActivity,
      unreadCount: c.unreadCount || 0,
      preview: c.preview?.text || '',
    }));
  }

  /**
   * Get messages from a specific chat.
   */
  async getMessages(chatId: string, limit = 20): Promise<BeeperMessage[]> {
    const res = await this.request<{ items: any[] }>('GET', `/v1/chats/${chatId}/messages?limit=${limit}`);
    return (res.items || []).map((m: any) => ({
      id: m.id,
      chatId: m.chatID,
      accountId: m.accountID,
      senderId: m.senderID,
      senderName: m.senderName,
      text: m.text,
      timestamp: m.timestamp,
      isSender: m.isSender,
      type: m.type,
    }));
  }

  /**
   * Send a text message to a chat.
   */
  async sendMessage(chatId: string, text: string): Promise<{ chatId: string; pendingMessageId: string }> {
    const res = await this.request<{ chatID: string; pendingMessageID: string }>(
      'POST',
      `/v1/chats/${chatId}/messages`,
      { text }
    );
    return { chatId: res.chatID, pendingMessageId: res.pendingMessageID };
  }

  /**
   * Connect to Beeper WebSocket for real-time message events.
   */
  connectWebSocket(): void {
    if (this.ws) {
      this.ws.close();
    }

    try {
      const wsUrl = `ws://localhost:23373/v1/ws`;
      this.ws = new WebSocket(wsUrl, {
        headers: { 'Authorization': `Bearer ${this.token}` },
      });

      this.ws.on('open', () => {
        console.log('PebBeep: [BEEPER] WebSocket connected');
        this.emit('connected');
      });

      this.ws.on('message', (raw: Buffer) => {
        try {
          const data = JSON.parse(raw.toString());
          console.log(`PebBeep: [BEEPER] WS event: type=${data.type || data.event || 'unknown'}`);
          if (data.type === 'message' || data.event === 'new_message') {
            console.log(`PebBeep: [BEEPER] New message: ${data.senderName || 'unknown'} → "${(data.text || '').substring(0, 50)}"`);
            this.emit('newMessage', {
              chatId: data.chatID || data.chatId,
              messageId: data.messageID || data.messageId,
              text: data.text,
              senderName: data.senderName,
              senderID: data.senderID,
              timestamp: data.timestamp,
              isSender: data.isSender || false,
              chatName: data.chatTitle || data.chatName,
            });
          }
        } catch {
          // Ignore malformed messages
        }
      });

      this.ws.on('close', () => {
        this.emit('disconnected');
        this.scheduleReconnect();
      });

      this.ws.on('error', (err: Error) => {
        this.emit('error', err);
      });
    } catch (err) {
      console.error('PebBeep: WebSocket connection failed:', err);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectWebSocket();
    }, 5000);
  }

  disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  updateToken(token: string): void {
    this.token = token;
  }
}
