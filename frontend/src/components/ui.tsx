import type { CSSProperties, ReactNode } from 'react';

export function Icon({ name, className = '' }: { name: string; className?: string }) {
  return (
    <svg className={`ic ${className}`.trim()} aria-hidden="true">
      <use href={`#i-${name}`} />
    </svg>
  );
}

export const STATUS = {
  scheduled: ['Scheduled', 'calendar'], arrived_waiting: ['Waiting outside', 'hourglass'], inside: ['Inside', 'door-in'],
  stepped_out: ['Stepped out', 'swap'], exited: ['Exited', 'log-out'], no_show: ['No-show', 'user-x'],
  cancelled: ['Cancelled', 'ban'], rescheduled: ['Rescheduled', 'refresh'],
} as const;
export type StatusKey = keyof typeof STATUS;

/** Pill: icon + label; unknown values render "Unknown". Colour is never the only signal. */
export function StatusBadge({ status, size = '' }: { status: string; size?: '' | 'lg' | 'sm' }) {
  const known = status in STATUS ? STATUS[status as StatusKey] : (['Unknown', 'info'] as const);
  return (
    <span className={`sb ${size}`.trim()} data-s={status in STATUS ? status : 'unknown'}>
      <Icon name={known[1]} />
      {known[0]}
    </span>
  );
}

export const FLAGS = {
  late: ['Late', 'clock'], ready: ['Ready to admit', 'check'], back_entered: ['Back-entered', 'pencil'], invite_problem: ['Invite failed / bounced', 'mail-x'],
} as const;
export type FlagKey = keyof typeof FLAGS;

export function Flag({ flag, label }: { flag: FlagKey; label?: string }) {
  return (
    <span className="fl" data-f={flag}>
      <Icon name={FLAGS[flag][1]} />
      {label ?? FLAGS[flag][0]}
    </span>
  );
}

export function PassCounter({ total, inUse, blocked = 0, gate = false }: { total: number; inUse: number; blocked?: number; gate?: boolean }) {
  const free = Math.max(0, total - inUse - blocked);
  const full = free === 0;
  return (
    <div className={`pc${gate ? ' big' : ''}${full ? ' full' : ''}`} style={gate ? { minWidth: 300, marginLeft: 12 } : undefined}>
      <div className="pc-main">
        <strong>{free}</strong>
        <span>of {total} {gate ? 'passes ' : ''}free</span>
        {full && <span className="pc-full"><Icon name="alert" />FULL</span>}
        {inUse > total && <span className="fl">+{inUse - total} in use</span>}
      </div>
      <div className="pc-bar" role="img" aria-label={`${inUse} of ${total} passes in use`}>
        {Array.from({ length: total }, (_, i) => <i key={i} className={i < inUse ? 'u' : i < inUse + blocked ? 'b' : ''} />)}
      </div>
      <div className="meta muted">{inUse} in use{blocked ? ` · ${blocked} blocked` : ''}</div>
    </div>
  );
}

export function LiveIndicator({ state = 'live' }: { state?: 'live' | 'reconnecting' | 'offline' }) {
  const label = { live: 'Live', reconnecting: 'Reconnecting…', offline: 'Offline' }[state];
  return <span className="live" data-c={state}><i />{label}</span>;
}

export function Sheet({ title, sub, onClose, children, footer, bottom = false }: { title: string; sub?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; bottom?: boolean }) {
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className={`sheet${bottom ? ' bottom' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-h">
          <div><h3>{title}</h3>{sub && <div className="muted meta">{sub}</div>}</div>
          <button className="btn btn-ghost btn-icon" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="sheet-b">{children}</div>
        {footer && <div className="sheet-f">{footer}</div>}
      </div>
    </>
  );
}

export const cssVars = (v: Record<string, string>): CSSProperties => v as CSSProperties;
