import { environment } from '../environments/environment';

/** What a page not built yet will do, for its "Coming soon" page (ComingSoonPage). */
export interface PlannedPage {
  /** One sentence on what the page will be for, as its readers will use it. */
  summary: string;
  /** The backlog stories that build it (docs/Nkabom_development_backlog.md). */
  stories: readonly string[];
}

/** A page in the sidebar. */
export interface NavPage {
  label: string;
  link: string;
  /** A PrimeIcons name, such as pi-home (https://primeng.org/icons). */
  icon: string;
  /** Set while the page is still to be built: its address shows a "Coming soon" page. */
  planned?: PlannedPage;
}

/** A group of pages, and the roles that see it. */
export interface NavGroup {
  heading: string;
  roles: readonly string[];
  pages: readonly NavPage[];
}

export const MEMBER_ROLES = ['member', 'admin', 'primaryAdmin'] as const;
export const ADMIN_ROLES = ['admin', 'primaryAdmin'] as const;
export const PRIMARY_ADMIN_ROLES = ['primaryAdmin'] as const;

/** The development accounts page (NKB-214), in local and staging builds only. */
export const DEV_ACCOUNTS: NavPage = {
  label: 'Accounts (testing)',
  link: '/dev/accounts',
  icon: 'pi-wrench',
};

/** The four sections FR-7 asks for, which say only "Coming soon" until each is built. */
const COMING_SOON = 'This section of Nkabom is on its way.';

/**
 * Every logged-in page, by who may open it (NKB-214): members see the member pages, admins the
 * admin pages as well, and Primary Admins all three groups. The sidebar (SideNav) lists them, and
 * app.routes.ts gives each planned page its "Coming soon" page, so a page is added here once and
 * the sidebar and its address stay in step. When a page is built, drop its `planned` and give it
 * its own route. The Worker still makes every check on the data behind a page.
 */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    heading: 'Member',
    roles: MEMBER_ROLES,
    pages: [
      { label: 'Home', link: '/home', icon: 'pi-home' },
      {
        label: 'My profile',
        link: '/profile',
        icon: 'pi-user',
        planned: {
          summary: 'Your registration details and photo, which you can update at any time.',
          stories: ['NKB-301', 'NKB-302', 'NKB-303', 'NKB-304', 'NKB-309'],
        },
      },
      {
        label: 'Mentors',
        link: '/mentors',
        icon: 'pi-search',
        planned: {
          summary:
            'Find alumnae by course, occupation or graduation year, and ask one to mentor you.',
          stories: ['NKB-601', 'NKB-602'],
        },
      },
      {
        label: 'My mentorships',
        link: '/mentorships',
        icon: 'pi-comments',
        planned: {
          summary:
            'The mentorship requests you have sent and received, and the contact details of your mentors and mentees once a request is accepted.',
          stories: ['NKB-603', 'NKB-604', 'NKB-605', 'NKB-606', 'NKB-607'],
        },
      },
      {
        label: 'Constitution',
        link: '/constitution',
        icon: 'pi-book',
        planned: {
          summary:
            "The association's constitution, by article and section, with a copy to download.",
          stories: ['NKB-701', 'NKB-703'],
        },
      },
      {
        label: 'Opportunities',
        link: '/opportunities',
        icon: 'pi-briefcase',
        planned: { summary: COMING_SOON, stories: ['NKB-705'] },
      },
      {
        label: 'Events and announcements',
        link: '/events',
        icon: 'pi-calendar',
        planned: { summary: COMING_SOON, stories: ['NKB-705'] },
      },
      {
        label: 'Success stories',
        link: '/success-stories',
        icon: 'pi-star',
        planned: { summary: COMING_SOON, stories: ['NKB-705'] },
      },
      {
        label: 'Giving back',
        link: '/giving-back',
        icon: 'pi-heart',
        planned: { summary: COMING_SOON, stories: ['NKB-705'] },
      },
    ],
  },
  {
    heading: 'Admin',
    roles: ADMIN_ROLES,
    pages: [
      {
        label: 'Dashboard',
        link: '/admin/dashboard',
        icon: 'pi-chart-bar',
        planned: {
          summary:
            'How many members there are, students and graduates, members per graduation year, and registrations waiting for approval.',
          stories: ['NKB-403'],
        },
      },
      {
        label: 'Registrations',
        link: '/admin/registrations',
        icon: 'pi-user-plus',
        planned: {
          summary: 'New registrations to approve or reject, with a note to the member.',
          stories: ['NKB-305', 'NKB-307'],
        },
      },
      {
        label: 'Members',
        link: '/admin/members',
        icon: 'pi-id-card',
        planned: {
          summary:
            "Every member's record, to search, filter, edit or deactivate, and to export as CSV or Excel.",
          stories: ['NKB-401', 'NKB-402', 'NKB-404'],
        },
      },
      {
        label: 'Import members',
        link: '/admin/import',
        icon: 'pi-upload',
        planned: {
          summary:
            'Bring in the old alumni spreadsheet, with a preview and a report of any problems before anything is saved.',
          stories: ['NKB-405'],
        },
      },
      {
        label: 'Mentorships',
        link: '/admin/mentorships',
        icon: 'pi-sitemap',
        planned: {
          summary: 'Every mentorship request and match, with counts, and a way to end a match.',
          stories: ['NKB-609'],
        },
      },
      {
        label: 'Constitution versions',
        link: '/admin/constitution',
        icon: 'pi-file-edit',
        planned: {
          summary: 'Publish a new version of the constitution, and read the earlier ones.',
          stories: ['NKB-702', 'NKB-704'],
        },
      },
      {
        label: 'Audit log',
        link: '/admin/audit-log',
        icon: 'pi-history',
        planned: {
          summary:
            'A record of what each admin has done on the site, to search by admin, action and date.',
          stories: ['NKB-406'],
        },
      },
      {
        label: 'Settings',
        link: '/admin/settings',
        icon: 'pi-cog',
        planned: {
          summary:
            'Your notifications, with a test to check they arrive, and the guide to setting birthday reminders.',
          stories: ['NKB-508', 'NKB-510', 'NKB-513'],
        },
      },
    ],
  },
  {
    heading: 'Primary Admin',
    roles: PRIMARY_ADMIN_ROLES,
    pages: [
      { label: 'Admins', link: '/admins', icon: 'pi-users' },
      // For development and testing only, never in production builds (DevAccountsPage).
      ...(environment.devTools ? [DEV_ACCOUNTS] : []),
    ],
  },
];
