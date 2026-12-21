import { inject } from '@angular/core';
import { CanActivateChildFn, CanActivateFn, Router } from '@angular/router';

import { HOME, memberMayOpen } from '../pages';
import { Accounts } from './accounts';
import { ConstitutionGate } from './constitution-gate';
import { Membership } from './membership';
import { Session } from './session';

/**
 * Who may open a page, given as route data `access`. A page that says nothing is for logged-in
 * members only, so a new page is closed until it says otherwise (FR-1.12).
 * - public: anyone, logged in or not.
 * - signedOut: anyone, but someone already logged in goes straight to their home page.
 */
export type Access = 'public' | 'signedOut';

/**
 * Default deny over every route (FR-1.12, NKB-206): app.routes.ts puts every page under one parent
 * that runs this. Anyone not logged in with a verified email address goes to the login page from
 * every page not marked public. Session expiry is watched from here too, whichever way the member
 * arrived, such as straight after confirming their email.
 */
export const defaultDeny: CanActivateChildFn = async (route) => {
  // Injected before awaiting, since inject() works only before the first await.
  const [accounts, router, session] = [inject(Accounts), inject(Router), inject(Session)];
  const access = route.data['access'] as Access | undefined;
  if (access === 'public') {
    return true;
  }
  const user = await accounts.currentUser();
  const loggedIn = user?.emailVerified === true;
  if (access === 'signedOut') {
    return loggedIn ? router.parseUrl('/home') : true;
  }
  if (!loggedIn) {
    return router.parseUrl('/login');
  }
  void session.resume();
  return true;
};

/**
 * Whether the account may go on to a page other than Home as far as the constitution goes
 * (FR-6.9, FR-6.11, NKB-703): not while a version waits to be accepted, which Home shows, nor if
 * that cannot be known, which Home says. A member's profile must be watched already.
 */
async function constitutionAccepted(
  gate: ConstitutionGate,
  accounts: Accounts,
  role: string,
): Promise<boolean> {
  const user = await accounts.currentUser();
  if (!user) {
    return false;
  }
  try {
    await gate.ensure(user.uid, role);
  } catch {
    return false;
  }
  return gate.mustAccept() === null;
}

/**
 * A page for some roles only, given as route data `roles` (NKB-214), such as the admin pages:
 * anyone else goes to their home page, as does an admin who has a new constitution version to
 * accept (NKB-703). It waits for the Worker to give the account's role. The Worker still checks
 * the role for any data the page asks for, so this only keeps the page itself out of the way.
 */
export const requireRole: CanActivateFn = async (route) => {
  const [router, session, accounts, gate] = [
    inject(Router),
    inject(Session),
    inject(Accounts),
    inject(ConstitutionGate),
  ];
  const home = router.parseUrl(HOME);
  const roles = (route.data['roles'] as readonly string[] | undefined) ?? [];
  await session.resume();
  const role = session.role();
  if (role === null || !roles.includes(role)) {
    return home;
  }
  // A member's profile decides, so it is watched first; the member pages' guard does that.
  if (role === 'member') {
    return true;
  }
  return (await constitutionAccepted(gate, accounts, role)) ? true : home;
};

/**
 * The member pages, for approved members (FR-2.9, NKB-306). A pending member may open only Home,
 * which is their waiting page, and the pages marked openWhilePending in pages.ts; a member who has
 * not registered, was not approved or was deactivated, Home only. Anyone else goes to Home, which
 * says why. Admins are not members and are not limited here. Members and admins with a new
 * constitution version to accept go to Home, which shows it (NKB-703). It waits for the Worker to
 * give the role and for the member's profile (core/membership.ts); if either cannot be had, Home
 * says so. The Firestore rules and the Worker still decide what data a member gets.
 */
export const requireApproved: CanActivateFn = async (route) => {
  const [router, session, accounts, membership, gate] = [
    inject(Router),
    inject(Session),
    inject(Accounts),
    inject(Membership),
    inject(ConstitutionGate),
  ];
  const home = router.parseUrl(HOME);
  await session.resume();
  const role = session.role();
  if (role === null) {
    return home;
  }
  if (role !== 'member') {
    return (await constitutionAccepted(gate, accounts, role)) ? true : home;
  }
  const user = await accounts.currentUser();
  if (!user) {
    return home;
  }
  try {
    await membership.watch(user.uid);
  } catch {
    return home;
  }
  const access = membership.access();
  if (access === null || !memberMayOpen(access, `/${route.routeConfig?.path ?? ''}`)) {
    return home;
  }
  return (await constitutionAccepted(gate, accounts, role)) ? true : home;
};
