import { Component, computed, inject, input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ToggleSwitch } from 'primeng/toggleswitch';

import { Theme } from '../core/theme';

/**
 * Switches between light and dark mode (FR-8.8): PrimeNG's ToggleSwitch, with the sun on one side
 * and the moon on the other, on in dark mode (NKB-214). It is on every page: in the logged-out
 * layout, the header, or the sidebar.
 */
@Component({
  selector: 'app-theme-toggle',
  imports: [FormsModule, ToggleSwitch],
  templateUrl: './theme-toggle.html',
  styleUrl: './theme-toggle.scss',
  host: { '[class.fill]': 'fill()' },
})
export class ThemeToggle {
  protected readonly theme = inject(Theme);

  /** Whether to take the container's whole width, as in the sidebar. */
  readonly fill = input(false);

  protected readonly dark = computed(() => this.theme.mode() === 'dark');
  /** The tooltip: what switching it does. */
  protected readonly label = computed(() =>
    this.dark() ? 'Switch to light mode' : 'Switch to dark mode',
  );
}
