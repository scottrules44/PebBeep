import { onSchedule } from 'firebase-functions/v2/scheduler';
import * as admin from 'firebase-admin';

const db = admin.firestore;

/**
 * Scheduled function that runs hourly to clean up expired messages.
 * Queries all users for messages where expiresAt < now and deletes them.
 */
export const cleanupExpiredMessages = onSchedule('every 60 minutes', async () => {
    const now = admin.firestore.Timestamp.now();
    const usersSnapshot = await db().collection('users').get();

    let totalDeleted = 0;

    for (const userDoc of usersSnapshot.docs) {
      const uid = userDoc.id;
      const messagesRef = db()
        .collection('users')
        .doc(uid)
        .collection('messages')
        .where('expiresAt', '<', now);

      // Delete in batches of 500
      while (true) {
        const snapshot = await messagesRef.limit(500).get();
        if (snapshot.empty) break;

        const batch = db().batch();
        for (const doc of snapshot.docs) {
          batch.delete(doc.ref);
        }
        await batch.commit();
        totalDeleted += snapshot.docs.length;

        // Decrement counter
        await db().collection('users').doc(uid).update({
          messageCount: admin.firestore.FieldValue.increment(-snapshot.docs.length),
        });
      }
    }

    console.log(`Cleanup: deleted ${totalDeleted} expired messages`);
  });
