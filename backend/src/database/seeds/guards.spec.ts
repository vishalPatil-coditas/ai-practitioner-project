import { assertDevFixturesAllowed, assertResetAllowed } from './guards';

describe('seed guards', () => {
  it('db:seed:dev refuses in production [Seeds A4]', () => {
    expect(() => assertDevFixturesAllowed({ NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => assertDevFixturesAllowed({ NODE_ENV: 'development' })).not.toThrow();
  });
  it('--reset only in development/test [Seeds A9]', () => {
    expect(() => assertResetAllowed({ NODE_ENV: 'production' })).toThrow();
    expect(() => assertResetAllowed({})).toThrow();
    expect(() => assertResetAllowed({ NODE_ENV: 'test' })).not.toThrow();
  });
});
