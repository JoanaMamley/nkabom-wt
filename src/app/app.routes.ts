import { Route, Routes } from '@angular/router';

import { AddAdminPage } from './admins/add-admin-page';
import { AdminsPage } from './admins/admins-page';
import { environment } from '../environments/environment';
import { ComingSoonPage } from './coming-soon/coming-soon-page';
import { Access, defaultDeny, requireApproved, requireRole } from './core/guards';
import { HomePage } from './home/home-page';
import { LoginPage } from './login/login-page';
import { ADMIN_ROLES, MEMBER_ROLES, NAV_GROUPS, PRIMARY_ADMIN_ROLES } from './pages';
import { ForgotPasswordPage } from './password-reset/forgot-password-page';
import { ResetPasswordPage } from './password-reset/reset-password-page';
import { CheckEmailPage } from './sign-up/check-email-page';
import { SignUpPage } from './sign-up/sign-up-page';
import { VerifyEmailPage } from './sign-up/verify-email-page';

// fullScreen: the page brings its own layout (AuthLayout), so the app's header and footer hide.
function open(access: Access, fullScreen = true) {
  return fullScreen ? { access, fullScreen } : { access };
}

/**
 * A "Coming soon" page for each sidebar entry not built yet (pages.ts, NKB-214). Pages for members
 * wait for approval (NKB-306); the rest are kept to their roles.
 */
const plannedPages: Route[] = NAV_GROUPS.flatMap(({ roles, pages }) =>
  pages
    .filter((page) => page.planned)
    .map((page) => ({
      path: page.link.slice(1),
      component: ComingSoonPage,
      title: `${page.label} · Nkabom`,
      data: { page, roles },
      canActivate: [roles === MEMBER_ROLES ? requireApproved : requireRole],
    })),
);

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'login' },
  {
    // Default deny (FR-1.12, NKB-206): every page goes here, and is for logged-in members unless
    // its data opens it with open(). Only login, sign-up, the privacy notice and the terms of
    // service (NKB-212) are open, with the two steps that
    // confirm a sign-up's email address (FR-1.2), which the emailed link may open on another
    // device, the two that reset a forgotten password (FR-1.4), and the one where a new admin sets
    // their first password (FR-1.8).
    path: '',
    canActivateChild: [defaultDeny],
    children: [
      { path: 'login', component: LoginPage, data: open('signedOut'), title: 'Log in · Nkabom' },
      {
        path: 'sign-up',
        component: SignUpPage,
        data: open('signedOut'),
        title: 'Sign up · Nkabom',
      },
      {
        path: 'privacy',
        // Loaded when opened, like the terms, so their menus never add to the first download.
        loadComponent: () => import('./privacy/privacy-page').then((m) => m.PrivacyPage),
        data: open('public', false),
        title: 'Privacy notice · Nkabom',
      },
      {
        path: 'terms',
        loadComponent: () => import('./terms/terms-page').then((m) => m.TermsPage),
        data: open('public', false),
        title: 'Terms of service · Nkabom',
      },
      {
        path: 'check-email',
        component: CheckEmailPage,
        data: open('public'),
        title: 'Check your email · Nkabom',
      },
      {
        path: 'verify-email',
        component: VerifyEmailPage,
        data: open('public'),
        title: 'Confirm your email · Nkabom',
      },
      {
        path: 'forgot-password',
        component: ForgotPasswordPage,
        data: open('signedOut'),
        title: 'Forgot password · Nkabom',
      },
      {
        path: 'reset-password',
        component: ResetPasswordPage,
        data: open('public'),
        title: 'Reset password · Nkabom',
      },
      // A new admin's first password (FR-1.8), from the link they are emailed.
      {
        path: 'set-password',
        component: ResetPasswordPage,
        data: { ...open('public'), firstPassword: true },
        title: 'Set your password · Nkabom',
      },
      // Logged in. Home is open to every account: for a member not yet approved it is the page
      // that says where they stand (NKB-306).
      { path: 'home', component: HomePage, title: 'Nkabom' },
      // A Primary Admin manages the admins (FR-1.6, FR-1.7) and adds them. The Worker refuses
      // anyone else.
      {
        path: 'admins',
        component: AdminsPage,
        title: 'Admins · Nkabom',
        canActivate: [requireRole],
        data: { roles: PRIMARY_ADMIN_ROLES },
      },
      {
        path: 'admins/new',
        component: AddAdminPage,
        title: 'Add an admin · Nkabom',
        canActivate: [requireRole],
        data: { roles: PRIMARY_ADMIN_ROLES },
      },
      // The member's own details, to view or edit (FR-2.4, FR-2.5, NKB-304).
      {
        path: 'profile',
        loadComponent: () => import('./profile/profile-page').then((m) => m.ProfilePage),
        title: 'My profile · Nkabom',
        // Open to pending members too (openWhilePending in pages.ts, NKB-306).
        canActivate: [requireApproved],
      },
      // The constitution (FR-6.1 to FR-6.3, NKB-701), for every logged-in account. Loaded when
      // opened, like the privacy notice, so it never adds to the first download.
      {
        path: 'constitution',
        loadComponent: () =>
          import('./constitution/constitution-page').then((m) => m.ConstitutionPage),
        title: 'Constitution · Nkabom',
        canActivate: [requireApproved],
      },
      // The mentor directory (FR-5.1 to FR-5.3, NKB-601), for approved members and admins. Loaded
      // when opened.
      {
        path: 'mentors',
        loadComponent: () => import('./mentors/mentors-page').then((m) => m.MentorsPage),
        title: 'Mentors · Nkabom',
        canActivate: [requireApproved],
      },
      // The member's mentorship requests, sent and received, which they answer as a mentor (FR-5.5,
      // NKB-603). Loaded when opened.
      {
        path: 'mentorships',
        loadComponent: () =>
          import('./mentorships/mentorships-page').then((m) => m.MentorshipsPage),
        title: 'My mentorships · Nkabom',
        canActivate: [requireApproved],
      },
      // The admins' counts (FR-3.9, NKB-403), from the same list as the Members page.
      {
        path: 'admin/dashboard',
        loadComponent: () => import('./dashboard/dashboard-page').then((m) => m.DashboardPage),
        title: 'Dashboard · Nkabom',
        canActivate: [requireRole],
        data: { roles: ADMIN_ROLES },
      },
      // Admins approve or reject pending registrations, warned of possible duplicates (FR-2.6,
      // FR-2.9, NKB-305, NKB-307). The Worker refuses anyone else.
      {
        path: 'admin/registrations',
        loadComponent: () =>
          import('./registrations/registrations-page').then((m) => m.RegistrationsPage),
        title: 'Registrations · Nkabom',
        canActivate: [requireRole],
        data: { roles: ADMIN_ROLES },
      },
      // Every member's record, to search, filter, sort and page through (FR-3.2 to FR-3.4,
      // NKB-401). The rules let only admins read the records.
      {
        path: 'admin/members',
        loadComponent: () => import('./members/members-page').then((m) => m.MembersPage),
        title: 'Members · Nkabom',
        canActivate: [requireRole],
        data: { roles: ADMIN_ROLES },
      },
      // One member's full record, which admins edit, deactivate or reactivate (FR-3.5, FR-3.8,
      // NKB-402). The Worker refuses anyone else's changes.
      {
        path: 'admin/members/:uid',
        loadComponent: () => import('./members/member-page').then((m) => m.MemberPage),
        title: 'Member · Nkabom',
        canActivate: [requireRole],
        data: { roles: ADMIN_ROLES },
      },
      // Every admin action, to filter by admin, action and date (FR-8.3, NKB-406). The rules let
      // admins read the log and no one change it.
      {
        path: 'admin/audit-log',
        loadComponent: () => import('./audit-log/audit-log-page').then((m) => m.AuditLogPage),
        title: 'Audit log · Nkabom',
        canActivate: [requireRole],
        data: { roles: ADMIN_ROLES },
      },
      // Admins carry out members' requests to delete their accounts (FR-2.8, NKB-309).
      {
        path: 'admin/deletion-requests',
        loadComponent: () =>
          import('./deletion-requests/deletion-requests-page').then((m) => m.DeletionRequestsPage),
        title: 'Deletion requests · Nkabom',
        canActivate: [requireRole],
        data: { roles: ADMIN_ROLES },
      },
      // Admins publish new versions and read the earlier ones (FR-6.4, FR-6.5, NKB-702). The
      // Worker refuses anyone else's publishing.
      {
        path: 'admin/constitution',
        loadComponent: () =>
          import('./constitution/constitution-admin-page').then((m) => m.ConstitutionAdminPage),
        title: 'Constitution versions · Nkabom',
        canActivate: [requireRole],
        data: { roles: ADMIN_ROLES },
      },
      {
        path: 'admin/constitution/versions/:id',
        loadComponent: () =>
          import('./constitution/constitution-page').then((m) => m.ConstitutionPage),
        title: 'Constitution version · Nkabom',
        canActivate: [requireRole],
        data: { roles: ADMIN_ROLES },
      },
      // The pages still to be built, each saying so.
      ...plannedPages,
      // For development and testing only (NKB-214): never in production builds.
      ...(environment.devTools
        ? [
            {
              path: 'dev/accounts',
              // Loaded only when opened, so its table never adds to the app's first download.
              loadComponent: () =>
                import('./dev-accounts/dev-accounts-page').then((m) => m.DevAccountsPage),
              title: 'Accounts (testing) · Nkabom',
              canActivate: [requireRole],
              data: { roles: PRIMARY_ADMIN_ROLES },
            },
          ]
        : []),
    ],
  },
  // A mistyped or old address goes to login, which sends anyone logged in on to their home page.
  { path: '**', redirectTo: 'login' },
];
