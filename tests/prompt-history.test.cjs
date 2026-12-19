const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { entries, move } = require('../media/promptHistory');

describe('entries', () => {
  it('keeps non-empty user messages in conversation order', () => {
    assert.deepEqual(entries([
      { kind: 'assistant', text: 'answer' },
      { kind: 'user', text: 'first' },
      { kind: 'tool', text: 'output' },
      { kind: 'user', text: '  ' },
      { kind: 'user', text: 'second\nline' }
    ]), ['first', 'second\nline']);
  });
});

describe('move', () => {
  it('walks backward and forward, restores the unsent draft, and stays within the history', () => {
    const items = ['first', 'second'];
    assert.deepEqual(move(items, null, 'draft', -1), { position: 1, text: 'second' });
    assert.deepEqual(move(items, 1, 'draft', -1), { position: 0, text: 'first' });
    assert.equal(move(items, 0, 'draft', -1), undefined);
    assert.deepEqual(move(items, 0, 'draft', 1), { position: 1, text: 'second' });
    assert.deepEqual(move(items, 1, 'draft', 1), { position: null, text: 'draft' });
    assert.equal(move([], null, 'draft', -1), undefined);
  });
});
