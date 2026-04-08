import type {
  RelayInterface,
  PushMessagesResponse,
  PollMessagesResponse,
  DeleteMessageResponse,
  WipeResponse,
} from '@pebbeep/shared';
import type { EncryptedMessage } from '@pebbeep/shared';

export class FirebaseRelay implements RelayInterface {
  private baseUrl: string;
  private authToken: string;

  constructor(baseUrl: string, authToken: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.authToken = authToken;
  }

  private headers(): Record<string, string> {
    return {
      'Authorization': `Bearer ${this.authToken}`,
      'Content-Type': 'application/json',
    };
  }

  async pushMessages(
    messages: Omit<EncryptedMessage, 'id' | 'delivered'>[]
  ): Promise<PushMessagesResponse> {
    const res = await fetch(`${this.baseUrl}/messages`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ messages }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Push failed: ${res.status} ${(err as any).error || res.statusText}`);
    }
    return res.json() as Promise<PushMessagesResponse>;
  }

  async pollMessages(
    since: number,
    limit = 50,
    direction?: 'incoming' | 'outgoing'
  ): Promise<PollMessagesResponse> {
    const params = new URLSearchParams({
      since: String(since),
      limit: String(Math.min(limit, 100)),
    });
    if (direction) params.set('direction', direction);

    const res = await fetch(`${this.baseUrl}/messages?${params}`, {
      method: 'GET',
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`Poll failed: ${res.status} ${res.statusText}`);
    }
    return res.json() as Promise<PollMessagesResponse>;
  }

  async deleteMessage(id: string): Promise<DeleteMessageResponse> {
    const res = await fetch(`${this.baseUrl}/messages/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`Delete failed: ${res.status} ${res.statusText}`);
    }
    return res.json() as Promise<DeleteMessageResponse>;
  }

  async wipeAll(): Promise<WipeResponse> {
    const res = await fetch(`${this.baseUrl}/wipe`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`Wipe failed: ${res.status} ${res.statusText}`);
    }
    return res.json() as Promise<WipeResponse>;
  }

  updateAuthToken(token: string): void {
    this.authToken = token;
  }
}
