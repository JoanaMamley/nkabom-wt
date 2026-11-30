import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';

import { accessFor, Membership, MEMBERSHIP_TIMEOUT_MS } from './membership';
import { type MemberRecord, MyProfile } from './profile';

describe('Membership (NKB-306)', () => {
  /** What the profile watch was given, to answer as Firestore would. */
  let changed: ((profile: MemberRecord | null) => void) | undefined;
  let failed: (() => void) | undefined;
  const stop = vi.fn();
  const profiles = { watch: vi.fn() };
  let navigate: ReturnType<typeof vi.spyOn>;

  const member = (status: MemberRecord['status']) => ({ status }) as MemberRecord;

  beforeEach(() => {
    changed = undefined;
    failed = undefined;
    stop.mockReset();
    profiles.watch.mockReset().mockImplementation(async (_uid, onChange, onError) => {
      changed = onChange;
      failed = onError;
      return stop;
    });
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: MyProfile, useValue: profiles }],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });

  afterEach(() => vi.useRealTimers());

  it('gives each status its access', () => {
    expect(accessFor(member('active'))).toBe('all');
    expect(accessFor(member('pending'))).toBe('waiting');
    expect(accessFor(member('rejected'))).toBe('home');
    expect(accessFor(member('deactivated'))).toBe('home');
    expect(accessFor(null)).toBe('home');
  });

  it('resolves with the first answer, and follows each change', async () => {
    const membership = TestBed.inject(Membership);
    const first = membership.watch('ama');
    expect(membership.access()).toBeNull();

    await Promise.resolve();
    changed!(member('pending'));
    await first;
    expect(membership.access()).toBe('waiting');

    changed!(member('active'));
    expect(membership.access()).toBe('all');
  });

  it('watches once per sign-in, however many ask', async () => {
    const membership = TestBed.inject(Membership);
    const [a, b] = [membership.watch('ama'), membership.watch('ama')];
    await Promise.resolve();
    changed!(member('active'));
    await Promise.all([a, b]);

    expect(profiles.watch).toHaveBeenCalledOnce();
  });

  it('starts afresh for another account, stopping the first watch', async () => {
    const membership = TestBed.inject(Membership);
    void membership.watch('ama');
    await Promise.resolve();
    changed!(member('active'));
    await Promise.resolve();

    void membership.watch('esi');
    expect(stop).toHaveBeenCalledOnce();
    expect(membership.profile()).toBeUndefined();
  });

  it('forgets the profile at logout', async () => {
    const membership = TestBed.inject(Membership);
    const first = membership.watch('ama');
    await Promise.resolve();
    changed!(member('active'));
    await first;

    membership.reset();
    expect(stop).toHaveBeenCalledOnce();
    expect(membership.access()).toBeNull();
  });

  it('rejects when the watch fails, and tries again on the next call', async () => {
    const membership = TestBed.inject(Membership);
    const first = membership.watch('ama');
    await Promise.resolve();
    failed!();

    await expect(first).rejects.toThrow();
    void membership.watch('ama');
    expect(profiles.watch).toHaveBeenCalledTimes(2);
  });

  it('keeps the last answer when a watch fails after answering, and starts it again', async () => {
    const membership = TestBed.inject(Membership);
    const first = membership.watch('ama');
    await Promise.resolve();
    changed!(member('pending'));
    await first;

    failed!();
    expect(stop).toHaveBeenCalledOnce();
    expect(membership.access()).toBe('waiting');

    const again = membership.watch('ama');
    expect(profiles.watch).toHaveBeenCalledTimes(2);
    expect(membership.access()).toBe('waiting');
    await Promise.resolve();
    changed!(member('active'));
    await again;
    expect(membership.access()).toBe('all');
  });

  it('rejects when no answer comes in time, and tries again on the next call', async () => {
    vi.useFakeTimers();
    const membership = TestBed.inject(Membership);
    const first = membership.watch('ama');
    vi.advanceTimersByTime(MEMBERSHIP_TIMEOUT_MS);

    await expect(first).rejects.toThrow();
    void membership.watch('ama');
    expect(profiles.watch).toHaveBeenCalledTimes(2);
  });

  it('sends a member to Home when an admin closes the page they are on', async () => {
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'url', 'get').mockReturnValue('/mentors');
    const membership = TestBed.inject(Membership);
    void membership.watch('ama');
    await Promise.resolve();
    changed!(member('active'));
    TestBed.tick();
    expect(navigate).not.toHaveBeenCalled();

    changed!(member('deactivated'));
    TestBed.tick();
    expect(navigate).toHaveBeenCalledWith('/home');
  });

  it('leaves a member on a page still open to them, or on a page that is not a member page', async () => {
    const router = TestBed.inject(Router);
    const url = vi.spyOn(router, 'url', 'get').mockReturnValue('/profile');
    const membership = TestBed.inject(Membership);
    void membership.watch('ama');
    await Promise.resolve();
    changed!(member('pending'));
    TestBed.tick();

    url.mockReturnValue('/privacy');
    changed!(member('rejected'));
    TestBed.tick();
    expect(navigate).not.toHaveBeenCalled();
  });
});
