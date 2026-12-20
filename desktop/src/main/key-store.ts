import keytar from 'keytar';
import Store from 'electron-store';
import { generateKeyPair, generateSalt, type KeyPair } from './crypto';

const SERVICE_NAME = 'com.pebbeep.desktop';
const ACCOUNT_SECRET_KEY = 'secret-key';
const ACCOUNT_SALT = 'chat-salt';
const ACCOUNT_NTFY_TOKEN = 'ntfy-token';

const store = new Store<{
  publicKey: string;
  peerPublicKey: string | null;
  relayUrl: string;
  relayMode: 'firebase' | 'postgres';
  postgresUrl: string | null;
  beeperToken: string | null;
  userId: string | null;
  paired: boolean;
}>({
  defaults: {
    publicKey: '',
    peerPublicKey: null,
    relayUrl: 'https://us-central1-pebbeep.cloudfunctions.net/api',
    relayMode: 'firebase',
    postgresUrl: null,
    beeperToken: null,
    userId: null,
    paired: false,
  },
});

/**
 * Initialize keys on first run. Returns the public key.
 */
export async function initializeKeys(): Promise<string> {
  let publicKey = store.get('publicKey');
  if (publicKey) return publicKey;

  const kp = generateKeyPair();
  store.set('publicKey', kp.publicKey);
  await keytar.setPassword(SERVICE_NAME, ACCOUNT_SECRET_KEY, kp.secretKey);

  const salt = generateSalt();
  await keytar.setPassword(SERVICE_NAME, ACCOUNT_SALT, salt);

  return kp.publicKey;
}

export async function getSecretKey(): Promise<string> {
  const sk = await keytar.getPassword(SERVICE_NAME, ACCOUNT_SECRET_KEY);
  if (!sk) throw new Error('Secret key not found — run initializeKeys first');
  return sk;
}

export async function getSalt(): Promise<string> {
  const salt = await keytar.getPassword(SERVICE_NAME, ACCOUNT_SALT);
  if (!salt) throw new Error('Salt not found — run initializeKeys first');
  return salt;
}

export function getPublicKey(): string {
  return store.get('publicKey');
}

export function getPeerPublicKey(): string | null {
  return store.get('peerPublicKey');
}

export function setPeerPublicKey(key: string): void {
  store.set('peerPublicKey', key);
  store.set('paired', true);
}

export function getBeeperToken(): string | null {
  return store.get('beeperToken');
}

export function setBeeperToken(token: string): void {
  store.set('beeperToken', token);
}

export function getRelayMode(): 'firebase' | 'postgres' {
  return store.get('relayMode');
}

export function setRelayMode(mode: 'firebase' | 'postgres'): void {
  store.set('relayMode', mode);
}

export function getRelayUrl(): string {
  return store.get('relayUrl');
}

export function setRelayUrl(url: string): void {
  store.set('relayUrl', url);
}

export function getPostgresUrl(): string | null {
  return store.get('postgresUrl');
}

export function setPostgresUrl(url: string): void {
  store.set('postgresUrl', url);
}

export function isPaired(): boolean {
  return store.get('paired');
}

export function getUserId(): string | null {
  return store.get('userId');
}

export function setUserId(id: string): void {
  store.set('userId', id);
}

/** ntfy access token (optional), kept in the OS keychain. */
export async function getNtfyToken(): Promise<string | null> {
  return keytar.getPassword(SERVICE_NAME, ACCOUNT_NTFY_TOKEN);
}

export async function setNtfyToken(token: string): Promise<void> {
  if (token) await keytar.setPassword(SERVICE_NAME, ACCOUNT_NTFY_TOKEN, token);
  else await keytar.deletePassword(SERVICE_NAME, ACCOUNT_NTFY_TOKEN);
}

export { store };
