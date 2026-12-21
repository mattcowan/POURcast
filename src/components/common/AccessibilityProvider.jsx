import { useEffect, useMemo } from 'react';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { ACCESSIBILITY_DEFAULTS as DEFAULTS, AccessibilityContext } from '../../hooks/useAccessibility';

export default function AccessibilityProvider({ children }) {
  const [prefs, setPrefs] = useLocalStorage('pourcast-a11y', DEFAULTS);

  // Merge with defaults in case new keys are added in future versions
  const mergedPrefs = useMemo(() => ({ ...DEFAULTS, ...prefs }), [prefs]);

  const updatePref = (key, value) => {
    setPrefs((prev) => ({ ...DEFAULTS, ...prev, [key]: value }));
  };

  const resetPrefs = () => setPrefs(DEFAULTS);

  // Apply preferences to the document
  useEffect(() => {
    const root = document.documentElement;

    // Theme
    root.setAttribute('data-theme', mergedPrefs.theme);

    // Font family
    root.setAttribute('data-font-family', mergedPrefs.fontFamily);

    // Font size
    root.setAttribute('data-font-size', mergedPrefs.fontSize);

    // Letter spacing
    root.setAttribute('data-letter-spacing', mergedPrefs.letterSpacing);

    // Line height
    root.setAttribute('data-line-height', mergedPrefs.lineHeight);

    // Underline links
    root.setAttribute('data-underline-links', mergedPrefs.underlineLinks ? 'true' : 'false');

    // Reduce motion
    root.setAttribute('data-reduce-motion', mergedPrefs.reduceMotion);
  }, [mergedPrefs]);

  return (
    <AccessibilityContext.Provider value={{ prefs: mergedPrefs, setPrefs, updatePref, resetPrefs }}>
      {children}
    </AccessibilityContext.Provider>
  );
}
