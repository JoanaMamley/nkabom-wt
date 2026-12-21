import { TestBed } from '@angular/core/testing';

import { ConstitutionReader } from './constitution-reader';

const TEXT = [
  'We, the alumnae of WomensTrust,',
  '# Article 1: Name',
  'The association is called Nkabom.',
  '## Section 1.1: Seal',
  'The seal shows two hands.',
  '# Article 2: Members',
  'Every alumna may join.',
  '## Section 2.1: Dues',
  'There are no dues.',
].join('\n');

describe('ConstitutionReader (NKB-701)', () => {
  async function render(text = TEXT, printable = true) {
    const fixture = TestBed.createComponent(ConstitutionReader);
    fixture.componentRef.setInput('text', text);
    fixture.componentRef.setInput('printable', printable);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const search = async (term: string) => {
      const input = page.querySelector<HTMLInputElement>('input[type="search"]')!;
      input.value = term;
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    const text$ = () => page.querySelector('.text')!.textContent!.replace(/\s+/g, ' ');
    return { fixture, page, search, text: text$ };
  }

  it('shows the text by article and section, with headings (FR-6.2)', async () => {
    const { page, text } = await render();

    expect([...page.querySelectorAll('.text h2')].map((h) => h.textContent!.trim())).toEqual([
      'Article 1: Name',
      'Article 2: Members',
    ]);
    expect([...page.querySelectorAll('.text h3')].map((h) => h.textContent!.trim())).toEqual([
      'Section 1.1: Seal',
      'Section 2.1: Dues',
    ]);
    expect(text()).toContain('We, the alumnae of WomensTrust,');
  });

  it('lists every article and section in the contents, each jumping to it', async () => {
    const { page } = await render();
    const links = [...page.querySelectorAll<HTMLAnchorElement>('nav a')];

    expect(links.map((a) => a.textContent!.trim())).toEqual([
      'Article 1: Name',
      'Section 1.1: Seal',
      'Article 2: Members',
      'Section 2.1: Dues',
    ]);
    const target = page.querySelector<HTMLElement>('#article-2-section-1')!;
    target.scrollIntoView = vi.fn();
    links[3].click();
    expect(target.scrollIntoView).toHaveBeenCalled();
  });

  it('clears a search hiding the article a contents link jumps to', async () => {
    const { page, fixture, search, text } = await render();
    await search('dues');
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;

    page.querySelector<HTMLAnchorElement>('nav a[href="#article-1"]')!.click();
    await fixture.whenStable();

    expect(text()).toContain('The seal shows two hands.');
    expect(scrolled).toHaveBeenCalled();
  });

  it('shows only what matches a search, with each match marked (FR-6.3)', async () => {
    const { page, search, text } = await render();
    await search('DUES');

    expect(text()).toContain('There are no dues.');
    expect(text()).not.toContain('The seal shows two hands.');
    expect(text()).not.toContain('We, the alumnae');
    expect([...page.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Dues', 'dues']);
    expect(page.querySelector('[role="status"]')!.textContent).toContain('2 matches for “DUES”');
  });

  it('keeps the article heading of a matching section, for context', async () => {
    const { search, text } = await render();
    await search('seal');

    expect(text()).toContain('Article 1: Name');
    expect(text()).not.toContain('Article 2: Members');
  });

  it('says when nothing matches, and the search can be cleared', async () => {
    const { page, fixture, search, text } = await render();
    await search('elections');

    expect(page.querySelector('[role="status"]')!.textContent).toContain(
      'Nothing matches “elections”',
    );
    page.querySelector<HTMLButtonElement>('[role="status"] button')!.click();
    await fixture.whenStable();
    expect(text()).toContain('The seal shows two hands.');
  });

  it('waits for two letters before searching', async () => {
    const { search, text } = await render();
    await search('d');

    expect(text()).toContain('The seal shows two hands.');
  });

  it('downloads a PDF by printing the whole text, clearing any search first', async () => {
    const { page, fixture, search, text } = await render();
    await search('dues');
    // What was on screen when the print dialog opened.
    let printed = '';
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      printed = text();
    });

    page.querySelector<HTMLButtonElement>('.tools button')!.click();
    await fixture.whenStable();

    expect(print).toHaveBeenCalledOnce();
    expect(printed).toContain('The seal shows two hands.');
    print.mockRestore();
  });

  it('can leave out the download, as in the registration dialog', async () => {
    const { page } = await render(TEXT, false);

    expect(page.querySelector('.tools button')).toBeNull();
  });
});
