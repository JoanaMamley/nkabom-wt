import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Accounts } from '../core/accounts';
import { BackToLogin } from './back-to-login';

describe('BackToLogin (NKB-214)', () => {
  async function render(user: { emailVerified: boolean } | null): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      imports: [BackToLogin],
      providers: [
        provideRouter([]),
        { provide: Accounts, useValue: { currentUser: async () => user } },
      ],
    });
    const fixture = TestBed.createComponent(BackToLogin);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('links someone logged out back to the login page', async () => {
    const link = (await render(null)).querySelector('a');

    expect(link?.getAttribute('href')).toBe('/login');
    expect(link?.textContent?.trim()).toBe('Back to log in');
  });

  it('shows to an account whose email is not confirmed, which cannot log in yet', async () => {
    expect((await render({ emailVerified: false })).querySelector('a')).not.toBeNull();
  });

  it('shows nothing to someone logged in, who has the sidebar', async () => {
    expect((await render({ emailVerified: true })).querySelector('a')).toBeNull();
  });
});
