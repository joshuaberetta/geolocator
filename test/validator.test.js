import { describe, it, expect } from 'vitest';
import { validate } from '../src/validator.js';

describe('validate', () => {
  it('returns error for null', () => {
    expect(validate(null)).toBe('description is required');
  });

  it('returns error for undefined', () => {
    expect(validate(undefined)).toBe('description is required');
  });

  it('returns error for a number', () => {
    expect(validate(42)).toBe('description is required');
  });

  it('returns error for an object', () => {
    expect(validate({ description: 'test' })).toBe('description is required');
  });

  it('returns error for an empty string', () => {
    expect(validate('')).toBe('description is required');
  });

  it('returns error for a string shorter than 10 chars', () => {
    expect(validate('short')).toBe('description is too short — minimum 10 characters');
  });

  it('returns error for whitespace-only string', () => {
    expect(validate('         ')).toBe('description is too short — minimum 10 characters');
  });

  it('returns error for a string that is 10 chars only via padding', () => {
    // '  abc  ' trims to 5 chars
    expect(validate('  abc  ')).toBe('description is too short — minimum 10 characters');
  });

  it('returns error for a string longer than 1000 chars', () => {
    expect(validate('a'.repeat(1001))).toBe('description is too long — maximum 1000 characters');
  });

  it('returns null for exactly 10 chars', () => {
    expect(validate('1234567890')).toBeNull();
  });

  it('returns null for exactly 1000 chars', () => {
    expect(validate('a'.repeat(1000))).toBeNull();
  });

  it('returns null for a typical valid description', () => {
    expect(validate('health clinic near Butembo')).toBeNull();
  });

  it('returns null for a multilingual description', () => {
    expect(validate('clinique près du marché central de Goma')).toBeNull();
  });

  it('returns null for a description with leading/trailing whitespace that is long enough', () => {
    expect(validate('  health clinic Butembo  ')).toBeNull();
  });
});
