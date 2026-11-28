import { Component, computed, inject, input, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import type { MenuItem } from 'primeng/api';
import { Menu } from 'primeng/menu';

/** A section of a long page: its id (in the template and the address) and title. */
export interface PageSection {
  id: string;
  title: string;
}

/** A section's title with its number, as in the menu and its heading: "1. What we collect". */
export function numbered(index: number, title: string): string {
  return `${index + 1}. ${title}`;
}

/**
 * The section to show: the one in the address, such as /privacy#rights, or else the first. Call
 * it where inject works, such as a field of the page.
 */
export function shownSection(sections: readonly PageSection[]): Signal<string> {
  const fragment = toSignal(inject(ActivatedRoute).fragment);
  return computed(() => sections.find(({ id }) => id === fragment())?.id ?? sections[0].id);
}

/**
 * A menu of a page's sections (NKB-214), for pages that show one section at a time, such as the
 * privacy notice and the terms. The sections are numbered, and each heading has its number too.
 * Each item opens its section's address; the page hides the rest.
 */
@Component({
  selector: 'app-section-menu',
  imports: [Menu],
  template: `<p-menu [model]="menu()" [ariaLabel]="label()" />`,
  styleUrl: './section-menu.scss',
})
export class SectionMenu {
  readonly sections = input.required<readonly PageSection[]>();
  /** The page's address, such as /privacy. */
  readonly path = input.required<string>();
  /** What the menu is, for screen readers. */
  readonly label = input.required<string>();
  /** The id of the section on show. */
  readonly shown = input.required<string>();

  protected readonly menu = computed<MenuItem[]>(() =>
    this.sections().map(({ id, title }, index) => ({
      label: numbered(index, title),
      routerLink: this.path(),
      fragment: id,
      styleClass: id === this.shown() ? 'current-section' : undefined,
    })),
  );
}
