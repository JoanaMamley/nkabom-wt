import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Accounts } from '../core/accounts';
import { ApiError } from '../core/api';
import { Directory, type Mentor } from '../core/directory';
import { type Mentorship, Mentorships } from '../core/mentorships';
import { MentorshipsPage } from './mentorships-page';

function mentor(uid: string, firstNames: string, surname: string): Mentor {
  return {
    uid,
    firstNames,
    surname,
    photoPath: `photos/${uid}/1.jpg`,
    courseOrOccupation: 'Nursing',
    graduationYear: 2010,
  };
}

function mentorship(id: string, changes: Partial<Mentorship>): Mentorship {
  return {
    id,
    menteeUid: 'ama',
    mentorUid: 'kofi',
    message: 'Could you guide me?',
    status: 'pending',
    requestedAt: new Date(2026, 11, 1),
    respondedAt: null,
    declinedAt: null,
    responseNote: '',
    ...changes,
  };
}

describe('MentorshipsPage (NKB-603)', () => {
  const all = [
    mentor('ama', 'Ama', 'Mensah'),
    mentor('kofi', 'Kofi', 'Owusu'),
    mentor('yaa', 'Yaa', 'Asante'),
    mentor('esi', 'Esi', 'Boateng'),
  ];
  const directory = { list: vi.fn(), photoUrls: vi.fn() };
  const mentorships = { mine: vi.fn(), received: vi.fn(), respond: vi.fn() };
  let me = 'kofi';

  beforeEach(() => {
    me = 'kofi';
    directory.list.mockReset().mockResolvedValue(all);
    directory.photoUrls
      .mockReset()
      .mockImplementation(async (uids: string[]) =>
        Object.fromEntries(uids.map((uid) => [uid, `https://worker.test/${uid}`])),
      );
    mentorships.mine.mockReset().mockResolvedValue([]);
    mentorships.received.mockReset().mockResolvedValue([]);
    mentorships.respond.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Directory, useValue: directory },
        { provide: Mentorships, useValue: mentorships },
        { provide: Accounts, useValue: { currentUser: async () => ({ uid: me }) } },
      ],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(MentorshipsPage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const text = () => document.body.textContent!.replace(/\s+/g, ' ');
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const button = (label: string) =>
      [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent!.trim() === label,
      )!;
    const click = async (label: string) => {
      button(label).click();
      await settle();
    };
    return { fixture, page, text, settle, button, click };
  }

  it('shows a waiting request with the mentee’s name, details, photo and message', async () => {
    mentorships.received.mockResolvedValue([mentorship('m1', {})]);

    const { page, text } = await render();

    expect(text()).toContain('Requests to you');
    expect(text()).toContain('Ama Mensah');
    expect(text()).toContain('Class of 2010');
    expect(text()).toContain('Could you guide me?');
    expect(page.querySelector<HTMLImageElement>('img.photo')!.src).toBe('https://worker.test/ama');
  });

  it('accepts a request with a note, and lists the mentee', async () => {
    mentorships.received.mockResolvedValue([mentorship('m1', {})]);
    const { text, click, settle } = await render();

    await click('Accept');
    const note = document.body.querySelector<HTMLTextAreaElement>('#answer-note')!;
    note.value = 'Happy to help.';
    note.dispatchEvent(new Event('input'));
    await settle();
    await click('Accept request');

    expect(mentorships.respond).toHaveBeenCalledWith('m1', true, 'Happy to help.');
    expect(text()).toContain('You are now Ama Mensah’s mentor.');
    expect(text()).toContain('No requests are waiting for your answer.');
    expect(text()).toContain('Your mentee since');
  });

  it('declines a request without a note', async () => {
    mentorships.received.mockResolvedValue([mentorship('m1', {})]);
    const { text, click } = await render();

    await click('Decline');
    expect(text()).toContain('can ask you again after 30 days');
    await click('Decline request');

    expect(mentorships.respond).toHaveBeenCalledWith('m1', false, '');
    expect(text()).toContain('You declined Ama Mensah’s request.');
    expect(text()).toContain('You have no mentees yet.');
  });

  it('reads the requests again if one was already answered, as from another tab', async () => {
    mentorships.received
      .mockResolvedValueOnce([mentorship('m1', {})])
      .mockResolvedValueOnce([mentorship('m1', { status: 'accepted', respondedAt: new Date() })]);
    mentorships.respond.mockRejectedValue(
      new ApiError(409, 'You have already accepted this request', 'already-answered'),
    );
    const { text, click } = await render();

    await click('Decline');
    await click('Decline request');

    expect(text()).toContain('You have already accepted this request.');
    expect(text()).toContain('Your mentee since');
  });

  it('shows the Worker’s reason when it refuses, keeping the dialog open', async () => {
    mentorships.received.mockResolvedValue([mentorship('m1', {})]);
    mentorships.respond.mockRejectedValue(new ApiError(409, 'This member already has a mentor'));
    const { text, click } = await render();

    await click('Accept');
    await click('Accept request');

    expect(text()).toContain('This member already has a mentor');
    expect(document.body.querySelector('#answer-note')).not.toBeNull();
  });

  it('offers only Decline for a mentee no longer in the directory', async () => {
    mentorships.received.mockResolvedValue([mentorship('m1', { menteeUid: 'gone' })]);

    const { text, button } = await render();

    expect(text()).toContain('A member no longer in the directory');
    expect(button('Accept').disabled).toBe(true);
    expect(button('Decline').disabled).toBe(false);
  });

  it('shows the member the outcome of their requests, with the mentor’s note', async () => {
    me = 'ama';
    mentorships.mine.mockResolvedValue([
      mentorship('m1', {
        mentorUid: 'yaa',
        status: 'declined',
        requestedAt: new Date(2026, 10, 1),
        respondedAt: new Date(2026, 10, 2),
        declinedAt: new Date(2026, 10, 2),
        responseNote: 'I have too many mentees just now.',
      }),
      mentorship('m2', { mentorUid: 'kofi', status: 'accepted', respondedAt: new Date() }),
    ]);

    const { page, text } = await render();

    const cards = [...page.querySelectorAll('.card')].map((c) => c.textContent!);
    // Newest first.
    expect(cards[0]).toContain('Kofi Owusu');
    expect(cards[0]).toContain('Accepted');
    expect(cards[1]).toContain('Yaa Asante');
    expect(cards[1]).toContain('Declined');
    expect(cards[1]).toContain('Answered on 2 November 2026');
    expect(text()).toContain('I have too many mentees just now.');
  });

  it('points a member who has asked no one to the Mentors page', async () => {
    const { page } = await render();

    expect(page.querySelector('a[href="/mentors"]')).not.toBeNull();
  });

  it('says mentorships are for listed members to an admin', async () => {
    me = 'efua';

    const { text } = await render();

    expect(text()).toContain('Mentorships are for approved members listed on the Mentors page.');
    expect(text()).not.toContain('Requests to you');
  });

  it('says so when the rules refuse the requests', async () => {
    mentorships.received.mockRejectedValue({ code: 'permission-denied' });

    const { text } = await render();

    expect(text()).toContain('Mentorships are for approved members.');
  });
});
