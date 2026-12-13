/** Multi-provider token, defined here (L0). `common` supplies `database`; `jobs` supplies `pgboss`. */
export const HEALTH_CONTRIBUTORS = Symbol('HEALTH_CONTRIBUTORS');

export interface HealthContributor {
  name: string;
  check(): Promise<void>;
}
