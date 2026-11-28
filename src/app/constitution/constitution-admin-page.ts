import { DatePipe } from '@angular/common';
import {
  Component,
  computed,
  inject,
  OnInit,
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
import { DatePicker } from 'primeng/datepicker';
import { FileUpload, type FileUploadHandlerEvent } from 'primeng/fileupload';
import { InputText } from 'primeng/inputtext';
import { Panel } from 'primeng/panel';
import { Textarea } from 'primeng/textarea';

import { ApiError } from '../core/api';
import {
  Constitution,
  type ConstitutionIndex,
  MAX_CONSTITUTION_SUMMARY_LENGTH,
  MAX_CONSTITUTION_TEXT_LENGTH,
  MAX_CONSTITUTION_VERSION_LENGTH,
  parseConstitution,
} from '../core/constitution';
import { SOMETHING_WENT_WRONG, UNREACHABLE } from '../core/messages';
import { isoDate } from '../core/dates';
import { ConstitutionReader } from './constitution-reader';

type Field = 'version' | 'effectiveDate' | 'summary' | 'text';
type State = 'loading' | 'ready' | 'error';

/** The text files a constitution can be loaded from. */
const TEXT_FILES = '.txt,.md,text/plain,text/markdown';
/** A text file this big is far over the text limit already. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/**
 * Where admins publish a new version of the constitution and read the earlier ones (FR-6.4 to
 * FR-6.6, NKB-702). The text is pasted, or loaded from a text file, with "# " before each article
 * and "## " before each section; a preview shows the contents and text as members will see them.
 * Publishing makes the version current at once. The archive lists every version, each opening
 * read-only: nothing here, or in the Worker (worker/src/constitution.ts), edits or deletes one.
 */
@Component({
  selector: 'app-constitution-admin-page',
  imports: [
    ButtonDirective,
    ButtonLabel,
    ConstitutionReader,
    DatePicker,
    DatePipe,
    FileUpload,
    InputText,
    Panel,
    ReactiveFormsModule,
    RouterLink,
    Textarea,
  ],
  templateUrl: './constitution-admin-page.html',
  styleUrl: './constitution-admin-page.scss',
})
export class ConstitutionAdminPage implements OnInit {
  private readonly constitution = inject(Constitution);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly maxVersionLength = MAX_CONSTITUTION_VERSION_LENGTH;
  protected readonly maxSummaryLength = MAX_CONSTITUTION_SUMMARY_LENGTH;
  protected readonly maxTextLength = MAX_CONSTITUTION_TEXT_LENGTH;
  protected readonly textFiles = TEXT_FILES;
  protected readonly maxFileBytes = MAX_FILE_BYTES;
  protected readonly unreachable = UNREACHABLE;

  protected readonly form = this.fb.group({
    version: [
      '',
      [Validators.required, Validators.maxLength(MAX_CONSTITUTION_VERSION_LENGTH), notBlank],
    ],
    effectiveDate: this.fb.control<Date | null>(null, Validators.required),
    summary: [
      '',
      [Validators.required, Validators.maxLength(MAX_CONSTITUTION_SUMMARY_LENGTH), notBlank],
    ],
    text: [
      '',
      [Validators.required, Validators.maxLength(MAX_CONSTITUTION_TEXT_LENGTH), hasArticle],
    ],
  });

  protected readonly text = toSignal(this.form.controls.text.valueChanges, { initialValue: '' });
  /** The contents as the text stands, for the preview. */
  protected readonly outline = computed(() => parseConstitution(this.text()));
  protected readonly sectionCount = computed(() =>
    this.outline().articles.reduce((count, article) => count + article.sections.length, 0),
  );

  protected readonly state = signal<State>('loading');
  protected readonly index = signal<ConstitutionIndex | null>(null);
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly done = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly fileError = signal<string | null>(null);
  private readonly filePicker = viewChild(FileUpload);

  ngOnInit(): void {
    // Tracked, so the app is not stable (as tests wait for) until the page has settled.
    void this.pendingTasks.run(() => this.load());
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      this.index.set(await this.constitution.loadIndex());
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  /** Puts a text file's contents in the text box, replacing what was there. */
  protected async loadFile(event: FileUploadHandlerEvent): Promise<void> {
    const file = event.files[0];
    this.filePicker()?.clear();
    if (!file) {
      return;
    }
    this.fileError.set(null);
    try {
      const control = this.form.controls.text;
      control.setValue(await readText(file));
      control.markAsTouched();
    } catch {
      this.fileError.set(`${file.name} could not be read.`);
    }
  }

  protected async publish(): Promise<void> {
    this.submitted.set(true);
    this.done.set(null);
    if (this.form.invalid || this.busy()) {
      return;
    }
    const value = this.form.getRawValue();
    const version = value.version.trim();
    if (
      !confirm(
        `Publish version ${version}? It becomes the current constitution at once, and it cannot be changed or deleted afterwards.`,
      )
    ) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.constitution.publish({
        version,
        effectiveDate: isoDate(value.effectiveDate!),
        summary: value.summary.trim(),
        text: value.text,
      });
      this.form.reset();
      this.submitted.set(false);
      this.done.set(`Version ${version} is published and is now the current constitution.`);
      this.index.set(await this.constitution.loadIndex().catch(() => this.index()));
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
}

/** A file's text. FileReader rather than Blob.text(), which iPhones have only from iOS 14. */
function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

function notBlank(control: AbstractControl<string>): ValidationErrors | null {
  return control.value.trim() ? null : { blank: true };
}

// FR-6.2: the page is organised by article, so the text needs at least one, as the Worker checks.
function hasArticle(control: AbstractControl<string>): ValidationErrors | null {
  return !control.value.trim() || /^# +\S/m.test(control.value) ? null : { noArticle: true };
}
