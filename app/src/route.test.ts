import { describe, expect, it } from 'vitest';
import { legacyPath } from './route';

describe('legacyPath', () => {
  it('maps every old #route to its path and leaves other hashes alone', () => {
    expect(legacyPath('#how')).toBe('/how');
    expect(legacyPath('#how-main')).toBe('/how/main');
    expect(legacyPath('#how-restock')).toBe('/how#how-restock');
    expect(legacyPath('#main')).toBe('/main');
    expect(legacyPath('#main/manager')).toBe('/main/manager');
    expect(legacyPath('#pool/0x0000000000000000000000000000000000000001/mix')).toBe('/pool/0x0000000000000000000000000000000000000001/mix');
    expect(legacyPath('')).toBeUndefined();
    expect(legacyPath('#operating-eth')).toBeUndefined();
  });
});
