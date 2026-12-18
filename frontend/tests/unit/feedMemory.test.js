import test from 'node:test';
import assert from 'node:assert/strict';
import { recallFeed, rememberFeed, forgetFeeds, FEED_KEEP_MS } from '../../src/feedMemory.js';

test('память ленты: помнит порядок игр, у каждого адреса свой ответ', () => {
  forgetFeeds();
  const a = [{ id: 'B' }, { id: 'A' }];
  rememberFeed('/api/pictures/feed', a, 1000);
  rememberFeed('/api/pictures/feed?taste=1', [{ id: 'C' }], 1000);
  assert.deepEqual(recallFeed('/api/pictures/feed', 2000), a);
  assert.deepEqual(recallFeed('/api/pictures/feed?taste=1', 2000), [{ id: 'C' }]);
  assert.equal(recallFeed('/api/pictures/feed?tag=x', 2000), null);
});

test('память ленты: через десять минут забывает, пустую не запоминает и стирает прежнюю', () => {
  forgetFeeds();
  rememberFeed('k', [{ id: 'A' }], 0);
  assert.ok(recallFeed('k', FEED_KEEP_MS));
  assert.equal(recallFeed('k', FEED_KEEP_MS + 1), null);
  rememberFeed('k', [{ id: 'A' }], 0);
  rememberFeed('k', [], 5);
  assert.equal(recallFeed('k', 6), null);
});

test('память ленты: держит не больше шести адресов, старые уходят первыми', () => {
  forgetFeeds();
  for (let i = 0; i < 8; i++) rememberFeed(`k${i}`, [{ id: String(i) }], 0);
  assert.equal(recallFeed('k0', 1), null);
  assert.equal(recallFeed('k1', 1), null);
  assert.ok(recallFeed('k7', 1));
});
