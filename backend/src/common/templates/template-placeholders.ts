/** One placeholder set for every template (L5). */
export const PLACEHOLDERS = [
  'candidateName', 'date', 'time', 'officeName', 'officeAddress', 'requirementTitle', 'reportingInstructions', 'qrImage', 'privacyNotice',
] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

/** Field-length limits shared by the settings PUT and the preview endpoint (INVITES-Q5). */
export const TEMPLATE_LIMITS = { subject: 200, body: 5000, privacyNotice: 2000, reportingInstructions: 2000 } as const;

export interface TemplateIssue {
  reason: 'unknown_placeholder' | 'triple_brace' | 'unclosed' | 'forbidden_placeholder' | 'missing_required' | 'empty';
  placeholder?: string;
}

export interface TemplateCheckOptions {
  /** Placeholders that must not appear (cancellation: qrImage). */
  forbid?: readonly Placeholder[];
  /** Placeholders that must appear (invite body: privacyNotice). */
  require?: readonly Placeholder[];
}

export type TemplateCheck = { ok: true; text: string } | { ok: false; issues: TemplateIssue[] };

/**
 * Trim, tolerate spaces inside braces ({{ date }} ≡ {{date}}), normalise, and validate.
 * Names are case-sensitive; {{{x}}}, an unclosed {{ and unknown names are rejected.
 */
export function checkTemplate(input: string, opts: TemplateCheckOptions = {}): TemplateCheck {
  const text = input.trim();
  const issues: TemplateIssue[] = [];
  if (!text) return { ok: false, issues: [{ reason: 'empty' }] };
  if (/\{\{\{/.test(text) || /\}\}\}/.test(text)) issues.push({ reason: 'triple_brace' });

  const used = new Set<string>();
  const normalised = text.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_m, name: string) => {
    used.add(name);
    return `{{${name}}}`;
  });
  // anything left over after removing complete tokens means an unclosed brace
  if (/\{\{|\}\}/.test(normalised.replace(/\{\{[^{}]*\}\}/g, ''))) issues.push({ reason: 'unclosed' });

  for (const name of used) {
    if (!(PLACEHOLDERS as readonly string[]).includes(name)) issues.push({ reason: 'unknown_placeholder', placeholder: name });
    else if (opts.forbid?.includes(name as Placeholder)) issues.push({ reason: 'forbidden_placeholder', placeholder: name });
  }
  for (const req of opts.require ?? []) if (!used.has(req)) issues.push({ reason: 'missing_required', placeholder: req });

  return issues.length ? { ok: false, issues } : { ok: true, text: normalised };
}
