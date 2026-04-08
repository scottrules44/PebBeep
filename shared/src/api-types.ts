import { EncryptedMessage } from './message-schema';

// POST /messages
export interface PushMessagesRequest {
  messages: Omit<EncryptedMessage, 'id' | 'delivered'>[];
}

export interface PushMessagesResponse {
  stored: number;
  rejected: number;
  planUsage: {
    used: number;
    limit: number;
  };
}

// GET /messages
export interface PollMessagesQuery {
  since: number;       // unix ms
  limit?: number;      // default 50, max 100
  direction?: 'incoming' | 'outgoing';
}

export interface PollMessagesResponse {
  messages: EncryptedMessage[];
  hasMore: boolean;
}

// DELETE /messages/:id
export interface DeleteMessageResponse {
  deleted: boolean;
}

// GET /account
export interface AccountResponse {
  plan: string;
  usage: {
    messagesStored: number;
    messageLimit: number;
    ttlDays: number;
  };
  byod: boolean;
  createdAt: string;
}

// POST /wipe
export interface WipeResponse {
  wiped: boolean;
  messagesDeleted: number;
}

// Relay interface — implemented by both Firebase and Postgres clients
export interface RelayInterface {
  pushMessages(messages: Omit<EncryptedMessage, 'id' | 'delivered'>[]): Promise<PushMessagesResponse>;
  pollMessages(since: number, limit?: number, direction?: 'incoming' | 'outgoing'): Promise<PollMessagesResponse>;
  deleteMessage(id: string): Promise<DeleteMessageResponse>;
  wipeAll(): Promise<WipeResponse>;
}
