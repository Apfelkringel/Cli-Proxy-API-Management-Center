import { expect, test } from 'bun:test';
import { readSnapshots, writeSnapshots } from '@/features/quota/quotaSnapshot';

const memory = (initial: string | null = null) => {
  let value = initial;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
};

const items = { 'claude:a': { at: 5, state: { status: 'success' as const } } };

test('snapshots come back for the same server only', () => {
  const storage = memory();
  writeSnapshots('http://one', items, storage);
  expect(readSnapshots('http://one', storage)).toEqual(items);
  expect(readSnapshots('http://two', storage)).toEqual({});
});

test('unreadable or blocked storage counts as empty', () => {
  expect(readSnapshots('http://one', memory('{broken'))).toEqual({});
  const blocked = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  expect(readSnapshots('http://one', blocked)).toEqual({});
  expect(() => writeSnapshots('http://one', items, blocked)).not.toThrow();
});
