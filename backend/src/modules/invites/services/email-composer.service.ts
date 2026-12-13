import { Injectable } from '@nestjs/common';
import { istDateOf, toIstIso } from '../../../common';
import type { EmailKind } from '@prisma/client';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface TemplateSettings {
  inviteSubject: string;
  inviteBody: string;
  cancellationSubject: string;
  cancellationBody: string;
  officeName: string;
  officeAddress: string;
  reportingInstructions: string;
  privacyNotice: string;
}

export interface ComposeInput {
  kind: EmailKind;
  candidateName: string;
  requirementTitle: string;
  slotStart: Date;
  slotEnd: Date | null;
  settings: TemplateSettings;
  /** Present for invite-class kinds. */
  hasQr: boolean;
}

export interface Composed {
  subject: string;
  html: string;
  text: string;
  qrCid: string | null;
}

export const QR_CID = 'qr@ivm';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

/** R72: `Monday, 14 December 2026`. */
export function formatDate(d: Date): string {
  const iso = istDateOf(d);
  const [y, m, day] = iso.split('-').map(Number) as [number, number, number];
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, day)).getUTCDay()]!;
  return `${wd}, ${day} ${MONTHS[m - 1]} ${y}`;
}

/** R72: 12-hour clock, no leading zero on the hour, always IST. */
export function formatTime(d: Date): string {
  const [hh, mm] = toIstIso(d).slice(11, 16).split(':').map(Number) as [number, number];
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
}

export function formatRange(start: Date, end: Date | null): string {
  return end ? `${formatTime(start)} - ${formatTime(end)} IST` : `${formatTime(start)} IST`;
}

/** R71: values are escaped by the caller via `escape`; unknown names stay untouched (validated elsewhere). */
function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (m, name: string) => (name in values ? values[name]! : m));
}

@Injectable()
export class EmailComposer {
  compose(i: ComposeInput): Composed {
    const s = i.settings;
    const cancellation = i.kind === 'cancellation';
    const plainValues: Record<string, string> = {
      candidateName: oneLine(i.candidateName),
      date: formatDate(i.slotStart),
      time: formatRange(i.slotStart, i.slotEnd),
      officeName: oneLine(s.officeName),
      officeAddress: s.officeAddress,
      requirementTitle: oneLine(i.requirementTitle),
      reportingInstructions: s.reportingInstructions,
      privacyNotice: s.privacyNotice,
    };
    const prefix = i.kind === 'updated_invite' ? 'Updated: ' : i.kind === 'reschedule' ? 'Rescheduled: ' : '';
    const lead =
      i.kind === 'updated_invite' ? 'Your interview details have been updated.'
      : i.kind === 'reschedule' ? 'Your interview has been rescheduled. Earlier QR codes no longer work.'
      : '';
    const subject = oneLine(prefix + fill(cancellation ? s.cancellationSubject : s.inviteSubject, plainValues));

    const bodyTemplate = cancellation ? s.cancellationBody : s.inviteBody;
    const withQr = !cancellation && i.hasQr;
    const qrMarker = '\u0000QR\u0000';
    const hasQrPlaceholder = /\{\{\s*qrImage\s*\}\}/.test(bodyTemplate);
    // Plain-text part
    const qrLines = `Show this QR code to Security at the gate. It is valid only on ${plainValues.date}.\nIf the code does not display, tell Security your name or phone number.`;
    let textBody = fill(bodyTemplate, { ...plainValues, qrImage: withQr ? qrMarker : '' });
    if (withQr) textBody = hasQrPlaceholder ? textBody.replace(qrMarker, qrLines) : `${textBody}\n\n${qrLines}`;
    const text = (lead ? `${lead}\n\n` : '') + textBody;

    // HTML part: escape values, newlines → <br>.
    const htmlValues = Object.fromEntries(Object.entries(plainValues).map(([k, v]) => [k, esc(v)]));
    const qrHtml = `<p><img src="cid:${QR_CID}" alt="QR code" width="240" height="240"></p><p>Show this QR code to Security at the gate. It is valid only on ${esc(plainValues.date!)}.<br>If the code does not display, tell Security your name or phone number.</p>`;
    const htmlMarker = '\u0000QRH\u0000';
    // Escape the template text itself first, then substitute escaped values.
    let htmlBody = fill(esc(bodyTemplate).replace(/\{\{\s*qrImage\s*\}\}/g, withQr ? htmlMarker : ''), { ...htmlValues, qrImage: '' }).replace(/\r?\n/g, '<br>');
    if (withQr) htmlBody = hasQrPlaceholder ? htmlBody.replace(htmlMarker, qrHtml) : `${htmlBody}${qrHtml}`;
    const html = `<!doctype html><html><body>${lead ? `<p>${esc(lead)}</p>` : ''}<div>${htmlBody}</div></body></html>`;
    return { subject, html, text, qrCid: withQr ? QR_CID : null };
  }
}
