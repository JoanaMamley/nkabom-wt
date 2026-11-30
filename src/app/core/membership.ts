import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';

import { HOME, isMemberPage, memberMayOpen } from '../pages';

import { type MemberRecord, MyProfile } from './profile';

/**
 * Which member pages an account may open (FR-2.9, NKB-306):
 * - all: an approved member, or an admin, whom this does not limit.
 * - waiting: a pending member: home (the waiting page), My profile, to put a mistake right before
 *   an admin looks, and the constitution they accepted (the pages marked openWhilePending in
 *   pages.ts).
 * - home: a member who has not registered, was not approved or was deactivated: home only, which
 *   says which.
 */
export type MemberAccess = 'all' | 'waiting' | 'home';

/** How long to wait for the profile before giving up, as a weak connection can stall (FR-8.1). */
export const MEMBERSHIP_TIMEOUT_MS = 15_000;

/** The access a member's profile gives. */
export function accessFor(profile: MemberRecord | null): MemberAccess {
  if (profile?.status === 'active') {
    return 'all';
  }
  return profile?.status === 'pending' ? 'waiting' : 'home';
}

/**
 * The logged-in member's own profile, watched for the whole session (NKB-306), so the pages they
 * may open, the sidebar and the home page change the moment an admin decides their registration.
 * Session starts it for a member's sign-in and resets it at logout. The Firestore rules and the
 * Worker still decide what data a member gets: this only keeps the pages out of the way.
 */
@Injectable({ providedIn: 'root' })
export class Membership {
  private readonly profiles = inject(MyProfile);
  private readonly router = inject(Router);

  /** The profile: undefined until the first answer, null if the member has not registered. */
  readonly profile = signal<MemberRecord | null | undefined>(undefined);
  /** null until the profile is known. */
  readonly access = computed<MemberAccess | null>(() => {
    const profile = this.profile();
    return profile === undefined ? null : accessFor(profile);
  });

  private uid: string | null = null;
  private first: Promise<void> | undefined;
  private stop: (() => void) | undefined;

  constructor() {
    // A member whose access shrinks while on a page, as when an admin deactivates them, goes to
    // Home, which says why. The guard (core/guards.ts) covers every later navigation.
    effect(() => {
      const access = this.access();
      const path = this.router.url.split(/[?#]/)[0];
      if (access !== null && !memberMayOpen(access, path) && isMemberPage(path)) {
        void this.router.navigateByUrl(HOME);
      }
    });
  }

  /**
   * Watches the member's profile, once per sign-in, and resolves when its first answer has come.
   * Rejects if it cannot start or does not answer within MEMBERSHIP_TIMEOUT_MS; the next call
   * tries again.
   */
  watch(uid: string): Promise<void> {
    if (this.uid === uid && this.first) {
      return this.first;
    }
    if (this.uid === uid) {
      // The same sign-in after a failure: keep what the pages show while the watch starts again.
      this.stopWatching();
    } else {
      this.reset();
    }
    this.uid = uid;
    let answered = false;
    const first = new Promise<void>((resolve, reject) => {
      const failed = () => {
        clearTimeout(timer);
        // Only if this is still the watch in use: a newer one is not undone.
        if (this.first === first) {
          // A watch that has answered keeps its last answer, so the pages do not fall back to
          // loading; either way the next call (the guard, or Session's next call to the Worker)
          // starts it again.
          if (answered) {
            this.stopWatching();
          } else {
            this.reset();
          }
        }
        reject(new Error('The profile could not be watched'));
      };
      // A stalled watch counts as failed, so the next call starts afresh.
      const timer = setTimeout(failed, MEMBERSHIP_TIMEOUT_MS);
      this.profiles
        .watch(
          uid,
          (profile) => {
            clearTimeout(timer);
            answered = true;
            if (this.first === first) {
              this.profile.set(profile);
            }
            resolve();
          },
          failed,
        )
        .then((stop) => {
          if (this.first === first) {
            this.stop = stop;
          } else {
            stop();
          }
        }, failed);
    });
    this.first = first;
    // A failure is for the caller to handle; without one, no unhandled rejection.
    first.catch(() => undefined);
    return first;
  }

  /** Stops watching and forgets the profile, at logout. */
  reset(): void {
    this.stopWatching();
    this.uid = null;
    this.profile.set(undefined);
  }

  /** Stops watching, keeping the profile last seen. */
  private stopWatching(): void {
    this.stop?.();
    this.stop = undefined;
    this.first = undefined;
  }
}
