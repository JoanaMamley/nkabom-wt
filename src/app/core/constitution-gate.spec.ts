import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { Constitution } from './constitution';
import { ConstitutionGate } from './constitution-gate';
import { Membership } from './membership';

/** Each admin's users record, as acceptedByAdmin reads it. */
const users = new Map<string, Record<string, unknown>>();

describe('ConstitutionGate (FR-6.9, FR-6.11, NKB-703)', () => {
  const v2 = { id: 'v2', version: '2.0' };
  const constitution = {
    loadIndex: vi.fn(),
    accept: vi.fn(),
    acceptedByAdmin: vi.fn(async (uid: string) => {
      const accepted = users.get(`users/${uid}`)?.['constitutionVersionId'];
      return typeof accepted === 'string' ? accepted : null;
    }),
  };
  const membership = { profile: signal<unknown>(undefined) };
  let gate: ConstitutionGate;

  beforeEach(() => {
    users.clear();
    constitution.loadIndex.mockReset().mockResolvedValue({ current: v2, versions: [v2] });
    constitution.accept.mockReset().mockResolvedValue(undefined);
    membership.profile.set({ status: 'active', constitutionVersionId: 'v1' });
    TestBed.configureTestingModule({
      providers: [
        { provide: Constitution, useValue: constitution },
        { provide: Membership, useValue: membership },
      ],
    });
    gate = TestBed.inject(ConstitutionGate);
  });

  it('holds nothing until it knows the current version', () => {
    expect(gate.mustAccept()).toBeNull();
  });

  it('holds a member to a version newer than the one they accepted', async () => {
    await gate.ensure('ama', 'member');

    expect(gate.mustAccept()).toEqual(v2);
  });

  it('lets a member by once they have accepted the current version', async () => {
    membership.profile.set({ status: 'active', constitutionVersionId: 'v2' });
    await gate.ensure('ama', 'member');

    expect(gate.mustAccept()).toBeNull();
  });

  it('holds a member waiting for approval too', async () => {
    membership.profile.set({ status: 'pending', constitutionVersionId: 'v1' });
    await gate.ensure('ama', 'member');

    expect(gate.mustAccept()).toEqual(v2);
  });

  it.each([
    ['rejected', { status: 'rejected' }],
    ['deactivated', { status: 'deactivated' }],
    ['not registered, who accepts it on the form', null],
  ])('holds no member who is %s', async (_case, profile) => {
    membership.profile.set(profile);
    await gate.ensure('ama', 'member');

    expect(gate.mustAccept()).toBeNull();
  });

  it('holds an admin to it, going by their own users record', async () => {
    users.set('users/kofi', { role: 'admin', constitutionVersionId: 'v1' });
    await gate.ensure('kofi', 'admin');
    expect(constitution.acceptedByAdmin).toHaveBeenCalledWith('kofi');
    expect(gate.mustAccept()).toEqual(v2);

    gate.reset();
    users.set('users/kofi', { role: 'admin', constitutionVersionId: 'v2' });
    await gate.ensure('kofi', 'admin');
    expect(gate.mustAccept()).toBeNull();
  });

  it('holds an admin who has accepted no version yet', async () => {
    users.set('users/kofi', { role: 'primaryAdmin' });
    await gate.ensure('kofi', 'primaryAdmin');

    expect(gate.mustAccept()).toEqual(v2);
  });

  it('holds no one before the first version is published', async () => {
    constitution.loadIndex.mockResolvedValue(null);
    await gate.ensure('ama', 'member');

    expect(gate.mustAccept()).toBeNull();
  });

  it('reads the current version once per sign-in', async () => {
    await gate.ensure('ama', 'member');
    await gate.ensure('ama', 'member');
    expect(constitution.loadIndex).toHaveBeenCalledTimes(1);

    await gate.ensure('esi', 'member');
    expect(constitution.loadIndex).toHaveBeenCalledTimes(2);
  });

  it('tries again after a failed read', async () => {
    constitution.loadIndex.mockRejectedValueOnce(new Error('offline'));

    await expect(gate.ensure('ama', 'member')).rejects.toThrow('offline');
    await gate.ensure('ama', 'member');
    expect(gate.mustAccept()).toEqual(v2);
  });

  it('accepts the version it holds the account to, and lets them by at once', async () => {
    await gate.ensure('ama', 'member');
    await gate.accept();

    expect(constitution.accept).toHaveBeenCalledWith('v2');
    expect(gate.mustAccept()).toBeNull();
  });

  it('keeps holding the account if the Worker refuses', async () => {
    constitution.accept.mockRejectedValue(new Error('refused'));
    await gate.ensure('ama', 'member');

    await expect(gate.accept()).rejects.toThrow('refused');
    expect(gate.mustAccept()).toEqual(v2);
  });

  it('holds the account to a newer version read again', async () => {
    await gate.ensure('ama', 'member');
    const v3 = { id: 'v3', version: '3.0' };
    constitution.loadIndex.mockResolvedValue({ current: v3, versions: [v3, v2] });
    await gate.refresh();

    expect(gate.mustAccept()).toEqual(v3);
  });

  it('forgets the account at logout', async () => {
    await gate.ensure('ama', 'member');
    gate.reset();

    expect(gate.mustAccept()).toBeNull();
  });
});
