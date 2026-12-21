import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ApiError } from '../core/api';
import { Constitution } from '../core/constitution';
import { ConstitutionGate } from '../core/constitution-gate';
import { CONSTITUTION_CHANGED } from '../core/profile';
import { ConstitutionAcceptance } from './constitution-acceptance';

describe('ConstitutionAcceptance (FR-6.9, NKB-703)', () => {
  const version = (id: string, number: string) => ({
    id,
    version: number,
    effectiveDate: '2027-01-01',
    summary: `Adds dues in ${number}.`,
    publishedAt: new Date(2026, 11, 1),
    publishedByUid: 'kofi',
    text: `# Article 1: Name\nThe association is called Nkabom (${number}).`,
  });
  const constitution = { loadVersion: vi.fn() };
  const gate = {
    mustAccept: signal<{ id: string } | null>({ id: 'v2' }),
    accept: vi.fn(),
    refresh: vi.fn(),
  };

  beforeEach(() => {
    constitution.loadVersion
      .mockReset()
      .mockImplementation(async (id: string) =>
        id === 'v3' ? version('v3', '3.0') : version('v2', '2.0'),
      );
    gate.mustAccept.set({ id: 'v2' });
    gate.accept.mockReset().mockResolvedValue(undefined);
    gate.refresh.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: Constitution, useValue: constitution },
        { provide: ConstitutionGate, useValue: gate },
      ],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(ConstitutionAcceptance);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const text = () => page.textContent!.replace(/\s+/g, ' ');
    const button = () => page.querySelector<HTMLButtonElement>('.accept button')!;
    return { fixture, page, text, button };
  }

  it('shows the new version, what changed, its text and the accept button', async () => {
    const { text, button } = await render();

    expect(constitution.loadVersion).toHaveBeenCalledWith('v2');
    expect(text()).toContain('Version 2.0 of the constitution has been published');
    expect(text()).toContain('in effect from 1 January 2027');
    expect(text()).toContain('Adds dues in 2.0.');
    expect(text()).toContain('The association is called Nkabom (2.0).');
    expect(button().textContent).toContain('I have read and accept version 2.0');
  });

  it('accepts it through the gate', async () => {
    const { fixture, button } = await render();
    button().click();
    await fixture.whenStable();

    expect(gate.accept).toHaveBeenCalledTimes(1);
  });

  it('shows a newer version to read when the one shown was replaced meanwhile', async () => {
    gate.accept.mockRejectedValue(
      new ApiError(
        409,
        'A new version of the constitution has been published.',
        CONSTITUTION_CHANGED,
      ),
    );
    gate.refresh.mockImplementation(async () => gate.mustAccept.set({ id: 'v3' }));
    const { fixture, button, text } = await render();
    button().click();
    await fixture.whenStable();

    expect(gate.refresh).toHaveBeenCalled();
    expect(text()).toContain('A new version of the constitution has been published.');
    expect(text()).toContain('Version 3.0 of the constitution has been published');
    expect(button().textContent).toContain('accept version 3.0');
  });

  it('says why the Worker refused, keeping the version shown', async () => {
    gate.accept.mockRejectedValue(
      new ApiError(403, 'Only members and admins accept the constitution'),
    );
    const { fixture, button, text } = await render();
    button().click();
    await fixture.whenStable();

    expect(text()).toContain('Only members and admins accept the constitution');
    expect(gate.refresh).not.toHaveBeenCalled();
    expect(button().disabled).toBe(false);
  });

  it('offers to try again if the version cannot be read', async () => {
    constitution.loadVersion.mockRejectedValueOnce(new Error('offline'));
    const { fixture, page, text } = await render();
    expect(page.querySelector('[role="alert"]')).not.toBeNull();

    page.querySelector<HTMLButtonElement>('.actions button')!.click();
    await fixture.whenStable();
    expect(text()).toContain('Version 2.0 of the constitution has been published');
  });
});
