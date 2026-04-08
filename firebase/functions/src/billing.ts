import { Router } from 'express';
import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions';
import { AuthRequest } from './auth-middleware';
import { PAID_PRICE_CENTS } from './shared';

const db = admin.firestore;

// Stripe is initialized with the secret key from environment config
let stripeInstance: any = null;

function getStripe(): any {
  if (!stripeInstance) {
    const key = process.env.STRIPE_SECRET_KEY || functions.config()?.stripe?.secret_key || '';
    if (!key) throw new Error('Stripe secret key not configured');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Stripe = require('stripe');
    stripeInstance = new Stripe(key);
  }
  return stripeInstance;
}

export const billingRouter = Router();

/**
 * POST /billing/checkout — Create a Stripe Checkout session for the paid plan.
 */
billingRouter.post('/billing/checkout', async (req: AuthRequest, res) => {
  const uid = req.uid!;

  try {
    const s = getStripe();
    const successUrl = req.body.successUrl || 'https://pebbeep.firebaseapp.com/billing/success';
    const cancelUrl = req.body.cancelUrl || 'https://pebbeep.firebaseapp.com/billing/cancel';

    const session = await s.checkout.sessions.create({
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: 'PebBeep Pro',
              description: '10,000 messages, 30-day storage, priority relay',
            },
            unit_amount: PAID_PRICE_CENTS,
            recurring: { interval: 'month' },
          },
          quantity: 1,
        },
      ],
      metadata: { firebaseUid: uid },
      client_reference_id: uid,
      success_url: successUrl,
      cancel_url: cancelUrl,
    });

    res.json({ url: session.url, sessionId: session.id });
  } catch (err: any) {
    res.status(500).json({ error: 'CHECKOUT_FAILED', message: err.message });
  }
});

/**
 * POST /billing/portal — Create a Stripe Customer Portal session for managing subscription.
 */
billingRouter.post('/billing/portal', async (req: AuthRequest, res) => {
  const uid = req.uid!;

  try {
    const userDoc = await db().collection('users').doc(uid).get();
    const customerId = userDoc.data()?.stripeCustomerId;

    if (!customerId) {
      res.status(400).json({ error: 'NO_SUBSCRIPTION', message: 'No active subscription' });
      return;
    }

    const s = getStripe();
    const session = await s.billingPortal.sessions.create({
      customer: customerId,
      return_url: req.body.returnUrl || 'https://pebbeep.firebaseapp.com/',
    });

    res.json({ url: session.url });
  } catch (err: any) {
    res.status(500).json({ error: 'PORTAL_FAILED', message: err.message });
  }
});

/**
 * Stripe webhook handler — processes subscription events.
 * Must be registered WITHOUT the auth middleware (Stripe sends unsigned requests).
 */
export async function handleStripeWebhook(req: any, res: any): Promise<void> {
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || functions.config()?.stripe?.webhook_secret || '';

  let event: any;

  try {
    const s = getStripe();
    event = s.webhooks.constructEvent(req.rawBody, sig, webhookSecret);
  } catch (err: any) {
    res.status(400).json({ error: 'WEBHOOK_SIGNATURE_FAILED', message: err.message });
    return;
  }

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as any;
      const uid = session.metadata?.firebaseUid || session.client_reference_id;
      if (uid) {
        await db().collection('users').doc(uid).update({
          plan: 'paid',
          stripeCustomerId: session.customer,
          stripeSubscriptionId: session.subscription,
          planUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        console.log(`User ${uid} upgraded to paid plan`);
      }
      break;
    }

    case 'customer.subscription.deleted':
    case 'customer.subscription.updated': {
      const subscription = event.data.object as any;

      // Find user by stripeCustomerId
      const snapshot = await db().collection('users')
        .where('stripeCustomerId', '==', subscription.customer)
        .limit(1)
        .get();

      if (!snapshot.empty) {
        const userDoc = snapshot.docs[0];
        const isActive = subscription.status === 'active' || subscription.status === 'trialing';

        await userDoc.ref.update({
          plan: isActive ? 'paid' : 'free',
          planUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        console.log(`User ${userDoc.id} plan ${isActive ? 'remains paid' : 'downgraded to free'}`);
      }
      break;
    }
  }

  res.json({ received: true });
}
