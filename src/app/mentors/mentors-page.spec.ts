import { TestBed } from '@angular/core/testing';

import { Accounts } from '../core/accounts';
import { ApiError } from '../core/api';
import { Directory, type Mentor } from '../core/directory';
import { Mentorships, type MyRequest } from '../core/mentorships';
import { MentorsPage } from './mentors-page';

describe('MentorsPage (NKB-601)', () => {
  const surnames = ['Mensah', 'Owusu', 'Boateng', 'Asante', 'Osei'];
  const fields = ['Nursing', 'Civil engineer', 'Accountant'];
  /** 30 members, in name order Asante, Boateng, Mensah, Osei, Owusu. */
  const all: Mentor[] = Array.from({ length: 30 }, (_, i) => ({
    uid: `m${i}`,
    firstNames: `Member${String(i).padStart(2, '0')}`,
    surname: surnames[i % 5],
    photoPath: i === 0 ? '' : `photos/m${i}/1.jpg`,
    courseOrOccupation: fields[i % 3],
    graduationYear: 2000 + (i % 2),
  }));
  const directory = { list: vi.fn(), photoUrls: vi.fn() };
  const mentorships = { mine: vi.fn(), request: vi.fn() };

  beforeEach(() => {
    directory.list.mockReset().mockResolvedValue(all);
    directory.photoUrls
      .mockReset()
      .mockImplementation(async (uids: string[]) =>
        Object.fromEntries(uids.map((uid) => [uid, `https://worker.test/${uid}?sig=x`])),
      );
    mentorships.mine.mockReset().mockResolvedValue([]);
    mentorships.request.mockReset().mockImplementation(async (mentorUid: string) => ({
      id: 'new',
      mentorUid,
      status: 'pending',
      declinedAt: null,
    }));
    TestBed.configureTestingModule({
      providers: [
        { provide: Directory, useValue: directory },
        { provide: Mentorships, useValue: mentorships },
        { provide: Accounts, useValue: { currentUser: async () => ({ uid: 'm5' }) } },
      ],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(MentorsPage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    const names = () => [...page.querySelectorAll('.card .name')].map((h) => h.textContent!.trim());
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const type = async (selector: string, value: string) => {
      const input = page.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await settle();
    };
    return { fixture, page, text, names, type, settle };
  }

  it('shows the first page in name order, with a count', async () => {
    const { text, names } = await render();

    expect(text()).toContain('30 members.');
    expect(names()).toHaveLength(24);
    expect(names()[0]).toBe('Member03 Asante');
    expect(text()).toContain('1 to 24 of 30');
  });

  it('shows only name, photo, course or occupation and graduation year (FR-5.2)', async () => {
    const { page } = await render();
    const card = [...page.querySelectorAll('.card')].find((c) =>
      c.textContent!.includes('Member03 Asante'),
    )!;

    expect(card.querySelector('img')?.getAttribute('src')).toBe('https://worker.test/m3?sig=x');
    expect(card.querySelector('img')?.getAttribute('alt')).toBe('Photo of Member03 Asante');
    // Each piece of text the card shows about the member, and nothing else; beside it only the
    // button to ask them (NKB-602).
    const details = [...card.querySelectorAll('.details > *')];
    expect(details.map((el) => el.textContent!.trim())).toEqual([
      'Member03 Asante',
      'Nursing',
      'Class of 2001',
      'Ask to be my mentor',
    ]);
    expect(details[3].tagName).toBe('BUTTON');
  });

  it('fetches photo links for the members on the page only, in one call', async () => {
    await render();

    expect(directory.photoUrls).toHaveBeenCalledTimes(1);
    const [uids] = directory.photoUrls.mock.calls[0] as [string[]];
    expect(uids).toHaveLength(23);
    // Member00 has no photo, so nothing is asked for her.
    expect(uids).not.toContain('m0');
  });

  it('marks the signed-in member', async () => {
    const { page } = await render();
    const mine = [...page.querySelectorAll('.card')].find((c) =>
      c.textContent!.includes('Member05 Mensah'),
    )!;

    expect(mine.textContent).toContain('You');
  });

  it('searches by name', async () => {
    const { text, names, type } = await render();

    await type('#mentor-search', 'member07');

    expect(names()).toEqual(['Member07 Boateng']);
    expect(text()).toContain('1 of 30 members match.');
  });

  it('filters by course or occupation, from any part of it', async () => {
    const { names, type } = await render();

    await type('#field-filter', 'nurs');

    expect(names()).toHaveLength(10);
    expect(names()).toContain('Member03 Asante');
  });

  it('clears the search and filters', async () => {
    const { page, text, type, settle } = await render();
    await type('#mentor-search', 'nobody');
    expect(text()).toContain('No members match.');

    page.querySelector<HTMLButtonElement>('button.link')!.click();
    await settle();

    expect(text()).toContain('30 members.');
  });

  it('says when the directory is empty', async () => {
    directory.list.mockResolvedValue([]);
    const { text } = await render();

    expect(text()).toContain('No members in the directory yet.');
  });

  it('says the directory waits for approval when the rules refuse it', async () => {
    directory.list.mockRejectedValue({ code: 'permission-denied' });
    const { text } = await render();

    expect(text()).toContain('The directory is for approved members.');
  });

  it('offers to try again when it cannot be read', async () => {
    directory.list.mockRejectedValueOnce({ code: 'unavailable' });
    const { page, text, settle } = await render();
    expect(text()).toContain('Nkabom could not be reached');

    page.querySelector<HTMLButtonElement>('.actions button')!.click();
    await settle();

    expect(text()).toContain('30 members.');
  });

  describe('asking to be a mentee (FR-5.4, FR-5.10, NKB-602)', () => {
    /** The card of the member with this name. */
    const cardOf = (page: HTMLElement, name: string) =>
      [...page.querySelectorAll<HTMLElement>('.card')].find((c) => c.textContent!.includes(name))!;
    const askButton = (card: HTMLElement) =>
      [...card.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        b.textContent!.includes('Ask to be my mentor'),
      );
    const dialogText = () => document.body.querySelector('.p-dialog')?.textContent ?? '';

    async function openDialog(name: string) {
      const rendered = await render();
      askButton(cardOf(rendered.page, name))!.click();
      await rendered.settle();
      const textarea = document.body.querySelector<HTMLTextAreaElement>('#mentorship-message')!;
      const send = async (value: string) => {
        textarea.value = value;
        textarea.dispatchEvent(new Event('input'));
        await rendered.settle();
        [...document.body.querySelectorAll<HTMLButtonElement>('.p-dialog button')]
          .find((b) => b.textContent!.includes('Send request'))!
          .click();
        await rendered.settle();
      };
      return { ...rendered, send };
    }

    it('offers to ask every other member, not on your own card', async () => {
      const { page } = await render();

      expect(askButton(cardOf(page, 'Member03 Asante'))).toBeDefined();
      expect(askButton(cardOf(page, 'Member05 Mensah'))).toBeUndefined();
    });

    it('offers no one to ask to someone not in the directory, such as an admin', async () => {
      TestBed.overrideProvider(Accounts, { useValue: { currentUser: async () => ({ uid: 'x' }) } });
      const { page } = await render();

      expect(page.querySelectorAll('.card button')).toHaveLength(0);
    });

    it('sends the message, then marks the card and says so', async () => {
      const { page, send, text } = await openDialog('Member03 Asante');
      expect(dialogText()).toContain('Ask Member03 Asante to be your mentor');

      await send('  Could you guide me?  ');

      expect(mentorships.request).toHaveBeenCalledWith('m3', 'Could you guide me?');
      expect(text()).toContain('Your request was sent to Member03 Asante.');
      expect(cardOf(page, 'Member03 Asante').textContent).toContain('Request sent');
      // One request at a time: no one else is offered.
      expect(page.querySelectorAll('.card button')).toHaveLength(0);
      expect(text()).toContain('Your request to Member03 Asante is waiting for an answer.');
    });

    it('asks for a message before sending', async () => {
      const { send } = await openDialog('Member03 Asante');

      await send('   ');

      expect(mentorships.request).not.toHaveBeenCalled();
      expect(dialogText()).toContain('Write a message to send with your request.');
    });

    it("shows the Worker's reason when it refuses", async () => {
      mentorships.request.mockRejectedValue(new ApiError(409, 'You already have a mentor'));
      const { send } = await openDialog('Member03 Asante');

      await send('Hello');

      expect(dialogText()).toContain('You already have a mentor');
    });

    it('marks your mentor, and offers no one else', async () => {
      const accepted: MyRequest = {
        id: 'r',
        mentorUid: 'm3',
        status: 'accepted',
        declinedAt: null,
      };
      mentorships.mine.mockResolvedValue([accepted]);
      const { page, text } = await render();

      expect(cardOf(page, 'Member03 Asante').textContent).toContain('Your mentor');
      expect(text()).toContain('Your mentor is Member03 Asante.');
      expect(page.querySelectorAll('.card button')).toHaveLength(0);
    });

    it('says why no one is offered when the mentor asked has left the directory', async () => {
      const waiting: MyRequest = {
        id: 'r',
        mentorUid: 'gone',
        status: 'pending',
        declinedAt: null,
      };
      mentorships.mine.mockResolvedValue([waiting]);
      const { page, text } = await render();

      expect(text()).toContain(
        'Your request to a member no longer in the directory is waiting for an answer.',
      );
      expect(page.querySelectorAll('.card button')).toHaveLength(0);
    });

    it('says when a mentor who declined can be asked again', async () => {
      const declinedAt = new Date(2026, 11, 20);
      const declined: MyRequest = { id: 'r', mentorUid: 'm3', status: 'declined', declinedAt };
      mentorships.mine.mockResolvedValue([declined]);
      vi.useFakeTimers({ now: new Date(2026, 11, 22), toFake: ['Date'] });
      try {
        const { page } = await render();
        const card = cardOf(page, 'Member03 Asante');

        expect(card.textContent).toContain('You can ask again from 19 January 2027.');
        expect(askButton(card)).toBeUndefined();
        expect(askButton(cardOf(page, 'Member08 Asante'))).toBeDefined();
      } finally {
        vi.useRealTimers();
      }
    });

    it('still shows the directory, without asking, if your requests cannot be read', async () => {
      mentorships.mine.mockRejectedValue({ code: 'unavailable' });
      const { page, text } = await render();

      expect(text()).toContain('30 members.');
      expect(page.querySelectorAll('.card button')).toHaveLength(0);
    });
  });
});
