import { Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { DomainEvent } from './domain-event';

const logger = new Logger('EventBus');

/** @OnEvent wrapper: try/catch + log, never rethrows, so a listener can never fail an emitter. */
export function OnDomainEvent(eventName: string): MethodDecorator {
  const subscribe = OnEvent(eventName, { async: false, suppressErrors: true });
  return (target, key, descriptor) => {
    const original = descriptor.value as unknown as (...a: unknown[]) => unknown;
    const wrapped = async function (this: unknown, ...args: unknown[]) {
      try {
        await original.apply(this, args);
      } catch (err) {
        const ev = args[0] as Partial<DomainEvent> | undefined;
        logger.error(
          `listener failed {eventName:${eventName}, eventId:${ev?.eventId}, listener:${(target as object).constructor.name}.${String(key)}}: ${(err as Error).message}`,
        );
      }
    };
    Object.defineProperty(wrapped, 'name', { value: String(key) });
    descriptor.value = wrapped as unknown as typeof descriptor.value;
    subscribe(target, key, descriptor);
    return descriptor;
  };
}
