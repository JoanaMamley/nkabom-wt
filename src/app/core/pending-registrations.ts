import { inject, Injectable, signal } from '@angular/core';

import { FIRESTORE_LOADER } from './firebase';

/**
 * How many registrations are waiting for approval (FR-3.9, NKB-403), for the badge beside
 * Registrations in the sidebar and the dashboard. Session starts it when an admin signs in and
 * resets it at logout. It watches the pending profiles with Firestore's onSnapshot, which the
 * rules allow admins (firestore.rules), so the count changes the moment any admin approves or
 * rejects one, or a member registers. That costs one read per pending registration to start and
 * one per change after, far less than reading every member.
 */
@Injectable({ providedIn: 'root' })
export class PendingRegistrations {
  private readonly loadFirestore = inject(FIRESTORE_LOADER);

  /** The count, or null until it is known or once watching has stopped. */
  readonly count = signal<number | null>(null);

  /** Bumped by each start and reset, so a watch that starts after a reset is stopped at once. */
  private generation = 0;
  private stop: (() => void) | undefined;

  /**
   * Starts watching, unless it already is. An error, such as the admin's sign-in ending, stops
   * the watch and hides the count; the next call starts it again.
   */
  async watch(): Promise<void> {
    if (this.stop) {
      return;
    }
    const generation = ++this.generation;
    // Marks it as started, so calls while it loads do not start a second watch.
    this.stop = () => undefined;
    try {
      const stop = await this.subscribe(
        (count) => {
          if (generation === this.generation) {
            this.count.set(count);
          }
        },
        () => {
          if (generation === this.generation) {
            this.reset();
          }
        },
      );
      if (generation === this.generation) {
        this.stop = stop;
      } else {
        // Reset while it was starting, as at a quick logout.
        stop();
      }
    } catch {
      if (generation === this.generation) {
        this.reset();
      }
    }
  }

  /** Watches the pending profiles in Firestore, giving the function that stops watching. */
  private async subscribe(
    onCount: (count: number) => void,
    onError: () => void,
  ): Promise<() => void> {
    const [firestore, { collection, onSnapshot, query, where }] = await Promise.all([
      this.loadFirestore(),
      import('./firestore'),
    ]);
    let heard = false;
    return onSnapshot(
      query(collection(firestore, 'members'), where('status', '==', 'pending')),
      { includeMetadataChanges: true },
      (snapshot) => {
        // Offline, the first answer can come from the device's empty cache, which would say 0
        // waiting. Count from the server's first answer on.
        heard ||= !snapshot.metadata.fromCache;
        if (heard) {
          onCount(snapshot.size);
        }
      },
      onError,
    );
  }

  /** Stops watching and forgets the count, as at logout. */
  reset(): void {
    this.generation++;
    this.stop?.();
    this.stop = undefined;
    this.count.set(null);
  }
}
