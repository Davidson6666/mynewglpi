import { describe, expect, it } from 'vitest';
import { formatarMinutos } from './utils';

describe('formatarMinutos', () => {
  it('writes minutes, hours and days the way a person says them', () => {
    expect(formatarMinutos(0)).toBe('0 min');
    expect(formatarMinutos(45)).toBe('45 min');
    expect(formatarMinutos(60)).toBe('1 h');
    expect(formatarMinutos(150)).toBe('2 h 30 min');
    expect(formatarMinutos(24 * 60)).toBe('1 dia');
    expect(formatarMinutos(24 * 60 + 4 * 60)).toBe('1 dia 4 h');
    expect(formatarMinutos(3 * 24 * 60 + 30)).toBe('3 dias');
  });
  it('rounds and never goes negative', () => {
    expect(formatarMinutos(59.6)).toBe('1 h');
    expect(formatarMinutos(-5)).toBe('0 min');
  });
});
