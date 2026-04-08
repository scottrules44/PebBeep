import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions';
import express from 'express';
import cors from 'cors';
import { authMiddleware } from './auth-middleware';
import { relayRouter } from './relay';
import { accountRouter } from './account';
import { billingRouter, handleStripeWebhook } from './billing';
import { cleanupExpiredMessages } from './cleanup';

// Initialize Firebase Admin
admin.initializeApp();

// Create Express app
const app = express();

// Stripe webhook needs raw body — must be before json middleware
app.post('/webhook/stripe', express.raw({ type: 'application/json' }), handleStripeWebhook);

// Standard middleware
app.use(cors({ origin: true }));
app.use(express.json({ limit: '1mb' }));

// Health check (no auth)
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'pebbeep-relay', version: '0.1.0' });
});

// All other routes require auth
app.use(authMiddleware);
app.use(relayRouter);
app.use(accountRouter);
app.use(billingRouter);

// Export as Cloud Function
export const api = functions.https.onRequest(app);

// Export scheduled cleanup
export const cleanup = cleanupExpiredMessages;
