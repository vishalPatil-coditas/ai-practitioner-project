import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { PUBLIC_META, ROLES_META } from './decorators';

/** Default deny: every route needs @Roles or @Public, otherwise startup aborts naming the route. */
@Injectable()
export class RoutePolicyCheck implements OnApplicationBootstrap {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  onApplicationBootstrap(): void {
    const missing: string[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const { instance, metatype } = wrapper;
      if (!instance || !metatype) continue;
      const proto = Object.getPrototypeOf(instance) as object;
      for (const name of this.scanner.getAllMethodNames(proto)) {
        const handler = (proto as Record<string, unknown>)[name] as (...a: unknown[]) => unknown;
        if (this.reflector.get('path', handler) === undefined) continue; // not a route
        const targets = [handler, metatype];
        const ok = this.reflector.getAllAndOverride(PUBLIC_META, targets) || this.reflector.getAllAndOverride(ROLES_META, targets);
        if (!ok) missing.push(`${metatype.name}.${name}`);
      }
    }
    if (missing.length) throw new Error(`Routes without @Roles/@Public (default deny): ${missing.join(', ')}`);
  }
}
