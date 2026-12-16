import { describe, expect, it } from 'vitest';
import { lookForKey, nextLook, parseLook } from './looks';

describe('parseLook', () => {
  it('reads the three looks from the hash', () => {
    expect(parseLook('#dark')).toBe('dark');
    expect(parseLook('#white')).toBe('white');
    expect(parseLook('#satellite')).toBe('satellite');
  });
  it('accepts a few short names, in any case', () => {
    expect(parseLook('#Light')).toBe('white');
    expect(parseLook('#SAT')).toBe('satellite');
    expect(parseLook('white')).toBe('white');
  });
  it('gives null for anything else', () => {
    expect(parseLook('')).toBeNull();
    expect(parseLook('#')).toBeNull();
    expect(parseLook('#banana')).toBeNull();
    expect(parseLook('#toString')).toBeNull();
  });
});

describe('lookForKey', () => {
  it('maps 1, 2 and 3', () => {
    expect(lookForKey('1')).toBe('dark');
    expect(lookForKey('2')).toBe('white');
    expect(lookForKey('3')).toBe('satellite');
    expect(lookForKey('4')).toBeNull();
  });
});

describe('nextLook', () => {
  it('cycles dark, white, satellite and back', () => {
    expect(nextLook('dark')).toBe('white');
    expect(nextLook('white')).toBe('satellite');
    expect(nextLook('satellite')).toBe('dark');
  });
});
