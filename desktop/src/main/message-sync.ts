import { EventEmitter } from 'events';
import { BeeperClient } from './beeper-client';
import { encrypt, decrypt, hashChatId, serializePayload, deserializePayload } from './crypto';
import { pushMessagePin, setTimelineToken, getTimelineToken } from './timeline';
import { getSecretKey, getPeerPublicKey, getSalt, setPeerPublicKey } from './key-store';
import type { RelayInterface } from '@pebbeep/shared';
import { getTTLMs } from '@pebbeep/shared';

interface SyncStatus {
  state: 'idle' | 'syncing' | 'error';
  lastSync: number;
  error?: string;
}

export class MessageSync extends EventEmitter {
  private beeper: BeeperClient;
  private relay: RelayInterface;
  private plan: string;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastPollTimestamp = 0;
  private paused = false;
  private status: SyncStatus = { state: 'idle', lastSync: 0 };

  // Local queue for when relay is unreachable
  private queue: Array<{
    nonce: string;
    ciphertext: string;
    direction: 'incoming' | 'outgoing';
    chatId: string;
    timestamp: number;
    expiresAt: number;
  }> = [];
  private readonly MAX_QUEUE = 100;

  constructor(beeper: BeeperClient, relay: RelayInterface, plan = 'free') {
    super();
    this.beeper = beeper;
    this.relay = relay;
    this.plan = plan;
  }

  /**
   * Start syncing: listen for Beeper messages and poll relay for replies.
   */
  private beeperPollTimer: ReturnType<typeof setInterval> | null = null;
  private lastSeenChats: Map<string, string> = new Map(); // chatId -> lastActivity timestamp
  private processedMessageIds: Set<string> = new Set(); // prevent duplicate relay pushes

  start(): void {
    console.log('PebBeep: [SYNC] Starting message sync');

    // Listen for new messages from Beeper WebSocket (if it sends any)
    this.beeper.on('newMessage', (msg) => {
      console.log(`PebBeep: [SYNC] Beeper WebSocket event: ${msg.senderName || 'unknown'} → "${(msg.text || '').substring(0, 40)}"`);
      this.handleBeeperMessage(msg);
    });

    // Poll Beeper REST API for new messages (more reliable than WebSocket)
    this.pollBeeperChats();
    this.beeperPollTimer = setInterval(() => this.pollBeeperChats(), 10_000);

    // Poll relay every 15 seconds for outgoing replies from watch
    this.pollTimer = setInterval(() => this.pollForReplies(), 15_000);

    // Initial relay poll
    this.pollForReplies();
  }

  /**
   * Poll Beeper REST API for new/updated chats.
   * Detects new messages by comparing last preview text.
   */
  private async pollBeeperChats(): Promise<void> {
    if (this.paused) return;
    try {
      const chats = await this.beeper.listChats(20);
      // Log first chat's activity for debugging
      if (chats.length > 0) {
        const first = chats[0];
        const stored = this.lastSeenChats.get(first.id);
        console.log(`PebBeep: [SYNC] ${chats.length} chats, top: "${first.title}" activity=${first.lastActivity?.substring(0, 25)} stored=${stored?.substring(0, 25) || 'none'} unread=${first.unreadCount}`);
      }
      for (const chat of chats) {
        const lastActivity = this.lastSeenChats.get(chat.id);
        const currentActivity = chat.lastActivity || '';
        const isFirstSeen = lastActivity === undefined;

        // Record current activity
        this.lastSeenChats.set(chat.id, currentActivity);

        // Only relay messages when activity CHANGES (not on first poll)
        if (isFirstSeen) continue;
        if (currentActivity === lastActivity) continue;

        try {
          const messages = await this.beeper.getMessages(chat.id, 1);
          if (messages.length > 0) {
            const msg = messages[0];

            // Skip if already processed
            if (this.processedMessageIds.has(msg.id)) continue;
            this.processedMessageIds.add(msg.id);

            // Keep set bounded
            if (this.processedMessageIds.size > 200) {
              const first = this.processedMessageIds.values().next().value;
              if (first) this.processedMessageIds.delete(first);
            }

            if (msg.text && !msg.isSender) {
              console.log(`PebBeep: [SYNC] New from ${msg.senderName || 'Unknown'} in "${chat.title}": "${msg.text.substring(0, 40)}"`);
              await this.handleBeeperMessage({
                chatId: chat.id,
                text: msg.text,
                senderName: msg.senderName || 'Unknown',
                timestamp: msg.timestamp,
                isSender: false,
                chatName: chat.title,
                accountId: chat.accountId,
              });
            } else if (msg.isSender) {
              console.log(`PebBeep: [SYNC] Own message in "${chat.title}" — skipped`);
            }
          }
        } catch (err) {
          console.log(`PebBeep: [SYNC] Error fetching "${chat.title}": ${err}`);
        }
      }
    } catch (err) {
      console.log(`PebBeep: [SYNC] Beeper poll error: ${err}`);
    }
  }

  stop(): void {
    this.beeper.removeAllListeners('newMessage');
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.beeperPollTimer) {
      clearInterval(this.beeperPollTimer);
      this.beeperPollTimer = null;
    }
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  /**
   * Handle a new incoming message from Beeper.
   * Encrypt and push to relay for the watch to pick up.
   */
  private async handleBeeperMessage(msg: {
    chatId: string;
    text?: string;
    senderName?: string;
    timestamp: string;
    isSender: boolean;
    chatName?: string;
    accountId?: string;
  }): Promise<void> {
    if (this.paused) {
      console.log('PebBeep: [SYNC] Paused — skipping message');
      return;
    }
    if (msg.isSender) {
      console.log('PebBeep: [SYNC] Own message — skipping');
      return;
    }
    if (!msg.text) {
      console.log('PebBeep: [SYNC] Non-text message — skipping');
      return;
    }

    console.log(`PebBeep: [SYNC] New message from ${msg.senderName || 'Unknown'} in ${msg.chatName || msg.chatId}: "${msg.text?.substring(0, 50)}"`);

    try {
      const peerPk = getPeerPublicKey();
      if (!peerPk) {
        console.log('PebBeep: [SYNC] Not paired — cannot encrypt');
        return;
      }

      const sk = await getSecretKey();
      const salt = await getSalt();

      // Detect service from accountId
      const accountId = msg.accountId || '';
      let service = 'unknown';
      if (accountId.startsWith('imessage')) service = 'imessage';
      else if (accountId.startsWith('slackgo') || accountId.startsWith('slack')) service = 'slack';
      else if (accountId.includes('signal')) service = 'signal';
      else if (accountId.includes('whatsapp')) service = 'whatsapp';
      else if (accountId.includes('telegram')) service = 'telegram';
      else if (accountId.includes('instagram') || accountId.includes('ig')) service = 'instagram';
      else if (accountId.includes('messenger') || accountId.includes('facebook') || accountId.includes('fb')) service = 'messenger';
      else if (accountId.includes('discord')) service = 'discord';
      else if (accountId.includes('linkedin')) service = 'linkedin';
      else if (accountId.includes('twitter') || accountId.includes('x.com')) service = 'twitter';
      else if (accountId.includes('googlechat') || accountId.includes('gchat')) service = 'googlechat';
      else if (accountId.includes('gmessages') || accountId.includes('googlemessages')) service = 'gmessages';
      else if (accountId.includes('hungryserv') || accountId.includes('matrix')) service = 'matrix';

      const payload = JSON.stringify({
        chatId: msg.chatId,
        chatName: msg.chatName || 'Unknown',
        sender: msg.senderName || 'Unknown',
        text: msg.text,
        service: service,
        timestamp: Date.parse(msg.timestamp) || Date.now(),
      });

      const box = encrypt(payload, peerPk, sk);
      const hashedChatId = hashChatId(msg.chatId, salt);
      const now = Date.now();

      const encMsg = {
        nonce: box.nonce,
        ciphertext: box.ciphertext,
        direction: 'incoming' as const,
        chatId: hashedChatId,
        timestamp: now,
        expiresAt: now + getTTLMs(this.plan),
      };

      try {
        await this.relay.pushMessages([encMsg]);
        console.log(`PebBeep: [SYNC] Pushed to relay (chatId hash: ${hashedChatId.substring(0, 12)}...)`);

        // Also push a Timeline pin for instant notification
        pushMessagePin({
          sender: msg.senderName || 'Unknown',
          text: msg.text!,
          chatName: msg.chatName || 'Unknown',
          timestamp: Date.now(),
          service: service,
        });

        this.flushQueue();
      } catch (pushErr) {
        console.log(`PebBeep: [SYNC] ✗ Relay push failed: ${pushErr} — queued locally (${this.queue.length + 1} in queue)`);
        if (this.queue.length < this.MAX_QUEUE) {
          this.queue.push(encMsg);
        }
      }

      this.updateStatus('idle');
    } catch (err) {
      console.error('PebBeep: [SYNC] Error handling message:', err);
      this.updateStatus('error', String(err));
    }
  }

  /**
   * Poll relay for outgoing replies (sent from watch).
   * Decrypt and forward to Beeper.
   */
  private async pollForReplies(): Promise<void> {
    if (this.paused) return;

    try {
      this.updateStatus('syncing');

      const result = await this.relay.pollMessages(this.lastPollTimestamp, 50, 'outgoing');
      if (result.messages.length > 0) {
        console.log(`PebBeep: [REPLY] Found ${result.messages.length} outgoing messages in relay`);
      }

      // Check for special messages (handshake, timeline token)
      for (const msg of result.messages) {
        // Timeline token from Pebble
        if (msg.chatId === '__timeline_token__') {
          try {
            const peerPk = getPeerPublicKey();
            const sk = await getSecretKey();
            if (peerPk && sk) {
              const json = decrypt(msg.nonce, msg.ciphertext, peerPk, sk);
              const data = JSON.parse(json);
              if (data.timelineToken) {
                setTimelineToken(data.timelineToken);
                console.log('PebBeep: Timeline token received from Pebble');
              }
            }
          } catch {}
          await this.relay.deleteMessage(msg.id);
          continue;
        }

        if (msg.chatId === '__handshake__') {
          try {
            const pebblePublicKey = Buffer.from(msg.ciphertext, 'base64').toString('utf-8');
            if (pebblePublicKey && pebblePublicKey.length > 20) {
              console.log('PebBeep: Auto-pairing! Received Pebble public key');
              setPeerPublicKey(pebblePublicKey);
              this.emit('paired', { pebblePublicKey });
              await this.relay.deleteMessage(msg.id);
            }
          } catch (err) {
            console.error('PebBeep: Handshake parse error:', err);
          }
          if (msg.timestamp > this.lastPollTimestamp) {
            this.lastPollTimestamp = msg.timestamp;
          }
          continue;
        }
      }

      const peerPk = getPeerPublicKey();
      if (!peerPk) {
        this.updateStatus('idle');
        return;
      }

      const sk = await getSecretKey();

      for (const msg of result.messages) {
        if (msg.chatId === '__handshake__') continue; // already handled

        if (msg.timestamp > this.lastPollTimestamp) {
          this.lastPollTimestamp = msg.timestamp;
        }

        try {
          console.log(`PebBeep: [REPLY] Decrypting outgoing message ${msg.id.substring(0, 8)}...`);
          const json = decrypt(msg.nonce, msg.ciphertext, peerPk, sk);
          const payload = deserializePayload(json);

          console.log(`PebBeep: [REPLY] Reply: to="${payload.chatId.substring(0, 40)}" text="${payload.text}"`);

          // Send via Beeper
          try {
            await this.beeper.sendMessage(payload.chatId, payload.text);
            console.log(`PebBeep: [REPLY] Sent via Beeper!`);
          } catch (sendErr) {
            console.log(`PebBeep: [REPLY] Beeper send failed: ${sendErr}`);
          }

          // Always delete from relay (don't retry forever)
          await this.relay.deleteMessage(msg.id);
        } catch (err) {
          console.log(`PebBeep: [REPLY] Decrypt/send failed: ${err}`);
          // Delete unprocessable messages to avoid retry loops
          try { await this.relay.deleteMessage(msg.id); } catch {}
        }
      }

      this.updateStatus('idle');
    } catch (err) {
      this.updateStatus('error', String(err));
    }
  }

  /**
   * Flush queued messages when relay becomes available.
   */
  private async flushQueue(): Promise<void> {
    if (this.queue.length === 0) return;
    try {
      await this.relay.pushMessages([...this.queue]);
      this.queue = [];
    } catch {
      // Still unreachable, keep queue
    }
  }

  /**
   * Force an immediate sync.
   */
  async syncNow(): Promise<void> {
    await this.pollForReplies();
  }

  private updateStatus(state: SyncStatus['state'], error?: string): void {
    this.status = {
      state,
      lastSync: state === 'idle' ? Date.now() : this.status.lastSync,
      error,
    };
    this.emit('statusUpdate', this.status);
  }

  getStatus(): SyncStatus {
    return { ...this.status };
  }
}
