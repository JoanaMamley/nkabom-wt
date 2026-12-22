import { TestBed } from '@angular/core/testing';

import { Accounts } from '../core/accounts';
import { Directory, type Mentor } from '../core/directory';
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

  beforeEach(() => {
    directory.list.mockReset().mockResolvedValue(all);
    directory.photoUrls
      .mockReset()
      .mockImplementation(async (uids: string[]) =>
        Object.fromEntries(uids.map((uid) => [uid, `https://worker.test/${uid}?sig=x`])),
      );
    TestBed.configureTestingModule({
      providers: [
        { provide: Directory, useValue: directory },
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
    // Each piece of text the card shows, and nothing else.
    expect([...card.querySelectorAll('.details > *')].map((el) => el.textContent!.trim())).toEqual([
      'Member03 Asante',
      'Nursing',
      'Class of 2001',
    ]);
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
});
