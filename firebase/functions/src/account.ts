import { Router } from 'express';
import * as admin from 'firebase-admin';
import { AuthRequest } from './auth-middleware';
import { getUserPlan, ensureUser } from './plan-limits';

const db = admin.firestore;

export const accountRouter = Router();

/**
 * GET /account — Get user's plan and usage info.
 */
accountRouter.get('/account', async (req: AuthRequest, res) => {
  const uid = req.uid!;
  await ensureUser(uid);

  const plan = await getUserPlan(uid);
  const userDoc = await db().collection('users').doc(uid).get();
  const data = userDoc.data()!;

  res.json({
    plan: plan.plan,
    usage: {
      messagesStored: plan.messageCount,
      messageLimit: plan.maxMessages,
      ttlDays: plan.ttlDays,
    },
    byod: !!data.byodEnabled,
    createdAt: data.createdAt?.toDate?.()?.toISOString() ?? null,
  });
});

/**
 * POST /wipe — Delete all messages for the user.
 */
accountRouter.post('/wipe', async (req: AuthRequest, res) => {
  const uid = req.uid!;

  const messagesRef = db().collection('users').doc(uid).collection('messages');
  let deleted = 0;

  // Batch delete (Firestore limit: 500 per batch)
  while (true) {
    const snapshot = await messagesRef.limit(500).get();
    if (snapshot.empty) break;

    const batch = db().batch();
    for (const doc of snapshot.docs) {
      batch.delete(doc.ref);
    }
    await batch.commit();
    deleted += snapshot.docs.length;
  }

  // Reset counter
  await db().collection('users').doc(uid).update({
    messageCount: 0,
  });

  res.json({ wiped: true, messagesDeleted: deleted });
});
