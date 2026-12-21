import { createContext, useContext } from 'react';

export const ACCESSIBILITY_DEFAULTS = {
  theme: 'light',           // light | dark | hc-light | hc-dark
  fontFamily: 'atkinson',   // atkinson | sans-serif | serif | comic-sans
  fontSize: 'default',      // default | large | largest
  letterSpacing: 'default', // default | increased
  lineHeight: 'default',    // default | increased
  underlineLinks: false,
  reduceMotion: 'system',   // system | reduce | no-preference
  keyboardShortcuts: false, // single-key quiz shortcuts are opt-in (WCAG 2.1.4)
  quizAutoGrade: false,     // false: pick then "Check answer"; true: grade on first selection
};

// Provided by AccessibilityProvider (components/common/AccessibilityProvider.jsx).
// The context and hook live here, not beside the provider, so that file
// exports only a component and keeps Vite fast refresh.
export const AccessibilityContext = createContext({
  prefs: ACCESSIBILITY_DEFAULTS,
  setPrefs: () => {},
  updatePref: () => {},
  resetPrefs: () => {},
});

export function useAccessibility() {
  return useContext(AccessibilityContext);
}
