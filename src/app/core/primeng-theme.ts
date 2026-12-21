import { definePreset } from '@primeuix/themes';
import Aura from '@primeuix/themes/aura';

/**
 * PrimeNG's look for Nkabom (NKB-214): its Aura theme, with the brand orange as the main colour in
 * place of Aura's green, so PrimeNG components match the rest of the app. Dark mode follows the
 * app-dark class that the Theme service (core/theme.ts) puts on <html>.
 */
export const NKABOM_PRESET = definePreset(Aura, {
  semantic: {
    primary: {
      50: '{orange.50}',
      100: '{orange.100}',
      200: '{orange.200}',
      300: '{orange.300}',
      400: '{orange.400}',
      500: '{orange.500}',
      600: '{orange.600}',
      700: '{orange.700}',
      800: '{orange.800}',
      900: '{orange.900}',
      950: '{orange.950}',
    },
    colorScheme: {
      // Aura's orange 500 is too light for text on white, as on outlined and text buttons (2.8:1).
      // Orange 700 passes WCAG AA (5.2:1), and white on it does too. Dark mode keeps Aura's lighter
      // orange 400, which passes on the dark page (8.2:1).
      light: {
        primary: {
          color: '{orange.700}',
          contrastColor: '#ffffff',
          hoverColor: '{orange.800}',
          activeColor: '{orange.900}',
        },
      },
      // Set too, as otherwise the light colours above also win in dark mode.
      dark: {
        primary: {
          color: '{orange.400}',
          contrastColor: '{surface.900}',
          hoverColor: '{orange.300}',
          activeColor: '{orange.200}',
        },
      },
    },
  },
  components: {
    // Aura draws the select button (the registration form's "student or working" choice) as a
    // grey bar with a white pill for the choice, which is lost on the app's pale or dark page.
    // Give it the background and border of the other fields, and fill the choice with the main
    // colour, so the bar and the option chosen both stand out.
    togglebutton: {
      root: {
        background: '{form.field.background}',
        hoverBackground: '{form.field.background}',
        checkedBackground: '{form.field.background}',
        borderColor: '{form.field.border.color}',
        checkedBorderColor: '{form.field.border.color}',
        checkedColor: '{primary.contrast.color}',
      },
      icon: {
        checkedColor: '{primary.contrast.color}',
      },
      content: {
        checkedBackground: '{primary.color}',
      },
    },
  },
});

/** The class on <html> in dark mode, for PrimeNG's darkModeSelector. */
export const DARK_MODE_CLASS = 'app-dark';
