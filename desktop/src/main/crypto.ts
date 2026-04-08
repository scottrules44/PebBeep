import nacl from 'tweetnacl';
import { encodeBase64, decodeBase64, encodeUTF8, decodeUTF8 } from 'tweetnacl-util';
import { createHash } from 'crypto';

export interface KeyPair {
  publicKey: string;  // base64
  secretKey: string;  // base64
}

export interface EncryptedBox {
  nonce: string;      // base64, 24 bytes
  ciphertext: string; // base64
}

/**
 * Generate a new Curve25519 keypair for NaCl box encryption.
 */
export function generateKeyPair(): KeyPair {
  const kp = nacl.box.keyPair();
  return {
    publicKey: encodeBase64(kp.publicKey),
    secretKey: encodeBase64(kp.secretKey),
  };
}

/**
 * Encrypt a plaintext string using NaCl box (X25519 + XSalsa20-Poly1305).
 * Returns base64-encoded nonce and ciphertext.
 */
export function encrypt(
  plaintext: string,
  theirPublicKey: string,
  mySecretKey: string
): EncryptedBox {
  const messageBytes = decodeUTF8(plaintext);
  const nonce = nacl.randomBytes(nacl.box.nonceLength); // 24 bytes
  const theirPk = decodeBase64(theirPublicKey);
  const mySk = decodeBase64(mySecretKey);

  const box = nacl.box(messageBytes, nonce, theirPk, mySk);
  if (!box) {
    throw new Error('Encryption failed');
  }

  return {
    nonce: encodeBase64(nonce),
    ciphertext: encodeBase64(box),
  };
}

/**
 * Decrypt a NaCl box back to plaintext string.
 */
export function decrypt(
  nonce: string,
  ciphertext: string,
  theirPublicKey: string,
  mySecretKey: string
): string {
  const nonceBytes = decodeBase64(nonce);
  const ciphertextBytes = decodeBase64(ciphertext);
  const theirPk = decodeBase64(theirPublicKey);
  const mySk = decodeBase64(mySecretKey);

  const opened = nacl.box.open(ciphertextBytes, nonceBytes, theirPk, mySk);
  if (!opened) {
    throw new Error('Decryption failed — wrong key or corrupted message');
  }

  return encodeUTF8(opened);
}

/**
 * Hash a chatId with a per-user salt so the relay cannot identify conversations.
 */
export function hashChatId(chatId: string, salt: string): string {
  return createHash('sha256')
    .update(salt + ':' + chatId)
    .digest('hex');
}

/**
 * Generate a random salt for chatId hashing.
 */
export function generateSalt(): string {
  return encodeBase64(nacl.randomBytes(32));
}

/**
 * Serialize a message payload to JSON string for encryption.
 */
export function serializePayload(payload: {
  chatId: string;
  chatName: string;
  sender: string;
  text: string;
  timestamp: number;
}): string {
  return JSON.stringify(payload);
}

/**
 * Deserialize a decrypted JSON string back to a message payload.
 */
export function deserializePayload(json: string): {
  chatId: string;
  chatName: string;
  sender: string;
  text: string;
  timestamp: number;
} {
  return JSON.parse(json);
}
