import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { ApiError } from '../core/api';
import { Constitution } from '../core/constitution';
import { UnreadablePhotoError } from '../core/photo-resize';
import { MAX_CHOSEN_PHOTO_BYTES, type MemberRecord, MyProfile } from '../core/profile';
import { isoDate } from '../core/dates';
import { ProfileForm } from './profile-form';

/** The parts of the form the tests reach into: PrimeNG's date picker and lists are set directly. */
interface FormInternals {
  form: { controls: Record<string, { setValue(value: unknown): void; markAsTouched(): void }> };
  uploadPhoto(event: { files: File[] }): Promise<void>;
}

describe('ProfileForm (NKB-301)', () => {
  const profile = { register: vi.fn(), edit: vi.fn(), uploadPhoto: vi.fn() };
  const version = (id: string, number: string) => ({
    id,
    version: number,
    effectiveDate: '2026-11-01',
    summary: 'Changes.',
    publishedAt: new Date(),
    publishedBy: 'Efua Asante',
    text: `# Article 1: Name\nThe association is called Nkabom, version ${number}.`,
  });
  const constitution = { loadIndex: vi.fn(), loadVersion: vi.fn() };
  const publishedVersion = (id: string, number: string) => {
    constitution.loadIndex.mockResolvedValue({ current: version(id, number), versions: [] });
    constitution.loadVersion.mockResolvedValue(version(id, number));
  };
  const thisYear = new Date().getFullYear();

  beforeEach(() => {
    profile.register.mockReset().mockResolvedValue(undefined);
    profile.edit.mockReset().mockResolvedValue(undefined);
    profile.uploadPhoto.mockReset().mockResolvedValue('photos/ama/1234.jpg');
    constitution.loadIndex.mockClear();
    constitution.loadVersion.mockClear();
    publishedVersion('v2', '2.0');
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
    TestBed.configureTestingModule({
      imports: [ProfileForm],
      providers: [
        provideRouter([]),
        { provide: MyProfile, useValue: profile },
        { provide: Constitution, useValue: constitution },
      ],
    });
  });

  async function render(member: MemberRecord | null = null, photoUrl: string | null = null) {
    const fixture = TestBed.createComponent(ProfileForm);
    fixture.componentRef.setInput('member', member);
    fixture.componentRef.setInput('photoUrl', photoUrl);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const internals = fixture.componentInstance as unknown as FormInternals;
    const registered = vi.fn();
    fixture.componentInstance.registered.subscribe(registered);

    const type = (id: string, value: string) => {
      const input = page.querySelector<HTMLInputElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('blur'));
    };
    const set = (field: string, value: unknown) => {
      internals.form.controls[field].setValue(value);
      internals.form.controls[field].markAsTouched();
    };
    const send = async () => {
      page.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit'));
      await fixture.whenStable();
    };
    const fillIn = async () => {
      type('first-names', '  Ama Serwaa ');
      type('surname', ' Mensah ');
      set('dateOfBirth', new Date(1998, 2, 1));
      set('stage', 'graduate');
      type('course-or-occupation', ' Civil engineer ');
      set('graduationYear', 2020);
      await internals.uploadPhoto({
        files: [new File(['photo'], 'me.jpg', { type: 'image/jpeg' })],
      });
      set('privacyConsent', true);
      set('constitutionAccepted', true);
      await fixture.whenStable();
    };
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    const saved = vi.fn();
    const cancelled = vi.fn();
    fixture.componentInstance.saved.subscribe(saved);
    fixture.componentInstance.cancelled.subscribe(cancelled);
    return { fixture, page, set, send, fillIn, text, registered, saved, cancelled, internals };
  }

  it('asks for every field beside it when sent empty, and sends nothing (FR-2.2)', async () => {
    const { send, text } = await render();
    await send();

    expect(text()).toContain('Enter your first name or names.');
    expect(text()).toContain('Enter your surname.');
    expect(text()).toContain('Enter a real date in the past, as DD/MM/YYYY.');
    expect(text()).toContain('Choose one.');
    expect(text()).toContain('Enter your course of study.');
    expect(text()).toContain('Choose the year you finished, or expect to finish');
    expect(text()).toContain('Choose a photo of yourself.');
    expect(profile.register).not.toHaveBeenCalled();
  });

  it('refuses names of spaces only', async () => {
    const { page, fixture, text } = await render();
    const input = page.querySelector<HTMLInputElement>('#surname')!;
    input.value = '   ';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    await fixture.whenStable();

    expect(text()).toContain('Enter your surname.');
  });

  it('refuses a date of birth today, in the future or before 1900 (FR-2.2)', async () => {
    const { set, fixture, text } = await render();
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    for (const date of [new Date(), tomorrow, new Date(1899, 11, 31)]) {
      set('dateOfBirth', date);
      await fixture.whenStable();
      expect(text()).toContain('Enter a real date in the past');
    }
    set('dateOfBirth', new Date(1900, 0, 1));
    await fixture.whenStable();
    expect(text()).not.toContain('Enter a real date in the past');
  });

  it('refuses graduation years outside 1990 to 8 years from now (FR-2.2)', async () => {
    const { set, fixture, text, page } = await render();

    for (const year of [1989, thisYear + 9]) {
      set('graduationYear', year);
      await fixture.whenStable();
      expect(text()).toContain('Choose the year you finished');
    }
    for (const year of [1990, thisYear + 8]) {
      set('graduationYear', year);
      await fixture.whenStable();
      expect(text()).not.toContain('Choose the year you finished');
    }
    expect(page.querySelector('p-select')).not.toBeNull();
  });

  it('asks a student for her course and a graduate for her occupation (FR-2.1)', async () => {
    const { set, fixture, page } = await render();
    const label = () => page.querySelector('label[for="course-or-occupation"]')!.textContent;
    const yearLabel = () => page.querySelector('label[for="graduation-year"]')!.textContent;

    set('stage', 'student');
    await fixture.whenStable();
    expect(label()).toContain('Course of study');
    expect(yearLabel()).toContain('Expected year of graduation');

    set('stage', 'graduate');
    await fixture.whenStable();
    expect(label()).toContain('Occupation');
    expect(yearLabel()).toContain('Year of graduation');
  });

  it('uploads the photo when chosen, then sends the details trimmed with the photo’s path', async () => {
    const { fillIn, send, registered, text } = await render();
    await fillIn();

    expect(profile.uploadPhoto).toHaveBeenCalledOnce();
    expect(text()).toContain('Photo uploaded.');
    await send();

    expect(profile.register).toHaveBeenCalledWith({
      firstNames: 'Ama Serwaa',
      surname: 'Mensah',
      dateOfBirth: '1998-03-01',
      stage: 'graduate',
      courseOrOccupation: 'Civil engineer',
      graduationYear: 2020,
      photoPath: 'photos/ama/1234.jpg',
      privacyConsent: true,
      constitutionVersionId: 'v2',
    });
    expect(registered).toHaveBeenCalledOnce();
  });

  describe('consent and the constitution (NKB-303)', () => {
    it('cannot be sent without both ticks, saying so beside each (FR-2.7, FR-6.8)', async () => {
      const { fillIn, set, send, text } = await render();
      await fillIn();
      set('privacyConsent', false);
      set('constitutionAccepted', false);
      await send();

      expect(text()).toContain('Tick to agree to the privacy notice');
      expect(text()).toContain('Read the constitution and tick to agree');
      expect(profile.register).not.toHaveBeenCalled();
    });

    it('links the privacy notice in a new tab, so the form is kept', async () => {
      const { page } = await render();
      const link = page.querySelector<HTMLAnchorElement>('a[href="/privacy"]')!;

      expect(link.target).toBe('_blank');
      expect(page.textContent).toContain('mentor directory');
    });

    it('names the version to accept and shows its text in a dialog', async () => {
      const { page, fixture, text } = await render();

      expect(text()).toContain('I have read and agree to the constitution (version 2.0)');
      page.querySelector<HTMLButtonElement>('.read-constitution')!.click();
      await fixture.whenStable();

      expect(document.body.textContent).toContain('The association is called Nkabom, version 2.0.');
      expect(constitution.loadVersion).toHaveBeenCalledWith('v2');
    });

    it('shows a newer version to accept when one was published while filling in the form', async () => {
      profile.register.mockRejectedValueOnce(
        new ApiError(
          409,
          'A new version of the constitution has been published.',
          'constitution-changed',
        ),
      );
      const { fillIn, set, send, text } = await render();
      await fillIn();
      publishedVersion('v3', '3.0');
      await send();

      expect(text()).toContain('A new version of the constitution has been published.');
      expect(text()).toContain('agree to the constitution (version 3.0)');
      set('constitutionAccepted', true);
      await send();
      expect(profile.register).toHaveBeenLastCalledWith(
        expect.objectContaining({ constitutionVersionId: 'v3' }),
      );
    });

    it('cannot be sent before a constitution is published', async () => {
      constitution.loadIndex.mockResolvedValue(null);
      const { page, text } = await render();

      expect(text()).toContain('Registration opens once the constitution has been published');
      expect(page.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    });

    it('offers to try again when the constitution cannot be loaded', async () => {
      constitution.loadIndex.mockRejectedValueOnce(new Error('offline'));
      const { page, fixture, text } = await render();

      expect(text()).toContain('The constitution could not be loaded');
      page.querySelector<HTMLButtonElement>('button.link')!.click();
      await fixture.whenStable();
      expect(text()).toContain('agree to the constitution (version 2.0)');
    });
  });

  it('shows why the Worker refused the registration, and stays on the form', async () => {
    profile.register.mockRejectedValue(new ApiError(409, 'You have already registered'));
    const { fillIn, send, registered, page } = await render();
    await fillIn();
    await send();

    expect(page.querySelector('[role="alert"]')?.textContent).toContain(
      'You have already registered',
    );
    expect(registered).not.toHaveBeenCalled();
  });

  it('shows why a photo could not be uploaded, and does not send without one', async () => {
    profile.uploadPhoto.mockRejectedValue(new ApiError(400, 'Photos must be 5 MB or smaller'));
    const { fillIn, send, text } = await render();
    await fillIn();

    expect(text()).toContain('Photos must be 5 MB or smaller');
    await send();
    expect(profile.register).not.toHaveBeenCalled();
  });

  it('lets members choose photos of up to 15 MB, as they are resized before uploading (NKB-302)', async () => {
    const { page, text } = await render();
    const picker = page.querySelector('p-fileupload input[type=file]') as HTMLInputElement;

    expect(text()).toContain('JPG, PNG or WebP, up to 15 MB.');
    expect(picker.accept).toBe('image/jpeg,image/png,image/webp');
    expect(MAX_CHOSEN_PHOTO_BYTES).toBe(15 * 1024 * 1024);
  });

  it('says so when the chosen file cannot be opened as a photo (NKB-302)', async () => {
    profile.uploadPhoto.mockRejectedValue(new UnreadablePhotoError());
    const { fillIn, text } = await render();
    await fillIn();

    expect(text()).toContain('This photo could not be opened. Try another one.');
  });

  describe('editing a profile (NKB-304)', () => {
    const member: MemberRecord = {
      firstNames: 'Ama Serwaa',
      surname: 'Mensah',
      dateOfBirth: '1998-03-01',
      stage: 'graduate',
      courseOrOccupation: 'Civil engineer',
      graduationYear: 2020,
      photoPath: 'photos/ama/old.jpg',
      status: 'active',
      createdAt: new Date(2026, 0, 1),
      updatedAt: new Date(2026, 0, 1),
    };
    const editing = () => render(member, 'https://worker.test/photos/ama/old.jpg?sig=x');

    it('starts with the saved details and photo, without the ticks or the constitution', async () => {
      const { page, text } = await editing();

      expect(page.querySelector<HTMLInputElement>('#first-names')!.value).toBe('Ama Serwaa');
      expect(page.querySelector<HTMLInputElement>('#course-or-occupation')!.value).toBe(
        'Civil engineer',
      );
      expect(page.querySelector<HTMLImageElement>('.photo-preview')!.src).toBe(
        'https://worker.test/photos/ama/old.jpg?sig=x',
      );
      expect(page.querySelector('#privacy-consent')).toBeNull();
      expect(text()).not.toContain('constitution');
      expect(text()).not.toContain('Photo uploaded');
      expect(constitution.loadIndex).not.toHaveBeenCalled();
      expect(text()).toContain('Save changes');
    });

    it('sends only the fields that changed, trimmed', async () => {
      const { page, fixture, send, saved } = await editing();
      const input = page.querySelector<HTMLInputElement>('#surname')!;
      input.value = ' Owusu ';
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
      await send();

      expect(profile.edit).toHaveBeenCalledWith({ surname: 'Owusu' });
      expect(profile.register).not.toHaveBeenCalled();
      expect(saved).toHaveBeenCalledOnce();
    });

    it('sends a new photo once it has uploaded', async () => {
      const { internals, fixture, send, text } = await editing();
      await internals.uploadPhoto({
        files: [new File(['photo'], 'new.jpg', { type: 'image/jpeg' })],
      });
      await fixture.whenStable();
      expect(text()).toContain('New photo uploaded. Save to keep it.');
      await send();

      expect(profile.edit).toHaveBeenCalledWith({ photoPath: 'photos/ama/1234.jpg' });
    });

    it('keeps the saved photo when a new one fails to upload', async () => {
      profile.uploadPhoto.mockRejectedValue(new ApiError(400, 'Photos must be 5 MB or smaller'));
      const { internals, fixture, send, page } = await editing();
      await internals.uploadPhoto({
        files: [new File(['photo'], 'new.jpg', { type: 'image/jpeg' })],
      });
      await fixture.whenStable();

      expect(page.querySelector<HTMLImageElement>('.photo-preview')!.src).toContain('old.jpg');
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
      await send();
      expect(profile.edit).toHaveBeenCalledWith({});
    });

    it('saves with nothing changed, which confirms the details (FR-2.5)', async () => {
      const { send, saved } = await editing();
      await send();

      expect(profile.edit).toHaveBeenCalledWith({});
      expect(saved).toHaveBeenCalledOnce();
    });

    it('checks each field as at registration (FR-2.2)', async () => {
      const { page, fixture, send, text } = await editing();
      const input = page.querySelector<HTMLInputElement>('#first-names')!;
      input.value = '  ';
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
      await send();

      expect(text()).toContain('Enter your first name or names.');
      expect(profile.edit).not.toHaveBeenCalled();
    });

    it('shows why the Worker refused, and stays on the form', async () => {
      profile.edit.mockRejectedValue(new ApiError(403, 'Your profile cannot be changed'));
      const { send, text, saved } = await editing();
      await send();

      expect(text()).toContain('Your profile cannot be changed');
      expect(saved).not.toHaveBeenCalled();
    });

    it('can be left without saving', async () => {
      const { page, cancelled } = await editing();
      [...page.querySelectorAll('button')].find((b) => b.textContent?.includes('Cancel'))!.click();

      expect(cancelled).toHaveBeenCalledOnce();
      expect(profile.edit).not.toHaveBeenCalled();
    });

    describe('by an admin (NKB-402)', () => {
      const saveChanges = vi.fn();

      async function asAdmin() {
        saveChanges.mockReset().mockResolvedValue(undefined);
        const fixture = TestBed.createComponent(ProfileForm);
        fixture.componentRef.setInput('member', member);
        fixture.componentRef.setInput('admin', true);
        fixture.componentRef.setInput('saveChanges', saveChanges);
        await fixture.whenStable();
        const page = fixture.nativeElement as HTMLElement;
        const saved = vi.fn();
        fixture.componentInstance.saved.subscribe(saved);
        const type = async (id: string, value: string) => {
          const input = page.querySelector<HTMLInputElement>(`#${id}`)!;
          input.value = value;
          input.dispatchEvent(new Event('input'));
          await fixture.whenStable();
        };
        const send = async () => {
          page.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit'));
          await fixture.whenStable();
        };
        const text = () => page.textContent!.replace(/\s+/g, ' ');
        return { page, type, send, text, saved };
      }

      it('leaves out the photo, which only the member changes', async () => {
        const { page, text } = await asAdmin();

        expect(page.querySelector('p-fileupload')).toBeNull();
        expect(text()).not.toContain('Profile photo');
        expect(text()).toContain('Student or working?');
        expect(page.querySelector('#first-names')!.getAttribute('autocomplete')).toBe('off');
      });

      it('saves the changed fields through saveChanges, not the member’s own edit', async () => {
        const { type, send, saved } = await asAdmin();
        await type('surname', ' Owusu ');
        await send();

        expect(saveChanges).toHaveBeenCalledWith({ surname: 'Owusu' });
        expect(profile.edit).not.toHaveBeenCalled();
        expect(saved).toHaveBeenCalledOnce();
      });

      it('speaks of the member, not to them', async () => {
        const { type, send, text } = await asAdmin();
        await type('first-names', ' ');
        await send();

        expect(text()).toContain('Enter their first name or names.');
        expect(saveChanges).not.toHaveBeenCalled();
      });

      it('shows why the Worker refused, and stays on the form', async () => {
        const { type, send, text, saved } = await asAdmin();
        saveChanges.mockRejectedValue(new ApiError(400, 'Graduation year must be from 1990'));
        await type('surname', 'Owusu');
        await send();

        expect(text()).toContain('Graduation year must be from 1990');
        expect(saved).not.toHaveBeenCalled();
      });
    });
  });
});

describe('isoDate', () => {
  it('gives the day on the device, not in UTC', () => {
    expect(isoDate(new Date(1998, 2, 1, 0, 30))).toBe('1998-03-01');
    expect(isoDate(new Date(2004, 1, 29, 23, 59))).toBe('2004-02-29');
  });
});
