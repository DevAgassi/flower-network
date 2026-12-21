import { describe, expect, it } from 'vitest';
import { likePattern } from './like-pattern.js';

describe('likePattern', () => {
  it('wraps the term for a "contains" match', () => {
    expect(likePattern('rose')).toBe('%rose%');
  });

  it('escapes the wildcards and the escape character', () => {
    expect(likePattern('100%_off')).toBe('%100\\%\\_off%');
    expect(likePattern('a\\b')).toBe('%a\\\\b%');
  });
});
