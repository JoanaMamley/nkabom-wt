import { FirebaseOptions } from 'firebase/app';

export interface Environment {
  production: boolean;
  firebase: FirebaseOptions;
  /** The Worker that serves the app's API (README, Worker), without a trailing slash. */
  apiUrl: string;
  /**
   * The email address the privacy notice gives for questions about personal data (FR-1.14). Kept
   * out of the repo like the web config; automated deploys write it from the PRIVACY_CONTACT
   * variable.
   */
  privacyContact?: string;
  /**
   * Development and testing tools, such as the accounts page (NKB-214): on for local development
   * and staging, never for production. The Worker has its own switch (DEV_TOOLS).
   */
  devTools?: boolean;
  /** Set only for local development against the Firebase Emulator Suite. */
  emulators?: {
    authUrl: string;
    firestoreHost: string;
    firestorePort: number;
  };
}
