import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';

import { PageScroller } from './page-scroller';

describe('PageScroller (NKB-214)', () => {
  let main: HTMLElement;
  let scroller: PageScroller;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [PageScroller] });
    main = TestBed.inject(DOCUMENT).createElement('main');
    main.innerHTML = '<section id="rights"></section>';
    document.body.append(main);
    scroller = TestBed.inject(PageScroller);
  });

  afterEach(() => main.remove());

  it('scrolls the page area, not the window', () => {
    main.scrollTo = vi.fn();
    const scrollWindow = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);

    scroller.scrollToPosition([0, 120]);

    expect(main.scrollTo).toHaveBeenCalledWith({ left: 0, top: 120 });
    expect(scrollWindow).not.toHaveBeenCalled();
  });

  it("reads the page area's position, for Back to return to", () => {
    main.scrollTop = 80;

    expect(scroller.getScrollPosition()).toEqual([0, 80]);
  });

  it('brings a section into view, as /privacy#rights asks', () => {
    const section = main.querySelector('section')!;
    section.scrollIntoView = vi.fn();

    scroller.scrollToAnchor('rights');

    expect(section.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
  });
});
