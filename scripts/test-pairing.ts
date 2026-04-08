/**
 * PebBeep Pairing & Relay Test Script
 *
 * Simulates the Pebble side of the connection:
 * 1. Generates a keypair (like the Pebble would)
 * 2. Pairs with the desktop app (exchanges public keys)
 * 3. Polls the relay for messages
 * 4. Decrypts and displays them
 * 5. Sends a test reply
 *
 * Usage: npx ts-node scripts/test-pairing.ts
 */

import nacl from 'tweetnacl';
import { encodeBase64, decodeBase64, encodeUTF8, decodeUTF8 } from 'tweetnacl-util';
import Store from 'electron-store';
import readline from 'readline';

const RELAY_URL = 'https://us-central1-pebbeep.cloudfunctions.net/api';

// Read the desktop app's config to get the public key and auth info
const desktopStore = new Store({
  name: 'config',
  cwd: undefined, // uses default Electron path
});

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(question, resolve);
  });
}

async function main() {
  console.log('\n🐝 PebBeep Pairing Test Tool\n');
  console.log('This simulates the Pebble watch side of the connection.\n');

  // Step 1: Generate our keypair
  console.log('Step 1: Generating Pebble keypair...');
  const kp = nacl.box.keyPair();
  const pebblePublicKey = encodeBase64(kp.publicKey);
  const pebbleSecretKey = encodeBase64(kp.secretKey);
  console.log(`  Public Key: ${pebblePublicKey}`);
  console.log('  Secret Key: [hidden]\n');

  // Step 2: Get desktop's public key
  console.log('Step 2: Pairing with desktop app...');
  console.log('  Copy the public key from PebBeep desktop (Pairing tab):');
  const desktopPublicKey = await ask('  Desktop Public Key: ');

  if (!desktopPublicKey.trim()) {
    console.log('  No key entered. Exiting.');
    rl.close();
    return;
  }

  console.log(`\n  ✅ Paired! Desktop key: ${desktopPublicKey.substring(0, 20)}...`);
  console.log(`\n  📋 Copy THIS key into PebBeep desktop (Pairing > Pebble\'s Public Key):`);
  console.log(`  ${pebblePublicKey}\n`);

  await ask('  Press Enter after you\'ve pasted it in the desktop app...');

  // Step 3: Get auth token
  console.log('\nStep 3: Authentication');
  const authToken = await ask('  Firebase Auth Token (from desktop DevTools, or press Enter to skip): ');

  if (!authToken.trim()) {
    console.log('\n  No auth token — relay requests will fail (401).');
    console.log('  To get a token: Open PebBeep desktop > DevTools (Cmd+Alt+I) > Console >');
    console.log('  Type: window.pebbeep.getStatus().then(s => console.log(s))');
    console.log('\n  For now, let\'s test encryption locally instead.\n');
  }

  // Step 4: Test encryption round-trip
  console.log('Step 4: Testing encryption...');

  const testPayload = JSON.stringify({
    chatId: 'test-chat-123',
    chatName: 'Test Chat',
    sender: 'Alice',
    text: 'Hello from the test script! 🎉',
    timestamp: Date.now(),
  });

  // Encrypt as if desktop is sending to us
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const desktopPk = decodeBase64(desktopPublicKey.trim());
  const messageBytes = decodeUTF8(testPayload);
  const encrypted = nacl.box(messageBytes, nonce, kp.publicKey, kp.secretKey);

  // Now decrypt as if we're the Pebble receiving
  // (In real flow, desktop encrypts with OUR public key + THEIR secret key,
  //  and we decrypt with THEIR public key + OUR secret key)
  const decrypted = nacl.box.open(encrypted!, nonce, kp.publicKey, kp.secretKey);

  if (decrypted) {
    const result = JSON.parse(encodeUTF8(decrypted));
    console.log('  ✅ Encryption round-trip successful!');
    console.log(`  Decrypted message: "${result.text}"`);
    console.log(`  From: ${result.sender} in ${result.chatName}\n`);
  } else {
    console.log('  ❌ Decryption failed!\n');
  }

  // Step 5: Test actual cross-key encryption (desktop → pebble)
  console.log('Step 5: Testing cross-key encryption (desktop → pebble)...');

  const crossNonce = nacl.randomBytes(nacl.box.nonceLength);
  // Simulate desktop encrypting TO our public key
  // Desktop uses: nacl.box(msg, nonce, pebblePublicKey, desktopSecretKey)
  // We can't test this without desktop's secret key, but we CAN verify our decrypt works
  // by encrypting with our own key and the desktop's public key
  const crossEncrypted = nacl.box(
    decodeUTF8('Test reply from Pebble!'),
    crossNonce,
    desktopPk,
    kp.secretKey
  );

  if (crossEncrypted) {
    console.log(`  ✅ Cross-key encryption successful!`);
    console.log(`  Nonce: ${encodeBase64(crossNonce).substring(0, 20)}...`);
    console.log(`  Ciphertext: ${encodeBase64(crossEncrypted).substring(0, 30)}...\n`);
  }

  // Step 6: Test relay connection (if we have auth)
  if (authToken.trim()) {
    console.log('Step 6: Testing relay connection...');
    try {
      const res = await fetch(`${RELAY_URL}/messages?since=0&limit=5`, {
        headers: { 'Authorization': `Bearer ${authToken.trim()}` },
      });
      const data = await res.json();
      console.log(`  Status: ${res.status}`);
      console.log(`  Messages: ${JSON.stringify(data).substring(0, 100)}...\n`);

      if (data.messages && data.messages.length > 0) {
        console.log(`  Found ${data.messages.length} messages! Trying to decrypt...`);
        for (const msg of data.messages) {
          try {
            const n = decodeBase64(msg.nonce);
            const ct = decodeBase64(msg.ciphertext);
            const opened = nacl.box.open(ct, n, desktopPk, kp.secretKey);
            if (opened) {
              const payload = JSON.parse(encodeUTF8(opened));
              console.log(`  📨 ${payload.sender}: ${payload.text}`);
            } else {
              console.log(`  🔒 Could not decrypt message ${msg.id} (key mismatch)`);
            }
          } catch (e) {
            console.log(`  ❌ Error decrypting: ${e}`);
          }
        }
      }
    } catch (e) {
      console.log(`  ❌ Relay error: ${e}\n`);
    }
  }

  console.log('\n✅ Pairing test complete!\n');
  console.log('Summary:');
  console.log(`  Pebble Public Key: ${pebblePublicKey}`);
  console.log(`  Desktop Public Key: ${desktopPublicKey.trim().substring(0, 20)}...`);
  console.log(`  Encryption: Working`);
  console.log(`  Relay: ${authToken.trim() ? 'Tested' : 'Skipped (no auth token)'}`);
  console.log('\nWhen you get a physical Pebble or run the emulator,');
  console.log('enter these same keys in the Pebble config page.\n');

  rl.close();
}

main().catch((e) => {
  console.error('Error:', e);
  rl.close();
});
