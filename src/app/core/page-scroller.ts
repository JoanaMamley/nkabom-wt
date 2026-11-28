import { DOCUMENT, ViewportScroller } from '@angular/common';
import { inject, Injectable } from '@angular/core';

/**
 * Scrolls the page area (<main>) instead of the window (NKB-214). The header and footer stay put
 * and only the page between them scrolls, so the router's scrolling (app.config.ts: a new page
 * opens at its top, Back returns to where the reader was, and /privacy#rights opens at that
 * section) has to move <main>. Before <main> exists it falls back to the window.
 */
@Injectable()
export class PageScroller extends ViewportScroller {
  private readonly document = inject(DOCUMENT);

  private get area(): HTMLElement | Window {
    return this.document.querySelector('main') ?? this.document.defaultView!;
  }

  setOffset(): void {
    // Nothing covers the page area, so it needs no offset.
  }

  getScrollPosition(): [number, number] {
    const area = this.area;
    return area instanceof HTMLElement
      ? [area.scrollLeft, area.scrollTop]
      : [area.scrollX, area.scrollY];
  }

  scrollToPosition([left, top]: [number, number], options?: ScrollOptions): void {
    this.area.scrollTo({ left, top, ...options });
  }

  scrollToAnchor(anchor: string, options?: ScrollOptions): void {
    const target =
      this.document.getElementById(anchor) ?? this.document.getElementsByName(anchor)[0];
    target?.scrollIntoView({ block: 'start', ...options });
  }

  setHistoryScrollRestoration(mode: 'auto' | 'manual'): void {
    const history = this.document.defaultView?.history;
    if (history && 'scrollRestoration' in history) {
      history.scrollRestoration = mode;
    }
  }
}
