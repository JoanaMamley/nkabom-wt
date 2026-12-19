import {
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  type OnInit,
  output,
  PendingTasks,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  type ValidationErrors,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ButtonDirective, ButtonLabel } from 'primeng/button';
import { Checkbox } from 'primeng/checkbox';
import { DatePicker } from 'primeng/datepicker';
import { Dialog } from 'primeng/dialog';
import { FileUpload, type FileUploadHandlerEvent } from 'primeng/fileupload';
import { InputText } from 'primeng/inputtext';
import { Select } from 'primeng/select';
import { SelectButton } from 'primeng/selectbutton';

import { ApiError } from '../core/api';
import { Constitution, type ConstitutionVersion } from '../core/constitution';
import { ConstitutionReader } from '../constitution/constitution-reader';
import { isoDate } from '../core/dates';
import { SOMETHING_WENT_WRONG, UNREACHABLE } from '../core/messages';
import { UnreadablePhotoError } from '../core/photo-resize';
import {
  CONSTITUTION_CHANGED,
  EARLIEST_BIRTH_DATE,
  MAX_CHOSEN_PHOTO_BYTES,
  MAX_TEXT_LENGTH,
  MAX_YEARS_TO_GRADUATION,
  type MemberDetails,
  type MemberRecord,
  MIN_GRADUATION_YEAR,
  MyProfile,
  PHOTO_TYPES,
  type Stage,
} from '../core/profile';

/** The fields that can show an error. */
type Field =
  | 'firstNames'
  | 'surname'
  | 'dateOfBirth'
  | 'stage'
  | 'courseOrOccupation'
  | 'graduationYear'
  | 'privacyConsent'
  | 'constitutionAccepted';

/**
 * - loading: until the current constitution is known.
 * - ready: there is one to accept.
 * - none: none has been published, so registration cannot open yet (FR-6.8).
 * - error: it could not be loaded.
 */
type ConstitutionState = 'loading' | 'ready' | 'none' | 'error';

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
 * The photo is resized in the browser before it uploads (NKB-302, core/photo-resize.ts).
 *
 * Two ticks end the form (NKB-303): consent to the privacy notice (FR-2.7), linked in a new tab
 * so the form is kept, and acceptance of the current constitution (FR-6.8), which opens in a
 * dialog to read. The form sends the ID of the version on show; the Worker refuses it if a newer
 * one has been published since, and the form then shows the new one to accept.
 *
 * Given a member's profile, it edits it instead (FR-2.4, NKB-304): the fields start with their
 * details and photo, the ticks are left out, and saving sends only the fields that changed. With
 * none changed it still saves, which moves the last-updated time on (FR-2.5).
 */
@Component({
  selector: 'app-profile-form',
  imports: [
    ButtonDirective,
    ButtonLabel,
    Checkbox,
    ConstitutionReader,
    DatePicker,
    Dialog,
    FileUpload,
    InputText,
    ReactiveFormsModule,
    RouterLink,
    Select,
    SelectButton,
  ],
  templateUrl: './profile-form.html',
  styleUrl: './profile-form.scss',
})
export class ProfileForm implements OnInit {
  private readonly profile = inject(MyProfile);
  private readonly constitution = inject(Constitution);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly pendingTasks = inject(PendingTasks);

  /** The profile to edit (NKB-304). Without one, the form registers a new member. */
  readonly member = input<MemberRecord | null>(null);
  /** A link to the member's photo, shown until they choose another. */
  readonly photoUrl = input<string | null>(null);
  /**
   * An admin editing the member's record (FR-3.8, NKB-402): the photo is left out, as only the
   * member changes it, the wording is about the member rather than to them, and the changes go
   * to saveChanges instead of the member's own edit.
   */
  readonly admin = input(false);
  /** Saves an admin's edit: given the fields that changed, never the photo. */
  readonly saveChanges = input<((changes: Partial<MemberDetails>) => Promise<void>) | null>(null);

  /** Emitted once the Worker has accepted the registration. */
  readonly registered = output<void>();
  /** Emitted once the Worker has saved the edited details. */
  readonly saved = output<void>();
  /** Emitted when the member leaves an edit without saving. */
  readonly cancelled = output<void>();

  protected readonly editing = computed(() => this.member() !== null);
  /** Whose details the messages speak of. */
  protected readonly whose = computed(() => (this.admin() ? 'their' : 'your'));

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
    privacyConsent: [false, Validators.requiredTrue],
    constitutionAccepted: [false, Validators.requiredTrue],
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

  /** The constitution to accept: the current version with its text, loaded with the form. */
  protected readonly constitutionState = signal<ConstitutionState>('loading');
  protected readonly constitutionVersion = signal<ConstitutionVersion | null>(null);
  protected readonly constitutionOpen = signal(false);
  protected readonly unreachable = UNREACHABLE;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.revokePreview());
  }

  ngOnInit(): void {
    const member = this.member();
    if (!member) {
      // Tracked, so the app is not stable (as tests wait for) until it has loaded.
      void this.pendingTasks.run(() => this.loadConstitution());
      return;
    }
    this.form.patchValue({
      firstNames: member.firstNames,
      surname: member.surname,
      dateOfBirth: localDate(member.dateOfBirth),
      stage: member.stage,
      courseOrOccupation: member.courseOrOccupation,
      graduationYear: member.graduationYear,
    });
    // Consent and the constitution were given at registration; NKB-703 handles new versions.
    this.form.controls.privacyConsent.disable();
    this.form.controls.constitutionAccepted.disable();
    this.showSavedPhoto();
  }

  /** The member's saved photo, when editing. */
  private showSavedPhoto(): void {
    const member = this.member();
    if (member) {
      this.photoPath.set(member.photoPath);
      this.photoPreview.set(this.photoUrl());
    }
  }

  /** Whether the photo on show was uploaded just now, rather than saved before. */
  protected readonly photoIsNew = computed(
    () => this.photoPath() !== null && this.photoPath() !== this.member()?.photoPath,
  );

  /** Loads the current constitution, text and all, so the dialog opens at once. */
  protected async loadConstitution(): Promise<void> {
    this.constitutionState.set('loading');
    try {
      const index = await this.constitution.loadIndex();
      const version = index && (await this.constitution.loadVersion(index.current.id));
      this.constitutionVersion.set(version);
      this.constitutionState.set(version ? 'ready' : 'none');
    } catch {
      this.constitutionState.set('error');
    }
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
      // When editing, the saved photo stays.
      this.showSavedPhoto();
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
    const member = this.member();
    const constitution = this.constitutionVersion();
    if (
      this.form.invalid ||
      (!this.admin() && !this.photoPath()) ||
      this.photoUploading() ||
      this.busy() ||
      (!member && !constitution)
    ) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);

    const value = this.form.getRawValue();
    const details: MemberDetails = {
      firstNames: value.firstNames.trim(),
      surname: value.surname.trim(),
      dateOfBirth: isoDate(value.dateOfBirth!),
      stage: value.stage!,
      courseOrOccupation: value.courseOrOccupation.trim(),
      graduationYear: value.graduationYear!,
      photoPath: this.photoPath() ?? member?.photoPath ?? '',
    };
    try {
      if (member) {
        const changes = changedDetails(member, details);
        const save = this.saveChanges();
        if (this.admin()) {
          // Never the member's own edit, which would change the admin's account instead.
          if (!save) {
            throw new Error('An admin edit needs saveChanges');
          }
          delete changes.photoPath;
          await save(changes);
        } else {
          await this.profile.edit(changes);
        }
        this.saved.emit();
      } else {
        await this.profile.register({
          ...details,
          privacyConsent: true,
          constitutionVersionId: constitution!.id,
        });
        this.registered.emit();
      }
    } catch (error) {
      this.error.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
      // A newer version was published while the member filled in the form: show that one, to
      // read and tick again.
      if (error instanceof ApiError && error.code === CONSTITUTION_CHANGED) {
        this.form.controls.constitutionAccepted.setValue(false);
        await this.loadConstitution();
      }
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
      // Only a chosen photo has an object URL to release; a saved one is a link.
      if (preview.startsWith('blob:')) {
        URL.revokeObjectURL(preview);
      }
      this.photoPreview.set(null);
    }
  }
}

/** The details that differ from the saved profile, so an edit sends only what changed. */
function changedDetails(member: MemberRecord, details: MemberDetails): Partial<MemberDetails> {
  return Object.fromEntries(
    Object.entries(details).filter(
      ([field, value]) => member[field as keyof MemberDetails] !== value,
    ),
  ) as Partial<MemberDetails>;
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
