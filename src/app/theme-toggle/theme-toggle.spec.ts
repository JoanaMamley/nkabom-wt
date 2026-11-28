import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { Theme, type ThemeMode } from '../core/theme';
import { ThemeToggle } from './theme-toggle';

describe('ThemeToggle', () => {
  const mode = signal<ThemeMode>('light');
  const toggle = vi.fn(() => mode.update((current) => (current === 'dark' ? 'light' : 'dark')));

  beforeEach(() => {
    mode.set('light');
    toggle.mockClear();
    TestBed.configureTestingModule({
      imports: [ThemeToggle],
      providers: [{ provide: Theme, useValue: { mode, toggle } }],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(ThemeToggle);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    return { fixture, element, input: element.querySelector<HTMLInputElement>('input')! };
  }

  it('is a Dark mode switch, on in dark mode (NKB-214)', async () => {
    let { input } = await render();
    expect(input.getAttribute('role')).toBe('switch');
    expect(input.getAttribute('aria-label')).toBe('Dark mode');
    expect(input.checked).toBe(false);

    mode.set('dark');
    ({ input } = await render());
    expect(input.checked).toBe(true);
  });

  it('shows the sun on its handle in light mode, and the moon in dark mode', async () => {
    expect((await render()).element.querySelector('.handle-icon')?.classList).toContain('pi-sun');

    mode.set('dark');
    expect((await render()).element.querySelector('.handle-icon')?.classList).toContain('pi-moon');
  });

  it('switches mode when pressed', async () => {
    const { fixture, input } = await render();

    input.click();
    await fixture.whenStable();

    expect(toggle).toHaveBeenCalledOnce();
    expect(input.checked).toBe(true);
  });

  it('is a row with the moon and its label in the sidebar, which switches when clicked', async () => {
    const fixture = TestBed.createComponent(ThemeToggle);
    fixture.componentRef.setInput('fill', true);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const row = element.querySelector<HTMLLabelElement>('label.row')!;

    expect(element.classList).toContain('fill');
    expect(row.querySelector('.pi')?.classList).toContain('pi-moon');
    expect(row.textContent?.trim()).toBe('Dark mode');
    expect(row.control).toBe(element.querySelector('input[role="switch"]'));

    row.click();
    await fixture.whenStable();
    expect(toggle).toHaveBeenCalledOnce();
  });
});
