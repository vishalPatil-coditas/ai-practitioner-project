import { maskContactText } from './mask-contact';

describe('maskContactText [AUDIT-Q13]', () => {
  it('masks phone and e-mail', () => {
    expect(maskContactText('call me on 98765 43210 or a@b.com')).toBe('call me on [masked] or [masked]');
  });
  it('masks +91 and dashed numbers; leaves short numbers and plain text', () => {
    expect(maskContactText('+91 98765-43210')).toBe('[masked]');
    expect(maskContactText('pass 12 for visit 3, room 404')).toBe('pass 12 for visit 3, room 404');
  });
  it('is idempotent', () => {
    const once = maskContactText('x@y.io 9876543210');
    expect(maskContactText(once)).toBe(once);
  });
});
