import { TestBed } from '@angular/core/testing';

import { FIRESTORE_LOADER } from './firebase';
import { PendingRegistrations } from './pending-registrations';

describe('PendingRegistrations (NKB-403)', () => {
  let service: PendingRegistrations;
  let subscribe: ReturnType<typeof vi.fn>;
  let stop: ReturnType<typeof vi.fn>;
  /** The latest watch's callbacks, as Firestore would call them. */
  let onCount: (count: number) => void;
  let onError: () => void;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: FIRESTORE_LOADER, useValue: vi.fn() }],
    });
    service = TestBed.inject(PendingRegistrations);
    stop = vi.fn();
    subscribe = vi.fn(async (count: (n: number) => void, error: () => void) => {
      onCount = count;
      onError = error;
      return stop;
    });
    // The Firestore watch itself, which needs the SDK.
    (service as unknown as { subscribe: typeof subscribe }).subscribe = subscribe;
  });

  it('counts the pending registrations as Firestore gives them, live', async () => {
    expect(service.count()).toBeNull();
    await service.watch();

    onCount(3);
    expect(service.count()).toBe(3);
    // An admin approves one.
    onCount(2);
    expect(service.count()).toBe(2);
  });

  it('starts one watch however often it is asked', async () => {
    await Promise.all([service.watch(), service.watch()]);
    await service.watch();

    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it('stops watching and forgets the count at logout', async () => {
    await service.watch();
    onCount(3);

    service.reset();

    expect(stop).toHaveBeenCalledOnce();
    expect(service.count()).toBeNull();
    // A late answer from the old watch changes nothing.
    onCount(5);
    expect(service.count()).toBeNull();
  });

  it('stops a watch that finishes starting after a reset', async () => {
    const started = service.watch();
    service.reset();
    await started;

    expect(stop).toHaveBeenCalledOnce();
    onCount(4);
    expect(service.count()).toBeNull();
  });

  it('hides the count when the watch fails, and starts again when asked', async () => {
    await service.watch();
    onCount(3);

    onError();
    expect(service.count()).toBeNull();

    await service.watch();
    expect(subscribe).toHaveBeenCalledTimes(2);
  });
});

describe('PendingRegistrations, the Firestore watch (NKB-403)', () => {
  it('counts from the server, never from an empty cache while offline', async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: FIRESTORE_LOADER, useValue: vi.fn() }],
    });
    const service = TestBed.inject(PendingRegistrations);
    let next!: (snapshot: { size: number; metadata: { fromCache: boolean } }) => void;
    const onSnapshot = vi.fn((_query: unknown, _options: unknown, onNext: typeof next) => {
      next = onNext;
      return vi.fn();
    });
    // Firestore's own functions, as the lazy chunk gives them.
    const internals = service as unknown as {
      loadFirestore: () => Promise<unknown>;
      subscribe: (onCount: (n: number) => void, onError: () => void) => Promise<() => void>;
    };
    const counts: number[] = [];
    const firestore = await import('./firestore');
    vi.spyOn(firestore, 'onSnapshot').mockImplementation(onSnapshot as never);
    vi.spyOn(firestore, 'query').mockReturnValue({} as never);
    vi.spyOn(firestore, 'where').mockReturnValue({} as never);
    vi.spyOn(firestore, 'collection').mockReturnValue({} as never);
    await internals.subscribe((count) => counts.push(count), vi.fn());

    next({ size: 0, metadata: { fromCache: true } });
    next({ size: 2, metadata: { fromCache: false } });
    // Once the server has answered, a change made while offline still counts.
    next({ size: 1, metadata: { fromCache: true } });

    expect(counts).toEqual([2, 1]);
  });
});
