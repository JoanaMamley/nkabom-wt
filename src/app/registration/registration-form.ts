import { Component, computed, DestroyRef, inject, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  type ValidationErrors,
  Validators,
} from '@angular/forms';
import { ButtonDirective, ButtonLabel } from 'primeng/button';
import { DatePicker } from 'primeng/datepicker';
import { FileUpload, type FileUploadHandlerEvent } from 'primeng/fileupload';
import { InputText } from 'primeng/inputtext';
import { Select } from 'primeng/select';
import { SelectButton } from 'primeng/selectbutton';

import { ApiError } from '../core/api';
import { SOMETHING_WENT_WRONG } from '../core/messages';
import { UnreadablePhotoError } from '../core/photo-resize';
import {
  EARLIEST_BIRTH_DATE,
  MAX_CHOSEN_PHOTO_BYTES,
  MAX_TEXT_LENGTH,
  MAX_YEARS_TO_GRADUATION,
  MIN_GRADUATION_YEAR,
  MyProfile,
  PHOTO_TYPES,
  type Stage,
} from '../core/profile';

/** The fields that can show an error. */
type Field =
  'firstNames' | 'surname' | 'dateOfBirth' | 'stage' | 'courseOrOccupation' | 'graduationYear';

const STAGE_OPTIONS: { label: string; value: Stage }[] = [
  { label: 'Student', value: 'student' },
  { label: 'Graduate or working', value: 'graduate' },
];

/**
 * The registration form a member fills in after their first login (FR-2.1, NKB-301): their name,
 * date of birth, whether they are a student or working, their course or occupation, graduation
 * year and photo. Each field shows its problem beside it (FR-2.2), and the Worker checks them all
 * again (worker/src/members.ts). The photo uploads as soon as it is chosen, so the form sends only
 * where it was stored. Sending it makes the member pending (FR-2.9).
 *
 * The photo is resized in the browser before it uploads (NKB-302, core/photo-resize.ts). Still to
 * come: the consent and constitution ticks (NKB-303).
 */
@Component({
  selector: 'app-registration-form',
  imports: [
    ButtonDirective,
    ButtonLabel,
    DatePicker,
    FileUpload,
    InputText,
    ReactiveFormsModule,
    Select,
    SelectButton,
  ],
  templateUrl: './registration-form.html',
  styleUrl: './registration-form.scss',
})
export class RegistrationForm {
  private readonly profile = inject(MyProfile);
  private readonly fb = inject(NonNullableFormBuilder);

  /** Emitted once the Worker has accepted the registration. */
  readonly registered = output<void>();

  protected readonly maxTextLength = MAX_TEXT_LENGTH;
  protected readonly stageOptions = STAGE_OPTIONS;
  protected readonly photoTypes = PHOTO_TYPES.join(',');
  protected readonly maxPhotoBytes = MAX_CHOSEN_PHOTO_BYTES;
  protected readonly earliestBirthDate = localDate(EARLIEST_BIRTH_DATE);
  protected readonly latestBirthDate = yesterday();
  /** Where the calendar opens before a date is chosen, nearer most members' birthdays than today. */
  protected readonly calendarStart = localDate('2000-01-01');
  /** Every year FR-2.2 allows, latest first. */
  protected readonly graduationYears = graduationYears();

  // DatePicker, SelectButton and Select give null while nothing is chosen.
  protected readonly form = this.fb.group({
    firstNames: ['', [Validators.required, Validators.maxLength(MAX_TEXT_LENGTH), notBlank]],
    surname: ['', [Validators.required, Validators.maxLength(MAX_TEXT_LENGTH), notBlank]],
    dateOfBirth: this.fb.control<Date | null>(null, birthDate),
    stage: this.fb.control<Stage | null>(null, Validators.required),
    courseOrOccupation: [
      '',
      [Validators.required, Validators.maxLength(MAX_TEXT_LENGTH), notBlank],
    ],
    graduationYear: this.fb.control<number | null>(null, graduationYear),
  });

  private readonly stage = toSignal(this.form.controls.stage.valueChanges, {
    initialValue: this.form.controls.stage.value,
  });
  /** FR-2.1: a student gives her course, a graduate her occupation. */
  protected readonly courseLabel = computed(() =>
    this.stage() === 'graduate' ? 'Occupation' : 'Course of study',
  );
  protected readonly yearLabel = computed(() =>
    this.stage() === 'student' ? 'Expected year of graduation' : 'Year of graduation',
  );

  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Where the chosen photo was stored, once it has uploaded. */
  protected readonly photoPath = signal<string | null>(null);
  /** The chosen photo, shown from the device while and after it uploads. */
  protected readonly photoPreview = signal<string | null>(null);
  protected readonly photoUploading = signal(false);
  protected readonly photoError = signal<string | null>(null);
  private readonly photoPicker = viewChild(FileUpload);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.revokePreview());
  }

  protected async uploadPhoto(event: FileUploadHandlerEvent): Promise<void> {
    const file = event.files[0];
    // Cleared at once, so choosing the same file again after a failure tries again.
    this.photoPicker()?.clear();
    if (!file) {
      return;
    }
    this.revokePreview();
    this.photoPreview.set(URL.createObjectURL(file));
    this.photoPath.set(null);
    this.photoError.set(null);
    this.photoUploading.set(true);
    try {
      this.photoPath.set(await this.profile.uploadPhoto(file));
    } catch (error) {
      this.revokePreview();
      this.photoError.set(
        error instanceof ApiError || error instanceof UnreadablePhotoError
          ? error.message
          : SOMETHING_WENT_WRONG,
      );
    }
    this.photoUploading.set(false);
  }

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    if (this.form.invalid || !this.photoPath() || this.photoUploading() || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);

    const value = this.form.getRawValue();
    try {
      await this.profile.register({
        firstNames: value.firstNames.trim(),
        surname: value.surname.trim(),
        dateOfBirth: isoDate(value.dateOfBirth!),
        stage: value.stage!,
        courseOrOccupation: value.courseOrOccupation.trim(),
        graduationYear: value.graduationYear!,
        photoPath: this.photoPath()!,
      });
      this.registered.emit();
    } catch (error) {
      this.error.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
    }
    this.busy.set(false);
  }

  /** Shown once the field has been left, or the form sent. */
  protected invalid(field: Field): boolean {
    const control = this.form.controls[field];
    return control.invalid && (control.touched || this.submitted());
  }

  protected photoMissing(): boolean {
    return this.submitted() && !this.photoPath() && !this.photoUploading() && !this.photoError();
  }

  private revokePreview(): void {
    const preview = this.photoPreview();
    if (preview) {
      URL.revokeObjectURL(preview);
      this.photoPreview.set(null);
    }
  }
}

/** Spaces alone are not a name. */
function notBlank(control: AbstractControl<string>): ValidationErrors | null {
  return control.value.trim() ? null : { blank: true };
}

/** FR-2.2: a real date in the past, from 1900. DatePicker gives null for a date it cannot read. */
function birthDate(control: AbstractControl<Date | null>): ValidationErrors | null {
  const date = control.value;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return { required: true };
  }
  const day = isoDate(date);
  return day >= EARLIEST_BIRTH_DATE && day < isoDate(new Date()) ? null : { range: true };
}

/** FR-2.2: from 1990 to 8 years from now. */
function graduationYear(control: AbstractControl<number | null>): ValidationErrors | null {
  const year = control.value;
  if (year === null) {
    return { required: true };
  }
  const last = new Date().getFullYear() + MAX_YEARS_TO_GRADUATION;
  return Number.isInteger(year) && year >= MIN_GRADUATION_YEAR && year <= last
    ? null
    : { range: true };
}

function graduationYears(): number[] {
  const last = new Date().getFullYear() + MAX_YEARS_TO_GRADUATION;
  return Array.from({ length: last - MIN_GRADUATION_YEAR + 1 }, (_, i) => last - i);
}

/**
 * A date as YYYY-MM-DD from its day on this device. Not toISOString, which gives the UTC day and
 * would move a birthday back a day east of Greenwich.
 */
export function isoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Midnight on a YYYY-MM-DD day on this device. */
function localDate(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}

function yesterday(): Date {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - 1);
  return date;
}
