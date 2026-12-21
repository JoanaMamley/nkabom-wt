import { TestBed } from '@angular/core/testing';

import { Api } from './api';
import { Constitution, highlight, parseConstitution, toIndex, toVersion } from './constitution';
import { FIRESTORE_LOADER } from './firebase';

describe('parseConstitution (FR-6.2)', () => {
  it('splits the text into articles and their sections, with paragraphs', () => {
    const parsed = parseConstitution(
      [
        'We, the alumnae,',
        'agree as follows.',
        '',
        '# Article 1: Name',
        'Before any section.',
        '## Section 1.1',
        'First paragraph.',
        '',
        '',
        'Second paragraph.',
        '## Section 1.2  ',
        '# Article 2: Members',
        '(a) one',
        '(b) two',
      ].join('\r\n'),
    );

    expect(parsed).toEqual({
      preamble: ['We, the alumnae,\nagree as follows.'],
      articles: [
        {
          id: 'article-1',
          title: 'Article 1: Name',
          paragraphs: ['Before any section.'],
          sections: [
            {
              id: 'article-1-section-1',
              title: 'Section 1.1',
              paragraphs: ['First paragraph.', 'Second paragraph.'],
            },
            { id: 'article-1-section-2', title: 'Section 1.2', paragraphs: [] },
          ],
        },
        {
          id: 'article-2',
          title: 'Article 2: Members',
          paragraphs: ['(a) one\n(b) two'],
          sections: [],
        },
      ],
    });
  });

  it('keeps a section heading before any article as text, so nothing is lost', () => {
    expect(parseConstitution('## Stray\n# Article 1').preamble).toEqual(['Stray']);
  });

  it('needs a space after the marks, as the Worker does', () => {
    expect(parseConstitution('#hashtag').articles).toEqual([]);
  });
});

describe('highlight', () => {
  it('marks each match, ignoring case, and keeps the text as written', () => {
    expect(highlight('Members and members.', 'MEMBER')).toEqual([
      { text: 'Member', match: true },
      { text: 's and ', match: false },
      { text: 'member', match: true },
      { text: 's.', match: false },
    ]);
  });

  it('treats the search as plain text', () => {
    expect(highlight('a.b (c)', '(c)')).toEqual([
      { text: 'a.b ', match: false },
      { text: '(c)', match: true },
    ]);
  });

  it('marks nothing without a search', () => {
    expect(highlight('text', '')).toEqual([{ text: 'text', match: false }]);
  });
});

describe('Constitution', () => {
  const published = { toDate: () => new Date('2026-11-20T10:00:00Z') };
  const summary = {
    id: 'v1',
    version: '1.0',
    effectiveDate: '2026-12-01',
    summary: 'First.',
    publishedAt: published,
    publishedByUid: 'efua',
  };

  it('reads the current version and the list with their times as dates', () => {
    const index = toIndex({ current: summary, versions: [summary, { ...summary, id: 'v0' }] });

    expect(index.current).toEqual({ ...summary, publishedAt: published.toDate() });
    expect(index.versions.map(({ id }) => id)).toEqual(['v1', 'v0']);
  });

  it('gives no publisher for a version saved before the ID was recorded', () => {
    const older: Record<string, unknown> = { ...summary };
    delete older['publishedByUid'];
    const index = toIndex({ current: older, versions: [older] });

    expect(index.current.publishedByUid).toBeNull();
  });

  it('reads one version with its text', () => {
    const { id, ...fields } = summary;

    expect(toVersion(id, { ...fields, text: '# Article 1' })).toEqual({
      ...summary,
      publishedAt: published.toDate(),
      text: '# Article 1',
    });
  });

  it('publishes through the Worker', async () => {
    const api = { post: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: Api, useValue: api },
        { provide: FIRESTORE_LOADER, useValue: vi.fn() },
      ],
    });
    const version = { version: '2.0', effectiveDate: '2027-01-01', summary: 'S', text: '# A' };
    await TestBed.inject(Constitution).publish(version);

    expect(api.post).toHaveBeenCalledWith('/v1/constitution', version);
  });
});
