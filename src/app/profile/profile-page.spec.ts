import { DeferBlockState, type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Api, ApiError } from '../core/api';
import { Constitution } from '../core/constitution';
import { MyProfile } from '../core/profile';
import { ProfilePage } from './profile-page';

describe('ProfilePage (NKB-304)', () => {
  const member = {
    firstNames: 'Ama Serwaa',
    surname: 'Mensah',
    dateOfBirth: '1998-03-01',
    stage: 'graduate',
    courseOrOccupation: 'Civil engineer',
    graduationYear: 2020,
    photoPath: 'photos/ama/1.jpg',
    status: 'active',
    createdAt: new Date(2026, 0, 1),
    updatedAt: new Date(2026, 9, 5, 14, 30),
  };
  const profile = { load: vi.fn(), edit: vi.fn(), photoUrl: vi.fn(), uploadPhoto: vi.fn() };
  const api = { get: vi.fn() };
  let fixture: ComponentFixture<ProfilePage>;

  beforeEach(async () => {
    api.get.mockReset().mockResolvedValue({ uid: 'ama', role: 'member' });
    profile.load.mockReset().mockResolvedValue(member);
    profile.edit.mockReset().mockResolvedValue(undefined);
    profile.photoUrl.mockReset().mockResolvedValue('https://worker.test/photos/ama/1.jpg?sig=x');
    TestBed.configureTestingModule({
      imports: [ProfilePage],
      providers: [
        provideRouter([]),
        { provide: MyProfile, useValue: profile },
        { provide: Api, useValue: api },
        { provide: Constitution, useValue: { loadIndex: vi.fn() } },
      ],
    });
    // The profile form is in a @defer block, which loads it separately.
    await TestBed.compileComponents();
  });

  async function render() {
    fixture = TestBed.createComponent(ProfilePage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    const click = async (label: string) => {
      [...page.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!.click();
      await fixture.whenStable();
    };
    return { page, text, click };
  }

  it('shows the member’s details, photo and when they were last updated (FR-2.4, FR-2.5)', async () => {
    const { page, text } = await render();

    expect(profile.load).toHaveBeenCalledWith('ama');
    expect(text()).toContain('Ama Serwaa Mensah');
    expect(text()).toContain('Approved');
    const details = [...page.querySelectorAll('.details > div')].map((row) => [
      row.querySelector('dt')!.textContent!.trim(),
      row.querySelector('dd')!.textContent!.trim(),
    ]);
    expect(details).toEqual([
      ['Date of birth', '1 March 1998'],
      ['Student or working', 'Graduate or working'],
      ['Occupation', 'Civil engineer'],
      ['Year of graduation', '2020'],
    ]);
    expect(text()).toContain('Last updated 5 October 2026 at 14:30');
    expect(page.querySelector<HTMLImageElement>('img.photo')!.src).toContain('photos/ama/1.jpg');
  });

  it('still shows the details when the photo link cannot be had', async () => {
    profile.photoUrl.mockRejectedValue(new ApiError(0, 'offline'));
    const { page, text } = await render();

    expect(text()).toContain('Ama Serwaa Mensah');
    expect(page.querySelector('img.photo')).toBeNull();
  });

  it('confirms the details are still right, moving only the last-updated time on', async () => {
    const { click, text } = await render();
    profile.load.mockResolvedValue({ ...member, updatedAt: new Date(2026, 10, 28, 9, 5) });
    await click('My details are still right');

    expect(profile.edit).toHaveBeenCalledWith({});
    expect(text()).toContain('your details are confirmed as up to date');
    expect(text()).toContain('Last updated 28 November 2026 at 09:05');
  });

  it('opens the profile form with the details, and shows the saved changes', async () => {
    const { page, click, text } = await render();
    await click('Edit my details');
    const [form] = await fixture.getDeferBlocks();
    await form.render(DeferBlockState.Complete);

    expect(page.querySelector<HTMLInputElement>('#surname')!.value).toBe('Mensah');

    profile.load.mockResolvedValue({ ...member, surname: 'Owusu' });
    const input = page.querySelector<HTMLInputElement>('#surname')!;
    input.value = 'Owusu';
    input.dispatchEvent(new Event('input'));
    page.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(profile.edit).toHaveBeenCalledWith({ surname: 'Owusu' });
    expect(text()).toContain('Ama Serwaa Owusu');
    expect(text()).toContain('Your changes are saved.');
  });

  it('lets a pending member edit too', async () => {
    profile.load.mockResolvedValue({ ...member, status: 'pending' });
    const { text } = await render();

    expect(text()).toContain('Waiting for an admin to approve your registration');
    expect(text()).toContain('Edit my details');
  });

  it('offers no changes to a rejected or deactivated member', async () => {
    for (const status of ['rejected', 'deactivated']) {
      profile.load.mockResolvedValue({ ...member, status });
      const { text } = await render();
      expect(text()).not.toContain('Edit my details');
      expect(text()).toContain('Contact an admin');
    }
  });

  it('sends a member who has not registered to the registration form', async () => {
    profile.load.mockResolvedValue(null);
    const { page } = await render();

    expect(page.querySelector('a[href="/home"]')?.textContent).toContain(
      'Complete your registration',
    );
  });

  it('tells an admin there is no profile, as admins are not members', async () => {
    api.get.mockResolvedValue({ uid: 'efua', role: 'admin' });
    const { text } = await render();

    expect(text()).toContain('Admin accounts have no member profile.');
    expect(profile.load).not.toHaveBeenCalled();
  });

  it('offers to try again, rather than taking a member for an admin, when the Worker cannot be reached', async () => {
    api.get.mockRejectedValueOnce(new ApiError(0, 'unreachable'));
    const { click, text } = await render();

    expect(text()).not.toContain('Admin accounts');
    expect(text()).toContain('Try again');
    await click('Try again');
    expect(text()).toContain('Ama Serwaa Mensah');
  });

  it('offers to try again when the profile cannot be loaded', async () => {
    profile.load.mockRejectedValueOnce(new Error('offline'));
    const { click, text } = await render();

    expect(text()).toContain('Try again');
    await click('Try again');
    expect(text()).toContain('Ama Serwaa Mensah');
  });
});
