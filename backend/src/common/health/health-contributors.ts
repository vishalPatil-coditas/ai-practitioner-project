import { Injectable } from '@nestjs/common';

export interface HealthContributor {
  name: string;
  check(): Promise<void>;
}

/**
 * Defined here (L0). Nest has no multi-providers, so the spec's HEALTH_CONTRIBUTORS token is a registry:
 * `common` registers `database`; `jobs` registers `pgboss`; any module may call register() in onModuleInit.
 */
@Injectable()
export class HealthContributors {
  private readonly items = new Map<string, HealthContributor>();
  register(c: HealthContributor): void {
    this.items.set(c.name, c);
  }
  list(): HealthContributor[] {
    return [...this.items.values()];
  }
}
