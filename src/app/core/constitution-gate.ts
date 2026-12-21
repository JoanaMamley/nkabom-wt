import { computed, inject, Injectable, signal } from '@angular/core';

import { Constitution, type ConstitutionVersionSummary } from './constitution';
import { Membership } from './membership';

/** The member statuses held to the current version: the others see Home only anyway. */
const BOUND_STATUSES: readonly string[] = ['pending', 'active'];

/**
 * Holds every member and admin to the current constitution (FR-6.9, FR-6.11, NKB-703). Once a new
 * version is published, an account that has not accepted it sees only Home, which shows that
 * version and the accept button, until they accept it: the guards (core/guards.ts) send every
 * other page there and the sidebar lists Home only. The developer decided admins are held to it
 * too, and members still waiting for approval as well; a rejected or deactivated member, who sees
 * Home only anyway, and someone not registered yet, who accepts it on the registration form, are
 * not.
 *
 * It looks when the session starts on this device (FR-6.9's "on their next login"), reading the
 * current version once and, for an admin, their own users record; a member's accepted version
 * comes with the profile Membership watches. The Worker records each acceptance
 * (worker/src/constitution.ts); this only keeps the pages out of the way.
 */
@Injectable({ providedIn: 'root' })
export class ConstitutionGate {
  private readonly constitution = inject(Constitution);
  private readonly membership = inject(Membership);

  /** The current version: undefined until read, null before the first is published. */
  private readonly current = signal<ConstitutionVersionSummary | null | undefined>(undefined);
  /** The account's role, as ensure was given it. */
  private readonly role = signal<string | null>(null);
  /** The version an admin last accepted, from their users record. */
  private readonly adminAccepted = signal<string | null>(null);
  /** A version accepted here, before the profile or record shows it. */
  private readonly acceptedHere = signal<string | null>(null);

  private uid: string | null = null;
  private loading: Promise<void> | undefined;

  /** The version the account must accept before anything else, or null if none. */
  readonly mustAccept = computed<ConstitutionVersionSummary | null>(() => {
    const current = this.current();
    const role = this.role();
    if (!current || role === null || this.acceptedHere() === current.id) {
      return null;
    }
    if (role !== 'member') {
      return this.adminAccepted() === current.id ? null : current;
    }
    const profile = this.membership.profile();
    if (!profile || !BOUND_STATUSES.includes(profile.status)) {
      return null;
    }
    return profile.constitutionVersionId === current.id ? null : current;
  });

  /**
   * Reads what mustAccept needs, once per sign-in, and resolves when it is known. A member's
   * profile must be watched already (Membership.watch). Rejects if it cannot be read; the next
   * call tries again.
   */
  ensure(uid: string, role: string): Promise<void> {
    if (this.uid !== uid) {
      this.reset();
      this.uid = uid;
    }
    this.role.set(role);
    this.loading ??= this.load(uid, role).catch((error: unknown) => {
      this.loading = undefined;
      throw error;
    });
    return this.loading;
  }

  /** Accepts the version the account must accept. Throws the ApiError if the Worker refuses. */
  async accept(): Promise<void> {
    const version = this.mustAccept();
    if (!version) {
      return;
    }
    await this.constitution.accept(version.id);
    this.acceptedHere.set(version.id);
  }

  /** Reads the current version again, as when a newer one was published meanwhile. */
  async refresh(): Promise<void> {
    const index = await this.constitution.loadIndex();
    this.current.set(index?.current ?? null);
  }

  /** Forgets the account, at logout or when another signs in. */
  reset(): void {
    this.uid = null;
    this.loading = undefined;
    this.current.set(undefined);
    this.role.set(null);
    this.adminAccepted.set(null);
    this.acceptedHere.set(null);
  }

  private async load(uid: string, role: string): Promise<void> {
    const [index, accepted] = await Promise.all([
      this.constitution.loadIndex(),
      role === 'member' ? Promise.resolve(null) : this.constitution.acceptedByAdmin(uid),
    ]);
    // Another account signed in meanwhile: theirs is loading instead.
    if (this.uid !== uid) {
      return;
    }
    this.adminAccepted.set(accepted);
    this.current.set(index?.current ?? null);
  }
}
