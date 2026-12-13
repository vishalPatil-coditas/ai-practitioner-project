import { CredentialGenerator } from './credential-generator';
import { CredentialPolicy } from './credential-policy';

describe('CredentialGenerator', () => {
  const g = new CredentialGenerator();
  it('Security PINs are 6 digits and never all-equal or a straight run', () => {
    for (let i = 0; i < 3000; i++) {
      const p = g.generate('security');
      expect(p).toMatch(/^\d{6}$/);
      expect(p).not.toMatch(/^(\d)\1{5}$/);
      expect(['012345', '123456', '234567', '345678', '456789', '543210', '654321', '765432', '876543', '987654']).not.toContain(p);
    }
  });
  it('TA/Admin credentials are 16 chars without ambiguous characters', () => {
    for (let i = 0; i < 200; i++) expect(g.generate('ta')).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
  });
});

describe('CredentialPolicy', () => {
  const p = new CredentialPolicy();
  it('Security needs exactly 6 digits', () => {
    expect(p.validate('security', '135790').ok).toBe(true);
    for (const bad of ['12345', '1234567', 'abcdef', '12 456']) expect(p.validate('security', bad).ok).toBe(false);
  });
  it('TA/Admin need 10–128 chars with a non-space, whitespace is kept', () => {
    expect(p.validate('ta', 'x'.repeat(10)).ok).toBe(true);
    expect(p.validate('admin', ' a        b ').ok).toBe(true);
    expect(p.validate('ta', 'x'.repeat(9)).ok).toBe(false);
    expect(p.validate('ta', 'x'.repeat(129)).ok).toBe(false);
    expect(p.validate('ta', ' '.repeat(12)).ok).toBe(false);
  });
});
