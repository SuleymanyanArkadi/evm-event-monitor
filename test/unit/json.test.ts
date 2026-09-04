import { describe, expect, it } from 'vitest';
import { toJsonSafe } from '../../src/common/json.js';

describe('toJsonSafe', () => {
  it('converts a bigint to a decimal string', () => {
    expect(toJsonSafe(123456789012345678901234567890n)).toBe('123456789012345678901234567890');
  });

  it('leaves primitives untouched', () => {
    expect(toJsonSafe('hello')).toBe('hello');
    expect(toJsonSafe(42)).toBe(42);
    expect(toJsonSafe(true)).toBe(true);
    expect(toJsonSafe(null)).toBeNull();
  });

  it('recursively converts bigints inside a plain array', () => {
    expect(toJsonSafe([1n, 2n, 'x'])).toEqual(['1', '2', 'x']);
  });

  it('recursively converts bigints inside a plain object', () => {
    expect(toJsonSafe({ a: 1n, b: { c: 2n } })).toEqual({ a: '1', b: { c: '2' } });
  });

  it('prefers toObject() over positional array output for ethers-Result-like values', () => {
    // ethers' Result extends Array *and* has a toObject() — this must win over
    // the plain Array.isArray branch, or named fields (pid, amount) are lost.
    const resultLike = Object.assign([1n, 2n], {
      toObject: () => ({ pid: 1n, amount: 2n }),
    });
    expect(toJsonSafe(resultLike)).toEqual({ pid: '1', amount: '2' });
  });

  it('falls back to positional array output when toObject() throws (unnamed tuple)', () => {
    const unnamedTuple = Object.assign([1n, 'x'], {
      toObject: () => {
        throw new Error('cannot convert to object with unnamed fields');
      },
    });
    expect(toJsonSafe(unnamedTuple)).toEqual(['1', 'x']);
  });

  it('recurses into nested Result-like values', () => {
    const inner = Object.assign([1n], { toObject: () => ({ amount: 1n }) });
    const outer = Object.assign([inner], { toObject: () => ({ nested: inner }) });
    expect(toJsonSafe(outer)).toEqual({ nested: { amount: '1' } });
  });
});
