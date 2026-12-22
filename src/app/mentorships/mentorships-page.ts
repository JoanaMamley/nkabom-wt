import { Component, computed, inject, OnInit, PendingTasks, signal } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ButtonDirective, ButtonLabel } from 'primeng/button';
import { Dialog } from 'primeng/dialog';
import { Tag } from 'primeng/tag';
import { Textarea } from 'primeng/textarea';

import { Accounts } from '../core/accounts';
import { ApiError } from '../core/api';
import { Directory, MAX_PHOTO_LINKS, type Mentor } from '../core/directory';
import { MAX_NOTE, type Mentorship, type MentorshipStatus, Mentorships } from '../core/mentorships';
import { SOMETHING_WENT_WRONG, UNREACHABLE } from '../core/messages';

type State = 'loading' | 'ready' | 'denied' | 'error';

/** How each status reads on the member's own requests, and its tag's colour. */
const STATUS: Record<
  MentorshipStatus,
  { label: string; severity: 'info' | 'success' | 'warn' | 'secondary' }
> = {
  pending: { label: 'Waiting for an answer', severity: 'info' },
  accepted: { label: 'Accepted', severity: 'success' },
  declined: { label: 'Declined', severity: 'warn' },
  cancelled: { label: 'Cancelled', severity: 'secondary' },
  ended: { label: 'Ended', severity: 'secondary' },
};

/** Newest first, by when the request was sent. */
function newestFirst(a: Mentorship, b: Mentorship): number {
  return (b.requestedAt?.getTime() ?? 0) - (a.requestedAt?.getTime() ?? 0);
}

/** The answer being given, while its dialog is open. */
interface Answering {
  request: Mentorship;
  accept: boolean;
}

/**
 * My mentorships (FR-5.5, NKB-603): the requests sent to the member, to accept or decline with an
 * optional note, their mentees, and the requests they sent, each with its outcome and the mentor's
 * note. Names, courses and photos come from the directory (Directory), as the requests name
 * members by user ID only. The Worker checks every answer: only the mentor may give it, and only
 * once. Contact details (NKB-604), cancelling and ending (NKB-605) come later.
 */
@Component({
  selector: 'app-mentorships-page',
  imports: [
    ButtonDirective,
    ButtonLabel,
    DatePipe,
    Dialog,
    FormsModule,
    NgTemplateOutlet,
    RouterLink,
    Tag,
    Textarea,
  ],
  templateUrl: './mentorships-page.html',
  styleUrl: './mentorships-page.scss',
})
export class MentorshipsPage implements OnInit {
  private readonly directory = inject(Directory);
  private readonly accounts = inject(Accounts);
  private readonly mentorships = inject(Mentorships);
  private readonly pendingTasks = inject(PendingTasks);

  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal<string>(SOMETHING_WENT_WRONG);
  private readonly members = signal<ReadonlyMap<string, Mentor>>(new Map());
  private readonly me = signal<string | null>(null);
  protected readonly sentRequests = signal<Mentorship[]>([]);
  protected readonly receivedRequests = signal<Mentorship[]>([]);

  /** Only members in the directory take part in mentorships (FR-5.1): not admins. */
  protected readonly listed = computed(() => {
    const me = this.me();
    return me !== null && this.members().has(me);
  });

  /** Requests to the member still waiting for their answer, oldest first, as asked. */
  protected readonly waiting = computed(() =>
    this.receivedRequests()
      .filter(({ status }) => status === 'pending')
      .sort((a, b) => -newestFirst(a, b)),
  );

  /** The member's mentees: the requests to them they accepted. */
  protected readonly mentees = computed(() =>
    this.receivedRequests()
      .filter(({ status }) => status === 'accepted')
      .sort(newestFirst),
  );

  /** The requests the member sent, newest first, each with its outcome. */
  protected readonly sent = computed(() => [...this.sentRequests()].sort(newestFirst));

  protected readonly statuses = STATUS;
  protected readonly maxNote = MAX_NOTE;

  protected readonly answering = signal<Answering | null>(null);
  protected readonly note = signal('');
  protected readonly saving = signal(false);
  protected readonly answerError = signal<string | null>(null);
  protected readonly answered = signal<string | null>(null);

  private readonly photos = signal<ReadonlyMap<string, string>>(new Map());

  ngOnInit(): void {
    void this.load();
  }

  /** Tracked, so the app is not stable (as tests wait for) until the requests have loaded. */
  protected async load(): Promise<void> {
    const done = this.pendingTasks.add();
    this.state.set('loading');
    try {
      const [all, user, sent, received] = await Promise.all([
        this.directory.list(),
        this.accounts.currentUser(),
        this.mentorships.mine(),
        this.mentorships.received(),
      ]);
      this.members.set(new Map(all.map((member) => [member.uid, member])));
      this.me.set(user?.uid ?? null);
      this.sentRequests.set(sent);
      this.receivedRequests.set(received);
      this.state.set('ready');
      this.fetchPhotos();
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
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

  /** The member with this user ID, or null if they are no longer in the directory. */
  protected member(uid: string): Mentor | null {
    return this.members().get(uid) ?? null;
  }

  protected name(uid: string): string {
    const member = this.member(uid);
    return member
      ? `${member.firstNames} ${member.surname}`
      : 'A member no longer in the directory';
  }

  protected photoUrl(uid: string): string | null {
    return this.photos().get(uid) ?? null;
  }

  protected openAnswer(request: Mentorship, accept: boolean): void {
    this.answering.set({ request, accept });
    this.note.set('');
    this.answerError.set(null);
    this.answered.set(null);
  }

  protected closeAnswer(): void {
    if (!this.saving()) {
      this.answering.set(null);
    }
  }

  /**
   * Sends the answer. If the Worker says the request was already answered, as from another tab,
   * the requests are read again to show where it stands.
   */
  protected async sendAnswer(): Promise<void> {
    const answering = this.answering();
    if (!answering || this.saving()) {
      return;
    }
    const { request, accept } = answering;
    // Taken now, so what is sent is what is shown afterwards, even if typed into meanwhile.
    const note = this.note().trim();
    const done = this.pendingTasks.add();
    this.saving.set(true);
    this.answerError.set(null);
    try {
      await this.mentorships.respond(request.id, accept, note);
      this.receivedRequests.update((requests) =>
        requests.map((each) =>
          each.id === request.id
            ? {
                ...each,
                status: accept ? 'accepted' : 'declined',
                respondedAt: new Date(),
                declinedAt: accept ? null : new Date(),
                responseNote: note,
              }
            : each,
        ),
      );
      const name = this.name(request.menteeUid);
      this.answered.set(
        accept ? `You are now ${name}’s mentor.` : `You declined ${name}’s request.`,
      );
      this.answering.set(null);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'already-answered') {
        this.answering.set(null);
        this.answered.set(error.message + '.');
        void this.reloadReceived();
        return;
      }
      this.answerError.set(error instanceof ApiError ? error.message : SOMETHING_WENT_WRONG);
    } finally {
      this.saving.set(false);
      done();
    }
  }

  private async reloadReceived(): Promise<void> {
    const done = this.pendingTasks.add();
    try {
      this.receivedRequests.set(await this.mentorships.received());
    } catch {
      // The page keeps what it had; the Worker still refuses a second answer.
    } finally {
      done();
    }
  }

  /** Links for the photos of the members the page names, in one call. */
  private fetchPhotos(): void {
    const uids = new Set([
      ...this.receivedRequests().map(({ menteeUid }) => menteeUid),
      ...this.sentRequests().map(({ mentorUid }) => mentorUid),
    ]);
    const wanted = [...uids]
      .filter((uid) => (this.member(uid)?.photoPath ?? '') !== '')
      .slice(0, MAX_PHOTO_LINKS);
    if (wanted.length === 0) {
      return;
    }
    void this.directory
      .photoUrls(wanted)
      .then((urls) => this.photos.set(new Map(Object.entries(urls))))
      // The page shows without photos.
      .catch(() => undefined);
  }
}
