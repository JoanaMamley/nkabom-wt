import {
  Component,
  computed,
  effect,
  inject,
  OnInit,
  PendingTasks,
  signal,
  untracked,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ButtonDirective, ButtonLabel } from 'primeng/button';
import { Dialog } from 'primeng/dialog';
import { InputText } from 'primeng/inputtext';
import { Paginator, type PaginatorState } from 'primeng/paginator';
import { Select } from 'primeng/select';
import { Tag } from 'primeng/tag';
import { Textarea } from 'primeng/textarea';

import { Accounts } from '../core/accounts';
import { ApiError } from '../core/api';
import {
  Directory,
  filterMentors,
  MAX_PHOTO_LINKS,
  type Mentor,
  sortMentors,
} from '../core/directory';
import { graduationYears } from '../core/members';
import {
  askState,
  type AskState,
  MAX_MESSAGE,
  Mentorships,
  type MyRequest,
} from '../core/mentorships';
import { SOMETHING_WENT_WRONG, UNREACHABLE } from '../core/messages';

type State = 'loading' | 'ready' | 'denied' | 'error';

/** Members a page shows: a full grid of one, two, three or four columns. */
export const MENTORS_PER_PAGE = 24;

/**
 * Photo links last 10 minutes (worker/src/directory.ts). A photo already on the screen stays
 * shown once loaded; one shown later gets a new link if its link is older than this.
 */
const PHOTO_LINK_MS = 8 * 60 * 1000;

interface PhotoLink {
  url: string;
  at: number;
}

/**
 * The mentor directory (FR-5.1 to FR-5.3, NKB-601): every approved member's name, photo, course or
 * occupation and graduation year, in name order, never their date of birth or contact details.
 * Members search by name, and filter by course or occupation and by graduation year. The
 * directory is read in one go (Directory) and the rest happens in the browser; photos are fetched
 * for the members on the page only, in one call.
 *
 * An approved member asks another to be their mentor from their card (FR-5.4, NKB-602), with a
 * message. The developer decided a mentee has one mentor and one request waiting at a time, so
 * once a member has either, the cards say so instead of offering to ask, and a mentor who
 * declined can be asked again after 30 days (FR-5.10). The Worker checks all of it again.
 */
@Component({
  selector: 'app-mentors-page',
  imports: [
    ButtonDirective,
    ButtonLabel,
    DatePipe,
    Dialog,
    FormsModule,
    InputText,
    Paginator,
    Select,
    Tag,
    Textarea,
  ],
  templateUrl: './mentors-page.html',
  styleUrl: './mentors-page.scss',
})
export class MentorsPage implements OnInit {
  private readonly directory = inject(Directory);
  private readonly accounts = inject(Accounts);
  private readonly mentorships = inject(Mentorships);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly perPage = MENTORS_PER_PAGE;
  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal<string>(SOMETHING_WENT_WRONG);
  protected readonly all = signal<Mentor[]>([]);
  /** The signed-in member, marked "You" in the directory. */
  protected readonly me = signal<string | null>(null);

  protected readonly search = signal('');
  protected readonly field = signal('');
  protected readonly graduationYear = signal<number | null>(null);
  protected readonly first = signal(0);

  protected readonly yearOptions = computed(() => graduationYears(this.all()));

  /** The members the search and filters let through, in name order. */
  protected readonly shown = computed(() =>
    sortMentors(
      filterMentors(this.all(), {
        search: this.search(),
        field: this.field(),
        graduationYear: this.graduationYear(),
      }),
    ),
  );

  protected readonly page = computed(() =>
    this.shown().slice(this.first(), this.first() + MENTORS_PER_PAGE),
  );

  protected readonly filtered = computed(
    () =>
      this.search().trim() !== '' || this.field().trim() !== '' || this.graduationYear() !== null,
  );

  /**
   * The member's own requests as a mentee; null if they could not be read, when no one is offered
   * to ask, as the limits cannot be told.
   */
  protected readonly requests = signal<MyRequest[] | null>(null);
  protected readonly maxMessage = MAX_MESSAGE;

  /** Only members in the directory may ask (FR-5.1): not admins, who are not in it. */
  protected readonly canAsk = computed(
    () => this.requests() !== null && this.all().some(({ uid }) => uid === this.me()),
  );

  /**
   * The member's mentor, or the mentor their waiting request is to, for the note above, which
   * says why no one else is offered. The name is null for a member no longer in the directory,
   * as when deactivated, whose card is not shown.
   */
  protected readonly current = computed(() => {
    const open = this.requests()?.find(
      ({ status }) => status === 'accepted' || status === 'pending',
    );
    if (!open) {
      return null;
    }
    const mentor = this.all().find(({ uid }) => uid === open.mentorUid);
    return { status: open.status, name: mentor ? this.name(mentor) : null };
  });

  /** The member being asked, while the dialog is open. */
  protected readonly asking = signal<Mentor | null>(null);
  protected readonly message = signal('');
  protected readonly sending = signal(false);
  protected readonly sendError = signal<string | null>(null);
  protected readonly sent = signal<string | null>(null);

  private readonly photos = signal<ReadonlyMap<string, PhotoLink>>(new Map());
  private readonly fetching = new Set<string>();

  constructor() {
    // Fetch links for the photos on the page whenever it changes.
    effect(() => {
      const mentors = this.page();
      untracked(() => this.fetchPhotos(mentors));
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  /** Tracked, so the app is not stable (as tests wait for) until the directory has loaded. */
  protected async load(): Promise<void> {
    const done = this.pendingTasks.add();
    this.state.set('loading');
    try {
      const [all, user, requests] = await Promise.all([
        this.directory.list(),
        this.accounts.currentUser(),
        // Without them the directory still shows, only without asking.
        this.mentorships.mine().catch(() => null),
      ]);
      this.all.set(all);
      this.me.set(user?.uid ?? null);
      this.requests.set(requests);
      this.state.set('ready');
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      // The rules refuse anyone not approved (firestore.rules), as the page's guard does, and an
      // admin whose sign-in has ended.
      if (code === 'permission-denied') {
        this.state.set('denied');
        return;
      }
      this.loadError.set(code === 'unavailable' ? UNREACHABLE : SOMETHING_WENT_WRONG);
      this.state.set('error');
    } finally {
      done();
    }
  }

  /** What the member may do about this mentor; null on their own card, or if they cannot ask. */
  protected ask(mentor: Mentor): AskState | null {
    const requests = this.requests();
    if (!this.canAsk() || !requests || mentor.uid === this.me()) {
      return null;
    }
    return askState(requests, mentor.uid, Date.now());
  }

  protected openAsk(mentor: Mentor): void {
    this.asking.set(mentor);
    this.message.set('');
    this.sendError.set(null);
    this.sent.set(null);
  }

  protected closeAsk(): void {
    if (!this.sending()) {
      this.asking.set(null);
    }
  }

  /** Sends the request. The Worker may refuse it, saying why, which the dialog shows. */
  protected async sendAsk(): Promise<void> {
    const mentor = this.asking();
    const message = this.message().trim();
    if (!mentor || this.sending()) {
      return;
    }
    if (message === '') {
      this.sendError.set('Write a message to send with your request.');
      return;
    }
    const done = this.pendingTasks.add();
    this.sending.set(true);
    this.sendError.set(null);
    try {
      const request = await this.mentorships.request(mentor.uid, message);
      this.requests.update((requests) => [...(requests ?? []), request]);
      this.sent.set(
        `Your request was sent to ${this.name(mentor)}. You will see their answer on My mentorships.`,
      );
      this.asking.set(null);
    } catch (error) {
      this.sendError.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
    } finally {
      this.sending.set(false);
      done();
    }
  }

  protected name(mentor: Mentor): string {
    return `${mentor.firstNames} ${mentor.surname}`;
  }

  protected photoUrl(mentor: Mentor): string | null {
    return this.photos().get(mentor.uid)?.url ?? null;
  }

  // Each change to the search or a filter goes back to the first page.
  protected setSearch(value: string): void {
    this.search.set(value);
    this.first.set(0);
  }

  protected setField(value: string): void {
    this.field.set(value);
    this.first.set(0);
  }

  protected setGraduationYear(value: number | null): void {
    this.graduationYear.set(value ?? null);
    this.first.set(0);
  }

  protected clearFilters(): void {
    this.search.set('');
    this.field.set('');
    this.graduationYear.set(null);
    this.first.set(0);
  }

  protected onPage(event: PaginatorState): void {
    this.first.set(event.first ?? 0);
  }

  private fetchPhotos(mentors: readonly Mentor[]): void {
    const now = Date.now();
    const wanted = mentors
      .filter((mentor) => {
        const link = this.photos().get(mentor.uid);
        // A member without a photo has nothing to fetch.
        return (
          mentor.photoPath !== '' &&
          !this.fetching.has(mentor.uid) &&
          !(link && now - link.at < PHOTO_LINK_MS)
        );
      })
      .map(({ uid }) => uid)
      .slice(0, MAX_PHOTO_LINKS);
    if (wanted.length === 0) {
      return;
    }
    wanted.forEach((uid) => this.fetching.add(uid));
    void this.directory
      .photoUrls(wanted)
      .then((urls) =>
        this.photos.update((photos) => {
          const next = new Map(photos);
          const at = Date.now();
          for (const [uid, url] of Object.entries(urls)) {
            next.set(uid, { url, at });
          }
          return next;
        }),
      )
      // The cards show without photos.
      .catch(() => undefined)
      .finally(() => wanted.forEach((uid) => this.fetching.delete(uid)));
  }
}
