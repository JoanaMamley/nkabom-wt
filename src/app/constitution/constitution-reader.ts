import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  input,
  signal,
} from '@angular/core';
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { ButtonDirective, ButtonIcon, ButtonLabel } from 'primeng/button';
import { IconField } from 'primeng/iconfield';
import { InputIcon } from 'primeng/inputicon';
import { InputText } from 'primeng/inputtext';
import { Panel } from 'primeng/panel';

import { highlight, parseConstitution, type TextPart } from '../core/constitution';

/** The shortest search worth running: one letter matches nearly everything. */
export const MIN_SEARCH_LENGTH = 2;

/** A heading or paragraph, split for highlighting. */
interface ViewBlock {
  id: string;
  title: TextPart[];
  paragraphs: TextPart[][];
}

interface ViewArticle extends ViewBlock {
  sections: ViewBlock[];
}

/** The parts of the text on show: all of it, or while searching only what matches. */
interface View {
  preamble: TextPart[][];
  articles: ViewArticle[];
  matches: number;
}

/**
 * The constitution's text, by article and section, with a table of contents and a search
 * (FR-6.2, FR-6.3, NKB-701). The table of contents sits beside the text on a computer and folds
 * above it on a phone. Searching shows only the articles and sections that match, with each match
 * marked. The constitution page shows it, as do the admins' archive (NKB-702) and the registration
 * form's dialog (NKB-303).
 */
@Component({
  selector: 'app-constitution-reader',
  imports: [
    ButtonDirective,
    ButtonIcon,
    ButtonLabel,
    IconField,
    InputIcon,
    InputText,
    NgTemplateOutlet,
    Panel,
  ],
  templateUrl: './constitution-reader.html',
  styleUrl: './constitution-reader.scss',
})
export class ConstitutionReader {
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);

  /** The text, marked up with "# " for articles and "## " for sections. */
  readonly text = input.required<string>();
  /** Whether to offer the PDF download, which prints the page (FR-6.3). */
  readonly printable = input(true);

  protected readonly parsed = computed(() => parseConstitution(this.text()));
  protected readonly search = signal('');
  /** The search in use: none until it is long enough. */
  protected readonly term = computed(() => {
    const term = this.search().trim();
    return term.length >= MIN_SEARCH_LENGTH ? term : '';
  });
  /** On a phone the contents start folded, so the text is the first thing on screen. */
  protected readonly contentsCollapsed =
    !this.document.defaultView?.matchMedia?.('(min-width: 48rem)').matches;

  protected readonly view = computed<View>(() => {
    const term = this.term();
    const { preamble, articles } = this.parsed();
    let matches = 0;
    const parts = (text: string) => {
      const split = highlight(text, term);
      matches += split.filter((part) => part.match).length;
      return split;
    };
    const has = (block: { title: string; paragraphs: string[] }) =>
      !term ||
      [block.title, ...block.paragraphs].some((text) =>
        text.toLowerCase().includes(term.toLowerCase()),
      );
    const block = ({ id, title, paragraphs }: (typeof articles)[number]['sections'][number]) => ({
      id,
      title: parts(title),
      // While searching, only the paragraphs that match.
      paragraphs: paragraphs
        .filter((paragraph) => !term || paragraph.toLowerCase().includes(term.toLowerCase()))
        .map(parts),
    });

    const shownPreamble = preamble
      .filter((paragraph) => !term || paragraph.toLowerCase().includes(term.toLowerCase()))
      .map(parts);
    const shownArticles = articles.flatMap((article) => {
      const sections = article.sections.filter(has).map(block);
      return has(article) || sections.length > 0 ? [{ ...block(article), sections }] : [];
    });
    return { preamble: shownPreamble, articles: shownArticles, matches };
  });

  protected setSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  protected clearSearch(): void {
    this.search.set('');
  }

  /**
   * Scrolls to an article or section, in whichever area scrolls: the page or a dialog. If a
   * search has hidden it, the search is cleared first.
   */
  protected jump(event: Event, id: string): void {
    event.preventDefault();
    const scroll = () => this.document.getElementById(id)?.scrollIntoView({ block: 'start' });
    if (this.document.getElementById(id)) {
      scroll();
      return;
    }
    this.search.set('');
    afterNextRender(scroll, { injector: this.injector });
  }

  /**
   * FR-6.3: the browser's print dialog, where every phone and computer can save it as a PDF. The
   * print styles (styles.scss) leave out everything but the text. Any search is cleared first, so
   * the whole constitution prints.
   */
  protected download(): void {
    this.search.set('');
    // Once the full text is back on screen.
    afterNextRender(() => this.document.defaultView?.print(), { injector: this.injector });
  }
}
