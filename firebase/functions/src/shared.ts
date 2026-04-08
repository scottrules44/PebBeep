// Inlined from @pebbeep/shared — Cloud Functions can't use local workspace packages

export interface EncryptedMessage {
  id: string;
  nonce: string;
  ciphertext: string;
  direction: 'incoming' | 'outgoing';
  chatId: string;
  timestamp: number;
  expiresAt: number;
  delivered: boolean;
}

export interface PlanLimits {
  maxMessages: number;
  ttlDays: number;
  maxCustomReplies: number;
  pollRatePerMinute: number;
}

export const PLAN_TIERS: Record<string, PlanLimits> = {
  free: {
    maxMessages: 500,
    ttlDays: 7,
    maxCustomReplies: 2,
    pollRatePerMinute: 120,
  },
  paid: {
    maxMessages: 10_000,
    ttlDays: 30,
    maxCustomReplies: 10,
    pollRatePerMinute: 240,
  },
};

export const PAID_PRICE_CENTS = 300;

export function getTTLMs(plan: string): number {
  const tier = PLAN_TIERS[plan] ?? PLAN_TIERS.free;
  return tier.ttlDays * 24 * 60 * 60 * 1000;
}
