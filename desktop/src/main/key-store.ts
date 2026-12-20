import keytar from 'keytar';
import Store from 'electron-store';
import { generateKeyPair, generateSalt, type KeyPair } from './crypto';

const SERVICE_NAME = 'com.pebbeep.desktop';
const ACCOUNT_SECRET_KEY = 'secret-key';
const ACCOUNT_SALT = 'chat-salt';
const ACCOUNT_NTFY_TOKEN = 'ntfy-token';
const ACCOUNT_BEEPER_TOKEN = 'beeper-token';
const ACCOUNT_AUTH_PASSWORD = 'auth-password';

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

/**
 * Older versions kept the Beeper token and the account password in the
 * plain-text settings file. Move them into the OS keychain once, at startup.
 */
export async function migrateSecretsToKeychain(): Promise<void> {
  const legacyToken = store.get('beeperToken');
  if (legacyToken) {
    await keytar.setPassword(SERVICE_NAME, ACCOUNT_BEEPER_TOKEN, legacyToken);
    console.log('PebBeep: Moved Beeper token to the keychain');
  }
  store.delete('beeperToken');

  const legacyPass = store.get('authPass' as any) as string | undefined;
  if (legacyPass) {
    await keytar.setPassword(SERVICE_NAME, ACCOUNT_AUTH_PASSWORD, legacyPass);
    console.log('PebBeep: Moved saved password to the keychain');
  }
  store.delete('authPass' as any);
}

// Cached so status checks can stay synchronous; loaded by loadBeeperToken().
let beeperTokenCache: string | null = null;

export async function loadBeeperToken(): Promise<string | null> {
  beeperTokenCache = await keytar.getPassword(SERVICE_NAME, ACCOUNT_BEEPER_TOKEN);
  return beeperTokenCache;
}

export function getBeeperToken(): string | null {
  return beeperTokenCache;
}

export async function setBeeperToken(token: string): Promise<void> {
  if (token) await keytar.setPassword(SERVICE_NAME, ACCOUNT_BEEPER_TOKEN, token);
  else await keytar.deletePassword(SERVICE_NAME, ACCOUNT_BEEPER_TOKEN);
  beeperTokenCache = token || null;
}

/** Saved sign-in for auto-sign-in at launch; the password lives in the keychain. */
export async function getAuthCredentials(): Promise<{ email: string; password: string } | null> {
  const email = store.get('authEmail' as any) as string | undefined;
  if (!email) return null;
  const password = await keytar.getPassword(SERVICE_NAME, ACCOUNT_AUTH_PASSWORD);
  return password ? { email, password } : null;
}

export async function setAuthCredentials(email: string, password: string): Promise<void> {
  store.set('authEmail' as any, email as any);
  await keytar.setPassword(SERVICE_NAME, ACCOUNT_AUTH_PASSWORD, password);
}

export async function clearAuthCredentials(): Promise<void> {
  store.delete('authEmail' as any);
  await keytar.deletePassword(SERVICE_NAME, ACCOUNT_AUTH_PASSWORD);
}

export function hasAuthCredentials(): boolean {
  return !!store.get('authEmail' as any);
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
