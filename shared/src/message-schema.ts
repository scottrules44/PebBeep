export interface EncryptedMessage {
  id: string;
  nonce: string;       // base64, 24 bytes
  ciphertext: string;  // base64, variable length
  direction: 'incoming' | 'outgoing';
  chatId: string;      // SHA-256 hash of real chatId + user salt
  timestamp: number;   // unix milliseconds
  expiresAt: number;   // unix milliseconds
  delivered: boolean;
}

export interface DecryptedPayload {
  chatId: string;
  chatName: string;
  sender: string;
  text: string;
  service?: string;
  timestamp: number;
}

export interface OutgoingReply {
  chatId: string;      // real Beeper chatId (only in decrypted form)
  text: string;
}
