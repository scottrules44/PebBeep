import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTopicUrl, buildNotification } from './ntfy-format';

test('parseTopicUrl splits ntfy.sh topic URLs', () => {
  assert.deepEqual(parseTopicUrl('https://ntfy.sh/my-topic'),
    { server: 'https://ntfy.sh/', topic: 'my-topic' });
});

test('parseTopicUrl keeps a self-hosted sub-path and drops a trailing slash', () => {
  assert.deepEqual(parseTopicUrl('https://example.com/ntfy/alerts/'),
    { server: 'https://example.com/ntfy/', topic: 'alerts' });
});

test('parseTopicUrl rejects URLs without a topic or with other schemes', () => {
  assert.throws(() => parseTopicUrl('https://ntfy.sh/'), /needs a topic/);
  assert.throws(() => parseTopicUrl('ftp://ntfy.sh/topic'), /https/);
  assert.throws(() => parseTopicUrl('not a url'));
});

const msg = { sender: 'Alice', text: 'Dinner at 8?', chatName: 'Friends' };

test('full detail shows sender, chat and text', () => {
  assert.deepEqual(buildNotification('full', msg),
    { title: 'Alice (Friends)', message: 'Dinner at 8?' });
});

test('sender detail hides the text', () => {
  const n = buildNotification('sender', msg);
  assert.equal(n.message, 'New message from Alice (Friends)');
  assert.ok(!n.title.includes('Dinner') && !n.message.includes('Dinner'));
});

test('generic detail hides sender and text', () => {
  assert.deepEqual(buildNotification('generic', msg),
    { title: 'PebBeep', message: 'New message' });
});

test('a direct chat named after the sender is not repeated', () => {
  assert.equal(buildNotification('full', { ...msg, chatName: 'Alice' }).title, 'Alice');
});
