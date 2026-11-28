import { ViewportScroller } from '@angular/common';
import { ApplicationConfig, isDevMode, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { providePrimeNG } from 'primeng/config';

import { routes } from './app.routes';
import { provideFirebase } from './core/firebase';
import { PageScroller } from './core/page-scroller';
import { DARK_MODE_CLASS, NKABOM_PRESET } from './core/primeng-theme';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // A new page opens at its top, and Back returns to where the reader was. A link with a
    // fragment, such as /privacy#rights (linked from the terms, NKB-212), opens at that section.
    provideRouter(
      routes,
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
    ),
    // Only the page area scrolls, between the header and the footer (NKB-214), so the router
    // scrolls that rather than the window.
    { provide: ViewportScroller, useClass: PageScroller },
    provideFirebase(),
    // PrimeNG components, in the app's colours and light or dark mode (NKB-214).
    providePrimeNG({
      theme: { preset: NKABOM_PRESET, options: { darkModeSelector: `.${DARK_MODE_CLASS}` } },
    }),
    // Production builds only (angular.json), so ng serve always shows the latest code. Registers
    // once the app is stable, or after 30 seconds, so it never slows the first load.
    provideServiceWorker('sw.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
  ],
};
