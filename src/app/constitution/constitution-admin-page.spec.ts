import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { ApiError } from '../core/api';
import { Constitution } from '../core/constitution';
import { ConstitutionAdminPage } from './constitution-admin-page';

/** The parts of the page the tests reach into: PrimeNG's date picker is set directly. */
interface PageInternals {
  form: { controls: Record<string, { setValue(value: unknown): void; markAsTouched(): void }> };
  loadFile(event: { files: File[] }): Promise<void>;
}

const TEXT = '# Article 1: Name\n## Section 1.1\nThe association is called Nkabom.';

describe('ConstitutionAdminPage (NKB-702)', () => {
  const summary = (id: string, version: string) => ({
    id,
    version,
    effectiveDate: '2026-12-01',
    summary: `What changed in ${version}.`,
    publishedAt: new Date(2026, 10, 20, 9, 30),
    publishedBy: 'Efua Asante',
  });
  const constitution = { loadIndex: vi.fn(), publish: vi.fn() };

  beforeEach(() => {
    constitution.loadIndex.mockReset().mockResolvedValue({
      current: summary('v2', '2.0'),
      versions: [summary('v2', '2.0'), summary('v1', '1.0')],
    });
    constitution.publish.mockReset().mockResolvedValue(summary('v3', '3.0'));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Constitution, useValue: constitution }],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  async function render() {
    const fixture = TestBed.createComponent(ConstitutionAdminPage);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const internals = fixture.componentInstance as unknown as PageInternals;
    const type = (id: string, value: string) => {
      const field = page.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      field.dispatchEvent(new Event('blur'));
    };
    const fillIn = async () => {
      type('constitution-version', ' 3.0 ');
      internals.form.controls['effectiveDate'].setValue(new Date(2027, 0, 1));
      type('change-summary', ' Adds dues. ');
      type('constitution-text', TEXT);
      await fixture.whenStable();
    };
    const send = async () => {
      page.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit'));
      await fixture.whenStable();
    };
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    return { fixture, page, internals, type, fillIn, send, text };
  }

  it('lists every version, newest first, marking the current one, each opening read-only', async () => {
    const { page, text } = await render();

    expect(text()).toContain('The current constitution is version 2.0');
    const items = [...page.querySelectorAll('.versions li')];
    expect(items.map((li) => li.querySelector('h3')!.textContent!.trim())).toEqual([
      'Version 2.0 Current',
      'Version 1.0',
    ]);
    expect(text()).toContain('In effect from 1 December 2026. Published 20 November 2026, 09:30');
    expect(text()).toContain('by Efua Asante');
    expect(text()).toContain('What changed in 1.0.');
    expect(items[1].querySelector('a')!.getAttribute('href')).toBe(
      '/admin/constitution/versions/v1',
    );
    // Nothing offers to change or delete a version (FR-6.5).
    expect(page.querySelector('.versions button')).toBeNull();
  });

  it('says when none has been published, as members cannot register until one is', async () => {
    constitution.loadIndex.mockResolvedValue(null);
    const { text } = await render();

    expect(text()).toContain('No constitution has been published yet.');
    expect(text()).toContain('None yet.');
  });

  it('publishes a version, trimmed, after confirming, then lists it (FR-6.4)', async () => {
    const { fillIn, send, text } = await render();
    await fillIn();
    constitution.loadIndex.mockResolvedValue({
      current: summary('v3', '3.0'),
      versions: [summary('v3', '3.0'), summary('v2', '2.0'), summary('v1', '1.0')],
    });
    await send();

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('cannot be changed'));
    expect(constitution.publish).toHaveBeenCalledWith({
      version: '3.0',
      effectiveDate: '2027-01-01',
      summary: 'Adds dues.',
      text: TEXT,
    });
    expect(text()).toContain('Version 3.0 is published and is now the current constitution.');
    expect(text()).toContain('The current constitution is version 3.0');
  });

  it('publishes nothing if the admin does not confirm', async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    const { fillIn, send } = await render();
    await fillIn();
    await send();

    expect(constitution.publish).not.toHaveBeenCalled();
  });

  it('asks for each field beside it when sent empty', async () => {
    const { send, text } = await render();
    await send();

    expect(text()).toContain('Enter the version number.');
    expect(text()).toContain('Enter the date this version takes effect');
    expect(text()).toContain('Say briefly what changed');
    expect(text()).toContain('Paste the text of the constitution.');
    expect(constitution.publish).not.toHaveBeenCalled();
  });

  it('needs at least one article, marked with "# "', async () => {
    const { type, fixture, text } = await render();
    type('constitution-text', 'Article 1\nNo marks.');
    await fixture.whenStable();

    expect(text()).toContain('Start each article on a line beginning “# ”.');
  });

  it('previews the contents as the text is typed', async () => {
    const { type, fixture, text } = await render();
    type('constitution-text', `${TEXT}\n# Article 2\n## Section 2.1\n## Section 2.2`);
    await fixture.whenStable();

    expect(text()).toContain('Preview: 2 articles, 3 sections');
  });

  it('loads the text from a file', async () => {
    const { internals, fixture, page } = await render();
    await internals.loadFile({ files: [new File([TEXT], 'constitution.md')] });
    await fixture.whenStable();

    expect(page.querySelector<HTMLTextAreaElement>('#constitution-text')!.value).toBe(TEXT);
  });

  it('shows why the Worker refused, keeping the form', async () => {
    constitution.publish.mockRejectedValue(
      new ApiError(409, 'Version 3.0 has already been published'),
    );
    const { fillIn, send, text, page } = await render();
    await fillIn();
    await send();

    expect(text()).toContain('Version 3.0 has already been published');
    expect(page.querySelector<HTMLInputElement>('#constitution-version')!.value).toBe(' 3.0 ');
  });
});
