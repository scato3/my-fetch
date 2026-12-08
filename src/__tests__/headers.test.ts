import { describe, it, expect } from 'vitest';
import { createAuthorization, mergeHeaders } from '../utils/headers';

describe('mergeHeaders', () => {
  it('lower-cases keys and lets later sources win case-insensitively', () => {
    expect(
      mergeHeaders({ 'Content-Type': 'application/json' }, { 'content-type': 'text/plain', 'X-A': '1' })
    ).toEqual({ 'content-type': 'text/plain', 'x-a': '1' });
  });

  it('accepts Headers instances, tuples and undefined', () => {
    expect(mergeHeaders(new Headers({ A: '1' }), undefined, [['b', '2']])).toEqual({ a: '1', b: '2' });
  });
});

describe('createAuthorization', () => {
  it('prefixes the token with the type', () => {
    expect(createAuthorization('t', 'Bearer')).toBe('Bearer t');
    expect(createAuthorization('t', 'Basic')).toBe('Basic t');
  });

  it('sends the raw token when the type is null', () => {
    expect(createAuthorization('t', null)).toBe('t');
  });

  it('returns undefined without a token', () => {
    expect(createAuthorization(null, 'Bearer')).toBeUndefined();
    expect(createAuthorization('', 'Bearer')).toBeUndefined();
  });
});
