/** Layering from backend/SPEC.md §1.3. Imports go downward only; no cycles; no sibling imports in L2–L6. */
const M = 'src/modules';
const layers = {
  L0: ['src/common', 'src/config', 'src/database'],
  L1: [`${M}/audit`, `${M}/users`, `${M}/auth`, `${M}/jobs`],
  L2: [`${M}/scheduling`, `${M}/invites`],
  L3: [`${M}/gate`],
  L4: [`${M}/coordination`],
  L5: [`${M}/reporting`, `${M}/admin`],
  L6: [`${M}/realtime`],
};
const rx = (dirs) => `^(${dirs.join('|')})/`;
const mod = (n) => `^${M}/${n}/`;
const spec = '\\.(spec|int-spec|e2e-spec)\\.ts$';

// forbidden[from] = module (or L0 dir) regexes it must not import
const rule = (name, from, to, comment) => ({
  name, comment, severity: 'error',
  from: { path: from, pathNot: spec }, to: { path: to },
});

module.exports = {
  forbidden: [
    { name: 'no-circular', severity: 'error', comment: 'No import cycles', from: {}, to: { circular: true } },
    rule('l0-imports-no-modules', rx(layers.L0), `^${M}/`, 'L0 (common/config/database) never imports a feature module'),
    rule('l1-no-upward', rx(layers.L1), rx([...layers.L2, ...layers.L3, ...layers.L4, ...layers.L5, ...layers.L6]), 'L1 imports L0 and L1 only'),
    rule('l1-users-no-auth', mod('users'), mod('auth'), 'users must not import auth'),
    rule('l1-audit-no-siblings', mod('audit'), `${mod('users')}|${mod('auth')}|${mod('jobs')}`, 'audit imports L0 only'),
    rule('l1-jobs-no-siblings', mod('jobs'), `${mod('users')}|${mod('auth')}|${mod('audit')}`, 'jobs imports L0 only (audit spec §7)'),
    rule('l2-no-upward', rx(layers.L2), rx([...layers.L3, ...layers.L4, ...layers.L5, ...layers.L6]), 'L2 imports L0, L1, and (invites) scheduling'),
    rule('scheduling-no-invites', mod('scheduling'), mod('invites'), 'no sibling imports within L2: scheduling must not import invites'),
    rule('l3-no-upward', rx(layers.L3), rx([...layers.L4, ...layers.L5, ...layers.L6, ...layers.L2.filter((d) => !d.endsWith('scheduling'))]), 'gate imports scheduling + L1 + L0 only (gate never imports coordination)'),
    rule('l4-no-upward', rx(layers.L4), rx([...layers.L5, ...layers.L6, `${M}/invites`]), 'coordination imports scheduling, gate, L1, L0'),
    rule('l5-reporting-no-admin', mod('reporting'), mod('admin'), 'no sibling imports within L5'),
    rule('l5-admin-no-reporting', mod('admin'), mod('reporting'), 'no sibling imports within L5'),
    rule('l5-no-upward', rx(layers.L5), rx(layers.L6), 'L5 never imports realtime'),
    rule('l6-realtime-narrow', mod('realtime'), `${M}/(?!reporting|auth|realtime)`, 'realtime imports reporting, auth, common only'),
    rule('config-no-common', '^src/config/', '^src/common/', 'config never imports common (R4)'),
    rule('app-config-isolated', '^src/config/app-config\\.ts$', '^src/(?!config/env\\.schema\\.ts)', 'app-config.ts imports nothing from other backend folders (R4)'),
    rule('settings-service-db-only', '^src/config/settings\\.service\\.ts$', '^src/(common|modules)/', 'settings.service imports only database (R4)'),
    rule('database-no-common', '^src/database/', '^src/common/', 'database never imports common (L0 import order)'),
  ],
  options: {
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.(spec|int-spec|e2e-spec)\\.ts$' },
    includeOnly: '^src',
  },
};
