import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import {
  type AuditActor,
  type AuditEntry,
  type AuditFilters,
  AuditLog,
  type AuditPage,
  NO_FILTERS,
} from '../core/audit-log';
import { AuditLogPage } from './audit-log-page';

function entry(id: string, changes: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id,
    actor: { uid: 'kofi', name: 'Kofi Owusu', email: 'kofi@example.com' },
    action: 'member.edit',
    target: { type: 'member', id: 'ama' },
    details: { fields: 'surname' },
    at: new Date(2026, 11, 19, 10, 30),
    ...changes,
  };
}

const ACTORS: AuditActor[] = [
  { uid: 'efua', label: 'Efua Asante', deleted: false },
  { uid: 'kofi', label: 'Kofi Owusu', deleted: false },
  { uid: 'yaw', label: 'yaw@example.com', deleted: true },
];

describe('AuditLogPage (NKB-406)', () => {
  const auditLog = { page: vi.fn(), actors: vi.fn(), memberNames: vi.fn() };

  beforeEach(() => {
    auditLog.page.mockReset().mockResolvedValue({
      entries: [
        entry('e3'),
        entry('e2', {
          actor: { uid: 'efua', name: 'Efua Asante', email: 'efua@example.com' },
          action: 'admin.roleChange',
          target: { type: 'admin', id: 'kofi' },
          details: { from: 'admin', to: 'primaryAdmin', email: 'kofi@example.com' },
        }),
        entry('e1', {
          action: 'members.export',
          target: null,
          details: {
            format: 'csv',
            members: 3,
            status: null,
            graduationYear: null,
            searched: false,
          },
        }),
      ],
      next: null,
    } satisfies AuditPage);
    auditLog.actors.mockReset().mockResolvedValue(ACTORS);
    auditLog.memberNames
      .mockReset()
      .mockImplementation(
        async (uids: string[]) =>
          new Map(uids.filter((uid) => uid === 'ama').map((uid) => [uid, 'Ama Mensah'])),
      );
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuditLog, useValue: auditLog }],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(AuditLogPage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const component = fixture.componentInstance as unknown as Record<
      string,
      (value: unknown) => void
    >;
    const lastFilters = () => auditLog.page.mock.lastCall![0] as AuditFilters;
    return { fixture, page, text, settle, component, lastFilters };
  }

  it('shows the latest entries, with who, when, what, about whom and the details', async () => {
    const { text, page } = await render();

    expect(auditLog.page).toHaveBeenCalledWith(NO_FILTERS);
    expect(text()).toContain('3 entries.');
    expect(text()).toContain('19 Dec 2026');
    expect(text()).toContain('10:30');
    expect(text()).toContain('Kofi Owusu');
    expect(text()).toContain("Edited a member's details");
    expect(text()).toContain('Changed: surname');
    // The member by name, linked to their record; the log keeps only their user ID.
    const link = page.querySelector<HTMLAnchorElement>('a[href="/admin/members/ama"]');
    expect(link?.textContent).toContain('Ama Mensah');
    expect(auditLog.memberNames).toHaveBeenCalledWith(['ama']);
    // An admin by their name from the admins list.
    expect(text()).toContain("Changed an admin's role");
    expect(text()).toContain('From Admin to Primary Admin');
    expect(text()).toContain('Exported members');
    expect(text()).toContain('CSV file of 3 members');
  });

  it('offers nothing that would change an entry', async () => {
    const { page, text } = await render();

    expect(text()).toContain('no one can change or delete them');
    const buttons = [...page.querySelectorAll('button')].map((b) => b.textContent!.trim());
    expect(buttons.some((label) => /edit|delete|remove/i.test(label))).toBe(false);
  });

  it('says plainly when a member is no longer on record, or their account was deleted', async () => {
    auditLog.page.mockResolvedValue({
      entries: [
        entry('e2', { target: { type: 'member', id: 'gone' } }),
        entry('e1', {
          action: 'member.delete',
          target: { type: 'member', id: 'esi' },
          details: null,
        }),
      ],
      next: null,
    });
    const { text, page } = await render();

    expect(text()).toContain('A member no longer on record');
    expect(text()).toContain('A deleted account');
    expect(page.querySelector('a[href^="/admin/members/"]')).toBeNull();
  });

  it('filters by admin, listing deleted admins too, back on the first page', async () => {
    const { component, settle, lastFilters, fixture } = await render();

    expect(fixture.componentInstance['actorOptions']().map(({ label }) => label)).toEqual([
      'Efua Asante',
      'Kofi Owusu',
      'yaw@example.com (deleted)',
    ]);
    component['setActor']('efua');
    await settle();

    expect(lastFilters()).toEqual({ ...NO_FILTERS, actor: 'efua' });
  });

  it('filters by action', async () => {
    const { component, settle, lastFilters } = await render();

    component['setAction']('registration.reject');
    await settle();

    expect(lastFilters()).toEqual({ ...NO_FILTERS, action: 'registration.reject' });
  });

  it('filters by dates once both are picked, or by one day when the calendar closes on one', async () => {
    const { component, settle, lastFilters } = await render();
    const from = new Date(2026, 11, 1);
    const to = new Date(2026, 11, 5);

    component['setRange']([from, null]);
    await settle();
    expect(auditLog.page).toHaveBeenCalledTimes(1);

    component['setRange']([from, to]);
    await settle();
    expect(lastFilters()).toEqual({ ...NO_FILTERS, from, to });

    component['setRange']([to, null]);
    component['closeRange'](undefined);
    await settle();
    expect(lastFilters()).toEqual({ ...NO_FILTERS, from: to, to });
  });

  it('clears the filters', async () => {
    const { component, settle, lastFilters, page, text } = await render();
    component['setAction']('member.edit');
    await settle();

    expect(text()).toContain('Clear filters');
    [...page.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent!.includes('Clear filters'))!
      .click();
    await settle();

    expect(lastFilters()).toEqual(NO_FILTERS);
    expect(text()).not.toContain('Clear filters');
  });

  it('shows more entries after those on show, from where the page ended', async () => {
    auditLog.page
      .mockResolvedValueOnce({ entries: [entry('e3'), entry('e2')], next: 'cursor-1' })
      .mockResolvedValueOnce({ entries: [entry('e1')], next: null });
    const { page, settle, text } = await render();
    expect(text()).toContain('The latest 2 entries.');

    [...page.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent!.includes('Show more'))!
      .click();
    await settle();

    expect(auditLog.page).toHaveBeenLastCalledWith(NO_FILTERS, 'cursor-1');
    expect(text()).toContain('3 entries.');
    expect(text()).not.toContain('Show more');
    // Names already known are not read again.
    expect(auditLog.memberNames).toHaveBeenCalledTimes(1);
  });

  it('looks up each member once, even one no longer on record', async () => {
    const gone = (id: string) => entry(id, { target: { type: 'member', id: 'gone' } });
    auditLog.page
      .mockResolvedValueOnce({ entries: [gone('e3'), gone('e2')], next: 'cursor-1' })
      .mockResolvedValueOnce({ entries: [gone('e1')], next: null });
    const { page, settle, text } = await render();

    [...page.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent!.includes('Show more'))!
      .click();
    await settle();

    expect(auditLog.memberNames).toHaveBeenCalledTimes(1);
    expect(auditLog.memberNames).toHaveBeenCalledWith(['gone']);
    expect(text()).toContain('A member no longer on record');
  });

  it('keeps the entries on show when more cannot be loaded, and says so', async () => {
    auditLog.page
      .mockResolvedValueOnce({ entries: [entry('e2')], next: 'cursor-1' })
      .mockRejectedValueOnce(new Error('offline'));
    const { page, settle, text } = await render();

    [...page.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent!.includes('Show more'))!
      .click();
    await settle();

    expect(text()).toContain('More entries could not be loaded');
    expect(text()).toContain('1 entry.');
  });

  it('shows only the answer to the latest filters when an earlier one is slow', async () => {
    let answerSlow!: (page: AuditPage) => void;
    auditLog.page.mockResolvedValueOnce({ entries: [], next: null });
    const { component, settle, text } = await render();

    auditLog.page
      .mockReturnValueOnce(new Promise<AuditPage>((resolve) => (answerSlow = resolve)))
      .mockResolvedValueOnce({ entries: [entry('e9')], next: null });
    component['setAction']('member.edit');
    component['setAction']('member.deactivate');
    // The newer answer arrives first, then the slow one for the earlier filter.
    await vi.waitFor(() => expect(auditLog.page).toHaveBeenCalledTimes(3));
    await Promise.resolve();
    answerSlow({ entries: [entry('e1'), entry('e2')], next: null });
    await settle();

    expect(text()).toContain('1 entry.');
  });

  it('says when nothing matches the filters, and when the log is empty', async () => {
    auditLog.page.mockResolvedValue({ entries: [], next: null });
    const { component, settle, text } = await render();
    expect(text()).toContain('No entries yet.');

    component['setAction']('member.edit');
    await settle();
    expect(text()).toContain('No entries match.');
  });

  it('still shows the log when the admins cannot be read for the filter', async () => {
    auditLog.actors.mockRejectedValue(new Error('denied'));
    const { text } = await render();

    expect(text()).toContain('3 entries.');
  });

  it('says only admins can see it when the rules refuse', async () => {
    auditLog.page.mockRejectedValue(
      Object.assign(new Error('denied'), { code: 'permission-denied' }),
    );
    const { text, page } = await render();

    expect(text()).toContain('Only admins can see the audit log');
    expect(page.querySelector('[role="search"]')).toBeNull();
  });

  it('says so when the log could not be read, and tries again', async () => {
    auditLog.page.mockRejectedValueOnce(
      Object.assign(new Error('offline'), { code: 'unavailable' }),
    );
    const { text, page, settle } = await render();
    expect(text()).toContain('Nkabom could not be reached');

    page.querySelector<HTMLButtonElement>('.actions button')!.click();
    await settle();
    expect(text()).toContain('3 entries.');
  });
});
