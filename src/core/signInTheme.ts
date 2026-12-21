export type SignInTheme = 'light' | 'dark';

// Only the appearance of the public sign-in screen is shared on this browser.
export function signInTheme(): SignInTheme {
  try {
    const saved = localStorage.getItem('orbit-sign-in-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* Private browsing may disable storage. */
  }
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
