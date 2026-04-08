import * as admin from 'firebase-admin';
import { PLAN_TIERS } from './shared';

const db = admin.firestore;

/**
 * Get the user's plan and current usage.
 */
export async function getUserPlan(uid: string): Promise<{
  plan: string;
  messageCount: number;
  maxMessages: number;
  ttlDays: number;
}> {
  const userDoc = await db().collection('users').doc(uid).get();
  const data = userDoc.data();

  const plan = data?.plan || 'free';
  const limits = PLAN_TIERS[plan] || PLAN_TIERS.free;

  return {
    plan,
    messageCount: data?.messageCount || 0,
    maxMessages: limits.maxMessages,
    ttlDays: limits.ttlDays,
  };
}

/**
 * Check if the user can store more messages.
 */
export async function canStoreMessages(uid: string, count: number): Promise<{
  allowed: boolean;
  used: number;
  limit: number;
}> {
  const { messageCount, maxMessages } = await getUserPlan(uid);
  return {
    allowed: messageCount + count <= maxMessages,
    used: messageCount,
    limit: maxMessages,
  };
}

/**
 * Increment the message counter for a user.
 */
export async function incrementMessageCount(uid: string, delta: number): Promise<void> {
  await db().collection('users').doc(uid).set(
    { messageCount: admin.firestore.FieldValue.increment(delta) },
    { merge: true }
  );
}

/**
 * Ensure user document exists with defaults.
 */
export async function ensureUser(uid: string): Promise<void> {
  const ref = db().collection('users').doc(uid);
  const doc = await ref.get();
  if (!doc.exists) {
    await ref.set({
      plan: 'free',
      messageCount: 0,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  }
}
