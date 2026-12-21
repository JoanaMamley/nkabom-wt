import {
  ACTION_LABELS,
  actionLabel,
  AUDIT_ACTIONS,
  type AuditEntry,
  dayBounds,
  detailLines,
  toAuditEntry,
} from './audit-log';

function entry(changes: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: 'e1',
    actor: { uid: 'kofi', name: 'Kofi Owusu', email: 'kofi@example.com' },
    action: 'member.edit',
    target: { type: 'member', id: 'ama' },
    details: null,
    at: new Date(2026, 11, 19, 10, 30),
    ...changes,
  };
}

describe('the audit log (NKB-406)', () => {
  it('labels every action the Worker records, and shows an unknown one as it is', () => {
    expect(AUDIT_ACTIONS.every((action) => ACTION_LABELS[action].length > 0)).toBe(true);
    expect(actionLabel('members.export')).toBe('Exported members');
    expect(actionLabel('something.new')).toBe('something.new');
  });

  describe('dayBounds', () => {
    it('covers the first day from midnight to the end of the last day, on this device', () => {
      expect(dayBounds(new Date(2026, 11, 1, 15, 0), new Date(2026, 11, 3, 9, 0))).toEqual({
        start: new Date(2026, 11, 1),
        end: new Date(2026, 11, 4),
      });
    });

    it('covers one whole day, across the end of a month or year', () => {
      expect(dayBounds(new Date(2026, 11, 31), new Date(2026, 11, 31))).toEqual({
        start: new Date(2026, 11, 31),
        end: new Date(2027, 0, 1),
      });
    });

    it('puts a range picked backwards right', () => {
      expect(dayBounds(new Date(2026, 11, 3), new Date(2026, 11, 1))).toEqual({
        start: new Date(2026, 11, 1),
        end: new Date(2026, 11, 4),
      });
    });

    it('leaves out a day not given', () => {
      expect(dayBounds(null, null)).toEqual({ start: null, end: null });
    });
  });

  describe('detailLines', () => {
    it("names an edit's fields as admins know them", () => {
      expect(detailLines(entry({ details: { fields: 'surname, dateOfBirth, stage' } }))).toEqual([
        'Changed: surname, date of birth, student or working',
      ]);
    });

    it('says how an admin logged in', () => {
      const login = (method: string) =>
        detailLines(entry({ action: 'admin.login', target: null, details: { method } }));

      expect(login('password')).toEqual(['With email and password']);
      expect(login('google.com')).toEqual(['With Google']);
      expect(login('apple.com')).toEqual(['With apple.com']);
    });

    it("gives a rejection's reason", () => {
      expect(
        detailLines(entry({ action: 'registration.reject', details: { reason: 'Not an alumna' } })),
      ).toEqual(['Reason: Not an alumna']);
    });

    it("gives a role change's roles, leaving the admin's email to the subject", () => {
      expect(
        detailLines(
          entry({
            action: 'admin.roleChange',
            target: { type: 'admin', id: 'efua' },
            details: { from: 'admin', to: 'primaryAdmin', email: 'efua@example.com' },
          }),
        ),
      ).toEqual(['From Admin to Primary Admin']);
    });

    it("describes an export's file and filters, never a search's text", () => {
      expect(
        detailLines(
          entry({
            action: 'members.export',
            target: null,
            details: {
              format: 'xlsx',
              members: 12,
              status: 'active',
              graduationYear: 2020,
              constitution: 'toAccept',
              searched: true,
            },
          }),
        ),
      ).toEqual([
        'Excel file of 12 members',
        'Filtered by status Active, graduation year 2020, still to accept the current constitution, a name search',
      ]);
      expect(
        detailLines(
          entry({
            action: 'members.export',
            target: null,
            details: {
              format: 'csv',
              members: 1,
              status: null,
              graduationYear: null,
              searched: false,
            },
          }),
        ),
      ).toEqual(['CSV file of 1 member', 'The whole list']);
    });

    it('shows any other detail as it is, and nothing for none', () => {
      expect(detailLines(entry({ details: { channel: 'email', empty: null } }))).toEqual([
        'channel: email',
      ]);
      expect(detailLines(entry())).toEqual([]);
    });
  });

  describe('toAuditEntry', () => {
    it('reads an entry as the Worker writes it', () => {
      const at = new Date(2026, 11, 19, 10, 30);
      expect(
        toAuditEntry('e1', {
          actor: { uid: 'kofi', name: 'Kofi Owusu', email: 'kofi@example.com' },
          action: 'member.edit',
          target: { type: 'member', id: 'ama' },
          details: { fields: 'surname' },
          at: { toDate: () => at },
        }),
      ).toEqual(entry({ details: { fields: 'surname' } }));
    });

    it('copes with fields missing', () => {
      expect(toAuditEntry('e2', {})).toEqual({
        id: 'e2',
        actor: { uid: '', name: null, email: null },
        action: '',
        target: null,
        details: null,
        at: null,
      });
    });
  });
});
