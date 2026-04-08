import { Pool } from 'pg';
import { randomUUID } from 'crypto';
import type {
  RelayInterface,
  PushMessagesResponse,
  PollMessagesResponse,
  DeleteMessageResponse,
  WipeResponse,
} from '@pebbeep/shared';
import type { EncryptedMessage } from '@pebbeep/shared';

const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS pebbeep_messages (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nonce       TEXT NOT NULL,
    ciphertext  TEXT NOT NULL,
    direction   VARCHAR(10) NOT NULL CHECK (direction IN ('incoming', 'outgoing')),
    chat_id     TEXT NOT NULL,
    timestamp   BIGINT NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    delivered   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pebbeep_poll
    ON pebbeep_messages (delivered, timestamp)
    WHERE delivered = FALSE;

CREATE INDEX IF NOT EXISTS idx_pebbeep_cleanup
    ON pebbeep_messages (expires_at);
`;

export class PostgresRelay implements RelayInterface {
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 5,
      ssl: connectionString.includes('sslmode=require') ? { rejectUnauthorized: false } : undefined,
    });
  }

  /**
   * Run the migration to create the messages table.
   */
  async migrate(): Promise<void> {
    await this.pool.query(MIGRATION_SQL);
  }

  /**
   * Test the database connection.
   */
  async testConnection(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async pushMessages(
    messages: Omit<EncryptedMessage, 'id' | 'delivered'>[]
  ): Promise<PushMessagesResponse> {
    let stored = 0;
    for (const msg of messages) {
      await this.pool.query(
        `INSERT INTO pebbeep_messages (id, nonce, ciphertext, direction, chat_id, timestamp, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0))`,
        [randomUUID(), msg.nonce, msg.ciphertext, msg.direction, msg.chatId, msg.timestamp, msg.expiresAt]
      );
      stored++;
    }

    const countRes = await this.pool.query('SELECT COUNT(*) as count FROM pebbeep_messages');
    const used = parseInt(countRes.rows[0].count, 10);

    return {
      stored,
      rejected: 0,
      planUsage: { used, limit: -1 }, // unlimited for BYOD
    };
  }

  async pollMessages(
    since: number,
    limit = 50,
    direction?: 'incoming' | 'outgoing'
  ): Promise<PollMessagesResponse> {
    let query = `SELECT * FROM pebbeep_messages WHERE delivered = FALSE AND timestamp > $1`;
    const params: any[] = [since];

    if (direction) {
      query += ` AND direction = $${params.length + 1}`;
      params.push(direction);
    }

    query += ` ORDER BY timestamp ASC LIMIT $${params.length + 1}`;
    params.push(Math.min(limit, 100));

    const res = await this.pool.query(query, params);

    const messages: EncryptedMessage[] = res.rows.map((r: any) => ({
      id: r.id,
      nonce: r.nonce,
      ciphertext: r.ciphertext,
      direction: r.direction,
      chatId: r.chat_id,
      timestamp: Number(r.timestamp),
      expiresAt: new Date(r.expires_at).getTime(),
      delivered: r.delivered,
    }));

    return { messages, hasMore: res.rows.length === limit };
  }

  async deleteMessage(id: string): Promise<DeleteMessageResponse> {
    const res = await this.pool.query(
      'DELETE FROM pebbeep_messages WHERE id = $1',
      [id]
    );
    return { deleted: (res.rowCount ?? 0) > 0 };
  }

  async wipeAll(): Promise<WipeResponse> {
    const res = await this.pool.query('DELETE FROM pebbeep_messages');
    return { wiped: true, messagesDeleted: res.rowCount ?? 0 };
  }

  /**
   * Clean up expired messages.
   */
  async cleanupExpired(): Promise<number> {
    const res = await this.pool.query(
      'DELETE FROM pebbeep_messages WHERE expires_at < NOW()'
    );
    return res.rowCount ?? 0;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
