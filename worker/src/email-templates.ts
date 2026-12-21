// Every email the app sends (FR-8.5), sent with sendEmail in email.ts. Each template returns plain
// text, and renderEmail builds both the text and the HTML version from it, so the two never drift
// apart. Add new emails here.

/** What a template says, before it is turned into text and HTML. */
export interface EmailContent {
  subject: string;
  /** Opening line, such as "Hello Ama,". */
  greeting: string;
  paragraphs: string[];
  /** A link shown as a button in HTML and as "label: url" in text. */
  action?: { label: string; url: string };
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

// Admin emails carry the member's name and a link only, never date of birth or other profile
// details (FR-4.13).
// NKB-213: admins may log in with Google too, which then guards their admin account.
const GOOGLE_FOR_ADMINS =
  'Once your password is set, you can also log in with Google if your login email is a Google account. If you do, turn on 2-Step Verification for that Google account, since it will open your admin account too.';

export const EMAIL_TEMPLATES = {
  /** FR-1.2: a new email sign-up confirms their address before the account is active. */
  verifyEmail: (data: { link: string; expiresInHours: number }) => ({
    subject: 'Confirm your email address for Nkabom',
    greeting: 'Hello,',
    paragraphs: [
      'Thank you for signing up to Nkabom, the WomensTrust alumnae community.',
      `Confirm your email address with the link below. It expires in ${hours(data.expiresInHours)}.`,
      'If you did not sign up, you can ignore this email.',
    ],
    action: { label: 'Confirm my email address', url: data.link },
  }),

  /**
   * FR-1.4: a member who forgot their password sets a new one with a one-time, expiring link.
   * firstName is missing for an account that has not filled in its registration form yet.
   */
  resetPassword: (data: { firstName?: string; link: string; expiresInHours: number }) => ({
    subject: 'Reset your Nkabom password',
    greeting: data.firstName ? `Hello ${data.firstName},` : 'Hello there,',
    paragraphs: [
      'We received a request to reset the password for your Nkabom account.',
      `To choose a new password, use the button below. The link can be used once and expires in ${hours(data.expiresInHours)}.`,
      "If you didn't ask for this, you can safely ignore this email. Your password will stay the same.",
    ],
    action: { label: 'Reset my password', url: data.link },
  }),

  /** FR-1.8: a new admin sets their password with a one-time, expiring link. */
  adminInvite: (data: { name: string; link: string; expiresInHours: number }) => ({
    subject: 'Set your password for Nkabom',
    greeting: `Hello ${data.name},`,
    paragraphs: [
      'You have been made an admin of Nkabom, the WomensTrust alumnae community.',
      `Set your password with the link below before you first log in. It works once and expires in ${hours(data.expiresInHours)}.`,
      GOOGLE_FOR_ADMINS,
    ],
    action: { label: 'Set your password', url: data.link },
  }),

  /**
   * NKB-213: Google was used to sign in to an admin's account for the first time, so they can tell
   * if it was not them. name is missing when the Google account gives none.
   */
  adminGoogleSignIn: (data: { name?: string }) => ({
    subject: 'Google sign-in was used on your Nkabom admin account',
    greeting: data.name ? `Hello ${data.name},` : 'Hello,',
    paragraphs: [
      'Your Nkabom admin account was just signed in to with Google for the first time. From now on you can log in with Google as well as with your password.',
      'If this was you, there is nothing more to do, though we recommend turning on 2-Step Verification for your Google account, since it now opens your admin account too.',
      'If it was not you, contact a Primary Admin straight away, so they can deactivate your account while it is looked into.',
    ],
  }),

  /**
   * NKB-213: the same news for the other Primary Admins, who can deactivate the admin if it was
   * not them. For a @gmail.com address it matters most, since whoever holds the Google account can
   * read the admin's own notice too.
   */
  adminGoogleSignInAlert: (data: { adminName: string; adminEmail: string }) => ({
    subject: 'Google sign-in was used on an admin account',
    greeting: 'Hello,',
    paragraphs: [
      `${data.adminName}${data.adminEmail ? ` (${data.adminEmail})` : ''} has just signed in to their Nkabom admin account with Google for the first time, and has been told so by email.`,
      'If you are not sure it was them, check with them another way, such as by phone. If it was not, deactivate their account on the Admins page.',
    ],
  }),

  /** FR-2.9: the member's registration was approved. */
  registrationApproved: (data: { firstName: string; appUrl: string }) => ({
    subject: 'Welcome to Nkabom',
    greeting: `Hello ${data.firstName},`,
    paragraphs: [
      'Your registration has been approved. You can now log in to see the mentor directory and the rest of Nkabom.',
      // The first email every member gets, so later ones reach the inbox (see the README, Email).
      'So that our emails reach your inbox, please add the address this email came from to your contacts.',
    ],
    action: { label: 'Open Nkabom', url: data.appUrl },
  }),

  /** FR-2.9: the member's registration was rejected, with the admin's optional reason. */
  registrationRejected: (data: { firstName: string; reason?: string }) => ({
    subject: 'Your Nkabom registration',
    greeting: `Hello ${data.firstName},`,
    paragraphs: [
      'Your registration for Nkabom was not approved.',
      ...(data.reason ? [`Reason given: ${data.reason}`] : []),
    ],
  }),

  /** FR-2.8: the member's account and data have been deleted, as they asked. */
  accountDeleted: (data: { firstName?: string }) => ({
    subject: 'Your Nkabom account has been deleted',
    greeting: data.firstName ? `Hello ${data.firstName},` : 'Hello,',
    paragraphs: [
      'As you asked, your Nkabom account has been deleted, with your details and photo. You can no longer log in.',
      'Backup copies are deleted automatically within 30 days. If you want to join Nkabom again, you are welcome to sign up afresh.',
    ],
  }),

  /**
   * FR-6.7: a new version of the constitution was published. It gives the summary of changes but
   * never the text, which the member reads after logging in, where they are asked to accept it.
   */
  constitutionUpdated: (data: {
    firstName: string;
    version: string;
    summary: string;
    appUrl: string;
  }) => ({
    subject: 'The Nkabom constitution has changed',
    greeting: `Hello ${data.firstName},`,
    paragraphs: [
      `Version ${data.version} of the Nkabom constitution has been published.`,
      `What changed: ${data.summary}`,
      'Log in to read it. You will be asked to accept it before you use Nkabom again.',
    ],
    action: { label: 'Log in to Nkabom', url: data.appUrl },
  }),

  /** FR-2.10: an admin alert for a new registration. Name only (FR-4.13). */
  newRegistration: (data: { adminName: string; memberName: string; pendingUrl: string }) => ({
    subject: 'New registration to review',
    greeting: `Hello ${data.adminName},`,
    paragraphs: [`${data.memberName} has registered and is waiting for approval.`],
    action: { label: 'Review pending registrations', url: data.pendingUrl },
  }),

  /** FR-4.14: the "send a test notification" button for an admin without push. */
  testNotification: (data: { name: string; settingsUrl: string }) => ({
    subject: 'Nkabom test notification',
    greeting: `Hello ${data.name},`,
    paragraphs: ['This is the test notification you asked for. Email notifications are working.'],
    action: { label: 'Notification settings', url: data.settingsUrl },
  }),

  /** NKB-118: a scheduled task failed every attempt. Sent once until the task succeeds again. */
  jobFailed: (data: { task: string; schedule: string; attempts: number; error: string }) => ({
    subject: `Nkabom scheduled task failed: ${data.task}`,
    greeting: 'Hello,',
    paragraphs: [
      `The ${data.schedule} task "${data.task}" failed ${data.attempts} times in a row and will not be tried again until its next scheduled run.`,
      `Last error: ${data.error}`,
      'Its status is in Firestore under jobStatus, and the details in the Worker logs for 3 days. You will not be emailed again about this task until it has succeeded once.',
    ],
  }),
} satisfies Record<string, (data: never) => EmailContent>;

export type EmailTemplate = keyof typeof EMAIL_TEMPLATES;
export type EmailData<T extends EmailTemplate> = Parameters<(typeof EMAIL_TEMPLATES)[T]>[0];

const SIGN_OFF = 'Nkabom, the WomensTrust alumnae community';

function hours(count: number): string {
  return count === 1 ? '1 hour' : `${count} hours`;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes text for HTML. Template data such as names and reasons is typed in by people. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

export function renderEmail<T extends EmailTemplate>(
  template: T,
  data: EmailData<T>,
): RenderedEmail {
  const content: EmailContent = (EMAIL_TEMPLATES[template] as (data: EmailData<T>) => EmailContent)(
    data,
  );
  const { greeting, paragraphs, action } = content;

  const text = [
    greeting,
    ...paragraphs,
    ...(action ? [`${action.label}: ${action.url}`] : []),
    SIGN_OFF,
  ].join('\n\n');

  const p = (line: string) => `<p style="margin:0 0 16px">${escapeHtml(line)}</p>`;
  const button = action
    ? `<p style="margin:0 0 16px"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:10px 18px;background:#2d2151;color:#ffffff;text-decoration:none;border-radius:6px">${escapeHtml(action.label)}</a></p>`
    : '';
  const html = [
    '<!doctype html>',
    '<html><body style="margin:0;padding:24px;background:#ffffff;color:#222222;font:16px/1.5 Arial,sans-serif">',
    '<div style="max-width:560px;margin:0 auto">',
    p(greeting),
    ...paragraphs.map(p),
    button,
    `<p style="margin:24px 0 0;color:#666666;font-size:14px">${escapeHtml(SIGN_OFF)}</p>`,
    '</div></body></html>',
  ].join('');

  return { subject: content.subject, text, html };
}
