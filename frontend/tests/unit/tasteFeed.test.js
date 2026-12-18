import test from 'node:test';
import assert from 'node:assert/strict';
import { seenOf, feedUrl, whyKind, progressOf, SEEN_MAX } from '../../src/tasteFeed.js';

test('лента по вкусу: seenOf — уникальные игры по порядку, не больше 60 последних', () => {
  const g = (id) => ({ id });
  assert.deepEqual(seenOf([[g('a'), g('b')], [g('b'), g('c')]]), ['a', 'b', 'c']);
  const many = [Array.from({ length: 70 }, (_, i) => g(`g${i}`))];
  const out = seenOf(many);
  assert.equal(out.length, SEEN_MAX);
  assert.equal(out[0], 'g10');
  assert.deepEqual(seenOf(null), []);
});

test('лента по вкусу: feedUrl — обычная лента без параметров, с вкусом, кругами и тегами', () => {
  assert.equal(feedUrl(), '/api/pictures/feed');
  assert.equal(feedUrl({ tagQuery: '&tag=maid&no=sword' }), '/api/pictures/feed?tag=maid&no=sword');
  assert.equal(feedUrl({ taste: true }), '/api/pictures/feed?taste=1');
  assert.equal(feedUrl({ taste: true, seen: ['A', 'B C'], tagQuery: '&tag=maid' }), '/api/pictures/feed?taste=1&seen=A,B%20C&tag=maid');
  assert.equal(feedUrl({ seen: ['A'] }), '/api/pictures/feed', 'без вкуса прошлые круги не нужны');
});

test('лента по вкусу: whyKind — вид, которого больше, при равенстве сердечко сильнее', () => {
  assert.equal(whyKind([{ kind: 'look' }, { kind: 'look' }, { kind: 'heart' }]), 'look');
  assert.equal(whyKind([{ kind: 'look' }, { kind: 'similar' }]), 'similar');
  assert.equal(whyKind([{ kind: 'look' }, { kind: 'heart' }]), 'heart');
  assert.equal(whyKind([]), 'heart');
});

test('лента по вкусу: progressOf не выходит за 12', () => {
  assert.deepEqual(progressOf(3, 12), { n: 3, of: 12, share: 0.25 });
  assert.deepEqual(progressOf(40, 12), { n: 12, of: 12, share: 1 });
  assert.deepEqual(progressOf(undefined, 12), { n: 0, of: 12, share: 0 });
});
