/**
 * Resolve a public-asset path against Vite's BASE_URL. Required for GitHub
 * Pages deploys where the app sits at `<host>/<repo>/` rather than the root.
 *
 * Usage:
 *   asset('Bug.png')          → '/ccgSpace/assets/Bug.png'
 *   asset('SpaceField01.png') → '/ccgSpace/assets/SpaceField01.png'
 *
 * In dev (base = '/'), this returns '/assets/Bug.png' — same as the
 * pre-deploy hardcoded paths.
 */
export function asset(file: string): string {
  return import.meta.env.BASE_URL + 'assets/' + file;
}
