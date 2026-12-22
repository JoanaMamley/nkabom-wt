import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { NAV_GROUPS } from '../pages';
import { ComingSoonPage } from './coming-soon-page';

describe('ComingSoonPage (NKB-214)', () => {
  it('names the page, says it is coming soon, and what it will be for', async () => {
    const page = NAV_GROUPS[0].pages.find(({ link }) => link === '/opportunities')!;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'opportunities', component: ComingSoonPage, data: { page } }]),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/opportunities');
    const element = harness.routeNativeElement!;

    expect(element.querySelector('h1')?.textContent).toBe('Opportunities');
    expect(element.textContent).toContain('Coming soon');
    expect(element.textContent).toContain(page.planned!.summary);
    expect(element.querySelector('.pi')?.classList).toContain('pi-briefcase');
  });
});
