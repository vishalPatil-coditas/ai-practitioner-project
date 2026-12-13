import { bumpVersion, versionedWhere } from './versioning';

describe('versioning', () => {
  it('versionedWhere adds version only when expected is given', () => {
    expect(versionedWhere('a')).toEqual({ id: 'a' });
    expect(versionedWhere('a', 3)).toEqual({ id: 'a', version: 3 });
  });
  it('bumpVersion increments', () => {
    expect(bumpVersion).toEqual({ version: { increment: 1 } });
  });
});
