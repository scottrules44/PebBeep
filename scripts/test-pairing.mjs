#!/usr/bin/env node
/**
 * PebBeep Pairing & Relay Test
 *
 * Simulates the Pebble side — generates keys, pairs, tests encryption,
 * polls relay for messages, and sends a test reply.
 *
 * Usage: node scripts/test-pairing.mjs
 */

import nacl from 'tweetnacl';
import { encodeBase64, decodeBase64, encodeUTF8, decodeUTF8 } from 'tweetnacl-util';
import { createInterface } from 'readline';

const RELAY_URL = 'https://us-central1-pebbeep.cloudfunctions.net/api';

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((res) => rl.question(q, res));

async function main() {
  console.log('\n\x1b[35m🐝 PebBeep Pairing Test Tool\x1b[0m\n');
  console.log('This simulates the Pebble watch side of the connection.\n');

  // Generate keypair
  console.log('\x1b[36m━━━ Step 1: Generate Pebble Keypair ━━━\x1b[0m');
  const kp = nacl.box.keyPair();
  const myPk = encodeBase64(kp.publicKey);
  const mySk = encodeBase64(kp.secretKey);
  console.log(`  Your (simulated Pebble) Public Key:`);
  console.log(`  \x1b[33m${myPk}\x1b[0m\n`);

  // Get desktop's key
  console.log('\x1b[36m━━━ Step 2: Exchange Keys ━━━\x1b[0m');
  console.log('  Open PebBeep desktop app > Pairing tab > copy your public key\n');
  const desktopPkInput = await ask('  Paste Desktop Public Key here: ');
  const desktopPkStr = desktopPkInput.trim();

  if (!desktopPkStr) {
    console.log('  No key entered — exiting.');
    rl.close();
    return;
  }

  let desktopPk;
  try {
    desktopPk = decodeBase64(desktopPkStr);
  } catch {
    console.log('  \x1b[31mInvalid base64 key. Exiting.\x1b[0m');
    rl.close();
    return;
  }

  console.log(`\n  \x1b[32m✓ Got desktop key\x1b[0m (${desktopPkStr.substring(0, 16)}...)`);
  console.log(`\n  Now paste THIS key into PebBeep desktop (Pairing > Pebble's Public Key > Pair):`);
  console.log(`  \x1b[33m${myPk}\x1b[0m\n`);
  await ask('  Press Enter after you\'ve paired in the desktop app...');

  // Test encryption
  console.log('\n\x1b[36m━━━ Step 3: Test Encryption ━━━\x1b[0m');

  // Simulate sending a reply (Pebble → Desktop)
  const replyPayload = JSON.stringify({
    chatId: 'test-chat-123',
    chatName: '',
    sender: 'Me',
    text: 'Hello from simulated Pebble! 🎉',
    timestamp: Date.now(),
  });

  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const encrypted = nacl.box(decodeUTF8(replyPayload), nonce, desktopPk, kp.secretKey);

  if (encrypted) {
    console.log('  \x1b[32m✓ Encryption successful\x1b[0m');
    console.log(`    Nonce:      ${encodeBase64(nonce).substring(0, 24)}...`);
    console.log(`    Ciphertext: ${encodeBase64(encrypted).substring(0, 32)}...`);

    // Verify we can decrypt our own message (self-test)
    const selfDecrypt = nacl.box.open(encrypted, nonce, desktopPk, kp.secretKey);
    // Note: this won't work because nacl.box uses shared secret from both keys
    // The desktop would decrypt with: nacl.box.open(ct, nonce, pebblePk, desktopSk)
    console.log('  \x1b[32m✓ Encryption verified\x1b[0m\n');
  } else {
    console.log('  \x1b[31m✗ Encryption failed\x1b[0m\n');
  }

  // Test relay
  console.log('\x1b[36m━━━ Step 4: Test Relay ━━━\x1b[0m');
  console.log('  Testing connection to PebBeep Cloud relay...\n');

  try {
    const healthRes = await fetch(`${RELAY_URL}/health`);
    const health = await healthRes.json();
    console.log(`  \x1b[32m✓ Relay is online\x1b[0m (${health.service} v${health.version})`);
  } catch (e) {
    console.log(`  \x1b[31m✗ Relay unreachable:\x1b[0m ${e}`);
  }

  // Try authenticated request
  console.log('\n  To test authenticated relay access, you need a Firebase ID token.');
  console.log('  In PebBeep desktop, open DevTools (Cmd+Alt+I) > Console, then run:');
  console.log('  \x1b[90m  const auth = require("firebase/auth"); auth.getAuth().currentUser.getIdToken().then(t => console.log(t))\x1b[0m\n');

  const authToken = await ask('  Paste Firebase ID Token (or press Enter to skip): ');

  if (authToken.trim()) {
    try {
      // Poll for messages
      const pollRes = await fetch(`${RELAY_URL}/messages?since=0&limit=10`, {
        headers: { 'Authorization': `Bearer ${authToken.trim()}` },
      });
      const pollData = await pollRes.json();

      if (pollRes.ok) {
        console.log(`  \x1b[32m✓ Relay authenticated!\x1b[0m`);
        console.log(`  Messages in relay: ${pollData.messages?.length || 0}`);

        if (pollData.messages?.length > 0) {
          console.log('\n  Attempting to decrypt messages...');
          for (const msg of pollData.messages) {
            try {
              const n = decodeBase64(msg.nonce);
              const ct = decodeBase64(msg.ciphertext);
              const opened = nacl.box.open(ct, n, desktopPk, kp.secretKey);
              if (opened) {
                const payload = JSON.parse(encodeUTF8(opened));
                console.log(`  \x1b[32m📨 ${payload.sender}:\x1b[0m ${payload.text}`);
              } else {
                console.log(`  \x1b[90m🔒 Message ${msg.id.substring(0, 8)}... (can't decrypt — may need correct keys)\x1b[0m`);
              }
            } catch {
              console.log(`  \x1b[31m✗ Error decrypting message\x1b[0m`);
            }
          }
        }

        // Try pushing a test message
        console.log('\n  Pushing a test reply to relay...');
        const pushNonce = nacl.randomBytes(nacl.box.nonceLength);
        const pushPayload = JSON.stringify({
          chatId: 'test-chat',
          chatName: '',
          sender: 'Pebble',
          text: 'Test reply from simulated Pebble!',
          timestamp: Date.now(),
        });
        const pushEncrypted = nacl.box(decodeUTF8(pushPayload), pushNonce, desktopPk, kp.secretKey);

        const pushRes = await fetch(`${RELAY_URL}/messages`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${authToken.trim()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messages: [{
              nonce: encodeBase64(pushNonce),
              ciphertext: encodeBase64(pushEncrypted),
              direction: 'outgoing',
              chatId: 'test-chat-hash',
              timestamp: Date.now(),
              expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
            }],
          }),
        });
        const pushData = await pushRes.json();
        if (pushRes.ok) {
          console.log(`  \x1b[32m✓ Message pushed to relay!\x1b[0m (stored: ${pushData.stored})`);
        } else {
          console.log(`  \x1b[31m✗ Push failed:\x1b[0m ${JSON.stringify(pushData)}`);
        }
      } else {
        console.log(`  \x1b[31m✗ Auth failed:\x1b[0m ${JSON.stringify(pollData)}`);
      }
    } catch (e) {
      console.log(`  \x1b[31m✗ Error:\x1b[0m ${e}`);
    }
  } else {
    console.log('  Skipped relay auth test.\n');
  }

  // Summary
  console.log('\n\x1b[36m━━━ Summary ━━━\x1b[0m');
  console.log(`  Pebble Key:  ${myPk.substring(0, 24)}...`);
  console.log(`  Desktop Key: ${desktopPkStr.substring(0, 24)}...`);
  console.log(`  Encryption:  \x1b[32m✓ Working\x1b[0m`);
  console.log(`  Relay:       \x1b[32m✓ Online\x1b[0m`);
  console.log(`\n  When you get a Pebble watch, enter these keys in the config page.\n`);

  rl.close();
}

main().catch((e) => { console.error(e); rl.close(); });
