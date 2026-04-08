import { Router } from 'express';
import * as admin from 'firebase-admin';
import { AuthRequest } from './auth-middleware';
import { canStoreMessages, incrementMessageCount, getUserPlan } from './plan-limits';
import { getTTLMs } from './shared';

const db = admin.firestore;

export const relayRouter = Router();

/**
 * POST /messages — Push encrypted messages to relay.
 */
relayRouter.post('/messages', async (req: AuthRequest, res) => {
  const uid = req.uid!;
  const { messages } = req.body;

  if (!Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'messages array required' });
    return;
  }

  if (messages.length > 50) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'Max 50 messages per request' });
    return;
  }

  // Check plan limits
  const check = await canStoreMessages(uid, messages.length);
  if (!check.allowed) {
    res.status(429).json({
      error: 'MESSAGE_LIMIT_REACHED',
      planUsage: { used: check.used, limit: check.limit },
    });
    return;
  }

  const { plan } = await getUserPlan(uid);
  const ttlMs = getTTLMs(plan);
  const batch = db().batch();
  let stored = 0;

  for (const msg of messages) {
    if (!msg.nonce || !msg.ciphertext || !msg.direction || !msg.chatId || !msg.timestamp) {
      continue; // Skip malformed messages
    }

    const ref = db().collection('users').doc(uid).collection('messages').doc();
    batch.set(ref, {
      nonce: msg.nonce,
      ciphertext: msg.ciphertext,
      direction: msg.direction,
      chatId: msg.chatId,
      timestamp: msg.timestamp,
      expiresAt: admin.firestore.Timestamp.fromMillis(msg.timestamp + ttlMs),
      delivered: false,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    stored++;
  }

  if (stored > 0) {
    await batch.commit();
    await incrementMessageCount(uid, stored);
  }

  res.json({
    stored,
    rejected: messages.length - stored,
    planUsage: { used: check.used + stored, limit: check.limit },
  });
});

/**
 * GET /messages — Poll for messages.
 * Query params: since (required), limit (default 50), direction (optional)
 */
relayRouter.get('/messages', async (req: AuthRequest, res) => {
  const uid = req.uid!;
  const since = parseInt(req.query.since as string, 10);
  const limit = Math.min(parseInt(req.query.limit as string, 10) || 50, 100);
  const direction = req.query.direction as string | undefined;

  if (isNaN(since)) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'since parameter required (unix ms)' });
    return;
  }

  let query = db()
    .collection('users')
    .doc(uid)
    .collection('messages')
    .where('delivered', '==', false)
    .where('timestamp', '>', since)
    .orderBy('timestamp', 'asc');

  if (direction) {
    query = query.where('direction', '==', direction);
  }

  const snapshot = await query.limit(limit + 1).get();
  const hasMore = snapshot.docs.length > limit;
  const docs = hasMore ? snapshot.docs.slice(0, limit) : snapshot.docs;

  const messages = docs.map((doc) => {
    const d = doc.data();
    return {
      id: doc.id,
      nonce: d.nonce,
      ciphertext: d.ciphertext,
      direction: d.direction,
      chatId: d.chatId,
      timestamp: d.timestamp,
      expiresAt: d.expiresAt?.toMillis?.() ?? d.expiresAt,
      delivered: d.delivered,
    };
  });

  res.json({ messages, hasMore });
});

/**
 * DELETE /messages/:id — Confirm receipt / delete a message.
 */
relayRouter.delete('/messages/:id', async (req: AuthRequest, res) => {
  const uid = req.uid!;
  const messageId = req.params.id;

  const ref = db().collection('users').doc(uid).collection('messages').doc(messageId);
  const doc = await ref.get();

  if (!doc.exists) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Message not found' });
    return;
  }

  await ref.delete();
  await incrementMessageCount(uid, -1);

  res.json({ deleted: true });
});
