import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';

import { Constitution } from '../core/constitution';
import { ConstitutionPage } from './constitution-page';

describe('ConstitutionPage (NKB-701)', () => {
  const summary = (id: string, version: string) => ({
    id,
    version,
    effectiveDate: '2026-12-01',
    summary: 'Changes.',
    publishedAt: new Date(),
    publishedBy: 'Efua Asante',
  });
  const constitution = { loadIndex: vi.fn(), loadVersion: vi.fn() };

  beforeEach(() => {
    constitution.loadIndex.mockReset().mockResolvedValue({
      current: summary('v2', '2.0'),
      versions: [summary('v2', '2.0'), summary('v1', '1.0')],
    });
    constitution.loadVersion
      .mockReset()
      .mockImplementation(async (id: string) =>
        id === 'v9'
          ? null
          : { ...summary(id, id === 'v2' ? '2.0' : '1.0'), text: `# Article 1\nText of ${id}.` },
      );
  });

  async function render(id: string | null = null) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Constitution, useValue: constitution },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap(id ? { id } : {}) } },
        },
      ],
    });
    const fixture = TestBed.createComponent(ConstitutionPage);
    await fixture.whenStable();
    return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
  }

  it('shows the current version with its number and effective date', async () => {
    const text = await render();

    expect(text).toContain('Version 2.0, in effect from 1 December 2026.');
    expect(text).toContain('Text of v2.');
    expect(text).not.toContain('earlier version');
    expect(text).toContain('Download PDF');
  });

  it('says so before the first version is published', async () => {
    constitution.loadIndex.mockResolvedValue(null);

    expect(await render()).toContain('The constitution has not been published yet.');
  });

  it('shows an earlier version from the admins’ archive, saying so (NKB-702)', async () => {
    const text = await render('v1');

    expect(text).toContain('An earlier version, no longer in use.');
    expect(text).toContain('Version 1.0');
    expect(text).toContain('Text of v1.');
    expect(text).toContain('Back to constitution versions');
  });

  it('says when there is no such version', async () => {
    expect(await render('v9')).toContain('There is no such version of the constitution.');
  });

  it('offers to try again when it cannot be loaded', async () => {
    constitution.loadIndex.mockRejectedValue(new Error('offline'));

    expect(await render()).toContain('Try again');
  });
});
