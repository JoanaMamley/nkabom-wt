import { DeferBlockState, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';

import { ApiError } from '../core/api';
import { Constitution } from '../core/constitution';
import { type MemberDetail, Members } from '../core/members';
import { MyProfile } from '../core/profile';
import { MemberPage } from './member-page';

describe('MemberPage (NKB-402)', () => {
  const record = (changes: Partial<MemberDetail> = {}): MemberDetail => ({
    uid: 'ama',
    email: 'ama@example.com',
    firstNames: 'Ama Serwaa',
    surname: 'Mensah',
    dateOfBirth: '1998-03-01',
    stage: 'graduate',
    courseOrOccupation: 'Civil engineer',
    graduationYear: 2020,
    photoPath: 'photos/ama/1.jpg',
    status: 'active',
    createdAt: new Date(2026, 10, 2, 9, 0),
    updatedAt: new Date(2026, 10, 20, 14, 30),
    privacyConsentAt: new Date(2026, 10, 2, 9, 0),
    constitutionVersion: '1.0',
    constitutionAcceptedAt: new Date(2026, 10, 2, 9, 0),
    approvedAt: new Date(2026, 10, 3, 10, 0),
    rejectedAt: null,
    deactivatedAt: null,
    reactivatedAt: null,
    ...changes,
  });
  const members = {
    get: vi.fn(),
    edit: vi.fn(),
    deactivate: vi.fn(),
    reactivate: vi.fn(),
    photoUrl: vi.fn(),
  };

  beforeEach(async () => {
    members.get.mockReset().mockResolvedValue(record());
    members.edit.mockReset().mockResolvedValue({ uid: 'ama', changed: ['surname'] });
    members.deactivate.mockReset().mockResolvedValue(undefined);
    members.reactivate.mockReset().mockResolvedValue(undefined);
    members.photoUrl
      .mockReset()
      .mockImplementation(async (path: string) => `https://worker.test/${path}?sig=x`);
    TestBed.configureTestingModule({
      imports: [MemberPage],
      providers: [
        provideRouter([]),
        { provide: Members, useValue: members },
        // The profile form's own services, which an admin's edit does not use.
        { provide: MyProfile, useValue: { edit: vi.fn() } },
        { provide: Constitution, useValue: { loadIndex: vi.fn() } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ uid: 'ama' }) } },
        },
      ],
    });
    // The profile form is in a @defer block, which loads it separately.
    await TestBed.compileComponents();
  });

  async function render() {
    const fixture = TestBed.createComponent(MemberPage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    // Each label and its value with a space between, as they read on screen.
    const text = () => {
      const copy = page.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('dt').forEach((dt) => dt.append(' '));
      return copy.textContent!.replace(/\s+/g, ' ');
    };
    /** Everything on the screen, the confirmation dialog included. */
    const screen = () => document.body.textContent!.replace(/\s+/g, ' ');
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const button = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent?.trim() === label,
      );
    const click = async (label: string) => {
      button(label)!.click();
      await settle();
    };
    return { fixture, page, text, screen, button, click, settle };
  }

  it("shows the member's full record (FR-3.5)", async () => {
    const { page, text } = await render();

    expect(members.get).toHaveBeenCalledWith('ama');
    expect(page.querySelector('h1')!.textContent).toBe('Ama Serwaa Mensah');
    expect(text()).toContain('Active');
    expect(text()).toContain('ama@example.com');
    expect(text()).toContain('1 March 1998');
    expect(text()).toContain('Graduate or working');
    expect(text()).toContain('Occupation Civil engineer');
    expect(text()).toContain('Year of graduation 2020');
    expect(text()).toContain('Registered 2 November 2026 at 09:00');
    expect(text()).toContain('Approved 3 November 2026 at 10:00');
    expect(text()).toContain('Last updated 20 November 2026 at 14:30');
    expect(text()).toContain('Version 1.0 on 2 November 2026');
    expect(text()).not.toContain('Not approved');
    expect(page.querySelector<HTMLImageElement>('img.photo')!.src).toBe(
      'https://worker.test/photos/ama/1.jpg?sig=x',
    );
    expect(page.querySelector('a[href="/admin/members"]')).not.toBeNull();
  });

  it('says so for a member without consent or a constitution on record', async () => {
    members.get.mockResolvedValue(
      record({ privacyConsentAt: null, constitutionVersion: null, constitutionAcceptedAt: null }),
    );
    const { text } = await render();

    expect(text()).toContain('Agreed to the privacy notice Not yet');
    expect(text()).toContain('Constitution accepted Not yet');
  });

  it('says there is no such member', async () => {
    members.get.mockResolvedValue(null);
    const { text } = await render();

    expect(text()).toContain('There is no such member');
  });

  it('says only admins can see records when the rules refuse', async () => {
    members.get.mockRejectedValue(Object.assign(new Error('no'), { code: 'permission-denied' }));
    const { text } = await render();

    expect(text()).toContain("Only admins can see members' records");
  });

  it('says Nkabom could not be reached, and tries again', async () => {
    members.get.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'unavailable' }));
    const { text, click } = await render();
    expect(text()).toContain('Nkabom could not be reached');

    await click('Try again');
    expect(text()).toContain('ama@example.com');
  });

  describe('deactivating and reactivating (FR-3.8)', () => {
    it('deactivates an active member once the admin confirms', async () => {
      const { text, screen, click, settle } = await render();
      expect(text()).not.toContain('Reactivate');
      members.get.mockResolvedValue(
        record({ status: 'deactivated', deactivatedAt: new Date(2026, 11, 19, 16, 0) }),
      );

      await click('Deactivate');
      expect(screen()).toContain('Deactivate Ama Serwaa Mensah?');
      expect(members.deactivate).not.toHaveBeenCalled();
      [...document.querySelectorAll<HTMLButtonElement>('.p-confirmdialog button')]
        .find((b) => b.textContent?.trim() === 'Deactivate')!
        .click();
      await new Promise((resolve) => setTimeout(resolve));
      await settle();

      expect(members.deactivate).toHaveBeenCalledWith('ama');
      expect(text()).toContain('Ama Serwaa Mensah is deactivated.');
      expect(text()).toContain('Deactivated');
      expect(text()).toContain('Reactivate');
    });

    it('reactivates a deactivated member once the admin confirms', async () => {
      members.get.mockResolvedValue(
        record({ status: 'deactivated', deactivatedAt: new Date(2026, 11, 19, 16, 0) }),
      );
      const { text, click, settle } = await render();
      expect(text()).toContain('Deactivated 19 December 2026 at 16:00');
      members.get.mockResolvedValue(record({ reactivatedAt: new Date(2026, 11, 19, 17, 0) }));

      await click('Reactivate');
      [...document.querySelectorAll<HTMLButtonElement>('.p-confirmdialog button')]
        .find((b) => b.textContent?.trim() === 'Reactivate')!
        .click();
      await new Promise((resolve) => setTimeout(resolve));
      await settle();

      expect(members.reactivate).toHaveBeenCalledWith('ama');
      expect(text()).toContain('Ama Serwaa Mensah is active again.');
      expect(text()).toContain('Last reactivated 19 December 2026 at 17:00');
    });

    it('shows why the Worker refused, with the record as it is now', async () => {
      members.deactivate.mockRejectedValue(
        new ApiError(409, 'Only an active member can be deactivated'),
      );
      const { text, click, settle } = await render();

      await click('Deactivate');
      [...document.querySelectorAll<HTMLButtonElement>('.p-confirmdialog button')]
        .find((b) => b.textContent?.trim() === 'Deactivate')!
        .click();
      await new Promise((resolve) => setTimeout(resolve));
      await settle();

      expect(text()).toContain('Only an active member can be deactivated');
      expect(members.get).toHaveBeenCalledTimes(2);
    });

    it('shows the record as it is now when the account has gone', async () => {
      members.deactivate.mockRejectedValue(new ApiError(404, 'There is no such member'));
      const { text, click, settle } = await render();
      members.get.mockResolvedValue(null);

      await click('Deactivate');
      [...document.querySelectorAll<HTMLButtonElement>('.p-confirmdialog button')]
        .find((b) => b.textContent?.trim() === 'Deactivate')!
        .click();
      await new Promise((resolve) => setTimeout(resolve));
      await settle();

      expect(text()).toContain('There is no such member');
    });

    it('sends a pending registration to the Registrations page instead', async () => {
      members.get.mockResolvedValue(record({ status: 'pending', approvedAt: null }));
      const { text, button, page } = await render();

      expect(button('Deactivate')).toBeUndefined();
      expect(button('Reactivate')).toBeUndefined();
      expect(text()).toContain('approve or reject it on the Registrations page');
      expect(page.querySelector('a[href="/admin/registrations"]')).not.toBeNull();
    });
  });

  describe('editing (FR-3.8)', () => {
    it('opens the form without the photo, saves through the Worker, and shows the record again', async () => {
      const rendered = await render();
      const { text, click, page, settle } = rendered;

      const { fixture } = rendered;
      await click('Edit details');
      const [form] = await fixture.getDeferBlocks();
      await form.render(DeferBlockState.Complete);
      await settle();
      expect(page.querySelector('h1')!.textContent).toBe('Edit Ama Serwaa Mensah');
      expect(text()).toContain('Only Ama Serwaa can change their photo');
      expect(page.querySelector('p-fileupload')).toBeNull();

      members.get.mockResolvedValue(record({ surname: 'Owusu' }));
      const surname = page.querySelector<HTMLInputElement>('#surname')!;
      surname.value = 'Owusu';
      surname.dispatchEvent(new Event('input'));
      page.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit'));
      await new Promise((resolve) => setTimeout(resolve));
      await settle();

      expect(members.edit).toHaveBeenCalledWith('ama', { surname: 'Owusu' });
      expect(page.querySelector('h1')!.textContent).toBe('Ama Serwaa Owusu');
      expect(text()).toContain('The changes are saved.');
    });
  });
});
