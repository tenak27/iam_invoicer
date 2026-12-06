// Types de launch.mjs (script Node sans compilation), pour les tests.
export const LAUNCH_VERSION: number
export function launchLogo(publicDir: string): string | null
export function defaultPalette(themeSource: string | null | undefined): string | null
export function withLaunch(html: string, options?: { logo?: string | null; palette?: string | null }): string
export function applyLaunch(appRoot: string): boolean
