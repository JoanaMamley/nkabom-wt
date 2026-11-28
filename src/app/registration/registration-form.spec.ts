import { TestBed } from '@angular/core/testing';

import { ApiError } from '../core/api';
import { UnreadablePhotoError } from '../core/photo-resize';
import { MAX_CHOSEN_PHOTO_BYTES, MyProfile } from '../core/profile';
import { isoDate, RegistrationForm } from './registration-form';

/** The parts of the form the tests reach into: PrimeNG's date picker and lists are set directly. */
interface FormInternals {
  form: { controls: Record<string, { setValue(value: unknown): void; markAsTouched(): void }> };
  uploadPhoto(event: { files: File[] }): Promise<void>;
}

describe('RegistrationForm (NKB-301)', () => {
  const profile = { register: vi.fn(), uploadPhoto: vi.fn() };
  const thisYear = new Date().getFullYear();

  beforeEach(() => {
    profile.register.mockReset().mockResolvedValue(undefined);
    profile.uploadPhoto.mockReset().mockResolvedValue('photos/ama/1234.jpg');
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
    TestBed.configureTestingModule({
      imports: [RegistrationForm],
      providers: [{ provide: MyProfile, useValue: profile }],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(RegistrationForm);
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
      await fixture.whenStable();
    };
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    return { fixture, page, set, send, fillIn, text, registered, internals };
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
    });
    expect(registered).toHaveBeenCalledOnce();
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
});

describe('isoDate', () => {
  it('gives the day on the device, not in UTC', () => {
    expect(isoDate(new Date(1998, 2, 1, 0, 30))).toBe('1998-03-01');
    expect(isoDate(new Date(2004, 1, 29, 23, 59))).toBe('2004-02-29');
  });
});
