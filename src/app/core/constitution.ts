import { inject, Injectable } from '@angular/core';

import { Api } from './api';
import { FIRESTORE_LOADER } from './firebase';

// The constitution (FR-6, NKB-701, NKB-702), as the Worker keeps it (ConstitutionIndex and
// ConstitutionVersion in worker/src/model.ts). The app reads it from Firestore, where every
// logged-in account may, and publishes only through the Worker.

/** The limits the Worker checks (worker/src/model.ts). */
export const MAX_CONSTITUTION_VERSION_LENGTH = 40;
export const MAX_CONSTITUTION_SUMMARY_LENGTH = 1000;
export const MAX_CONSTITUTION_TEXT_LENGTH = 300_000;

/** A Firestore Timestamp, as the app's reads give it. */
interface Timestamp {
  toDate(): Date;
}

/** One published version, without its text. */
export interface ConstitutionVersionSummary {
  /** Its document ID in constitutionVersions. */
  id: string;
  version: string;
  /** YYYY-MM-DD. */
  effectiveDate: string;
  summary: string;
  publishedAt: Date;
  /**
   * The publishing admin's user ID, for admins to look up (users is theirs to read); null for a
   * version saved before it was recorded. Never a name or email, as every account reads this.
   */
  publishedByUid: string | null;
}

/** The current version, which is the latest published, and every version newest first. */
export interface ConstitutionIndex {
  current: ConstitutionVersionSummary;
  versions: ConstitutionVersionSummary[];
}

/** One version with its text, marked up with "# " for articles and "## " for sections. */
export interface ConstitutionVersion extends ConstitutionVersionSummary {
  text: string;
}

/** What POST /v1/constitution takes. */
export interface NewConstitutionVersion {
  version: string;
  /** YYYY-MM-DD. */
  effectiveDate: string;
  summary: string;
  text: string;
}

@Injectable({ providedIn: 'root' })
export class Constitution {
  private readonly api = inject(Api);
  private readonly loadFirestore = inject(FIRESTORE_LOADER);

  /** The current version and the list of all of them, or null before the first is published. */
  async loadIndex(): Promise<ConstitutionIndex | null> {
    const data = await this.read('constitution', 'current');
    return data && toIndex(data);
  }

  /** One version with its text, or null if there is none with that ID. */
  async loadVersion(id: string): Promise<ConstitutionVersion | null> {
    const data = await this.read('constitutionVersions', id);
    return data && toVersion(id, data);
  }

  /**
   * The ID of the version an admin last accepted (FR-6.11, NKB-703), from their own users record,
   * which they may read; null if none. A member's comes with their profile.
   */
  async acceptedByAdmin(uid: string): Promise<string | null> {
    const accepted = (await this.read('users', uid))?.['constitutionVersionId'];
    return typeof accepted === 'string' ? accepted : null;
  }

  /** The account accepts the current version (FR-6.9, NKB-703), given by its ID. */
  async accept(versionId: string): Promise<void> {
    await this.api.post('/v1/constitution/accept', { versionId });
  }

  /** An admin publishes a new version (NKB-702), which becomes the current one. */
  publish(version: NewConstitutionVersion): Promise<ConstitutionVersionSummary> {
    return this.api.post('/v1/constitution', version);
  }

  private async read(collection: string, id: string): Promise<Record<string, unknown> | null> {
    const [firestore, { doc, getDoc }] = await Promise.all([
      this.loadFirestore(),
      import('./firestore'),
    ]);
    const snapshot = await getDoc(doc(firestore, collection, id));
    return snapshot.exists() ? snapshot.data() : null;
  }
}

/** constitution/current as Firestore gives it, with its times as Dates. */
export function toIndex(data: Record<string, unknown>): ConstitutionIndex {
  const versions = (data['versions'] as Record<string, unknown>[]).map(summaryOf);
  return { current: summaryOf(data['current'] as Record<string, unknown>), versions };
}

/** A constitutionVersions document as Firestore gives it, with its time as a Date. */
export function toVersion(id: string, data: Record<string, unknown>): ConstitutionVersion {
  return { ...summaryOf({ ...data, id }), text: data['text'] as string };
}

function summaryOf(data: Record<string, unknown>): ConstitutionVersionSummary {
  return {
    id: data['id'] as string,
    version: data['version'] as string,
    effectiveDate: data['effectiveDate'] as string,
    summary: data['summary'] as string,
    publishedAt: (data['publishedAt'] as Timestamp).toDate(),
    publishedByUid: typeof data['publishedByUid'] === 'string' ? data['publishedByUid'] : null,
  };
}

/** A section of an article: its heading and paragraphs. */
export interface ConstitutionSection {
  /** For links from the table of contents, such as article-2-section-1. */
  id: string;
  title: string;
  paragraphs: string[];
}

/** An article: its heading, the paragraphs before its first section, and its sections. */
export interface ConstitutionArticle extends ConstitutionSection {
  sections: ConstitutionSection[];
}

/** The text split into articles and sections (FR-6.2). */
export interface ParsedConstitution {
  /** Paragraphs before the first article, such as a preamble. */
  preamble: string[];
  articles: ConstitutionArticle[];
}

/**
 * Splits the text by its headings: a line starting "# " begins an article and one starting "## "
 * a section of it. Paragraphs are separated by blank lines; single line breaks within one are
 * kept. A section before any article joins the preamble as a paragraph, so no text is lost.
 */
export function parseConstitution(text: string): ParsedConstitution {
  const preamble: string[] = [];
  const articles: ConstitutionArticle[] = [];
  let lines: string[] = [];
  let target: string[] = preamble;

  const flush = () => {
    const paragraphs = lines
      .join('\n')
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean);
    target.push(...paragraphs);
    lines = [];
  };

  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const article = /^#\s+(.*\S)\s*$/.exec(line);
    const section = /^##\s+(.*\S)\s*$/.exec(line);
    const current = articles.at(-1);
    if (article) {
      flush();
      const next: ConstitutionArticle = {
        id: `article-${articles.length + 1}`,
        title: article[1],
        paragraphs: [],
        sections: [],
      };
      articles.push(next);
      target = next.paragraphs;
    } else if (section && current) {
      flush();
      const next: ConstitutionSection = {
        id: `${current.id}-section-${current.sections.length + 1}`,
        title: section[1],
        paragraphs: [],
      };
      current.sections.push(next);
      target = next.paragraphs;
    } else {
      lines.push(section && !current ? section[1] : line);
    }
  }
  flush();
  return { preamble, articles };
}

/** A piece of text, marked if it matches the search. */
export interface TextPart {
  text: string;
  match: boolean;
}

/** The text split around each case-insensitive occurrence of term, for highlighting. */
export function highlight(text: string, term: string): TextPart[] {
  if (!term) {
    return [{ text, match: false }];
  }
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text
    .split(new RegExp(`(${escaped})`, 'gi'))
    .filter(Boolean)
    .map((part) => ({ text: part, match: part.toLowerCase() === term.toLowerCase() }));
}
