/**
 * The dev flag (mod system spec §3.1): true only in a build or test run that defines __MC_DEVPACK__ as true
 * (`MC_DEVPACK=test` for Vite, always for the root vitest project). This is the ONLY file that reads it.
 * The `typeof` guard is mandatory: a bare identifier throws a ReferenceError in `tsx` scripts and in the bot
 * SDK, which have no define.
 *
 * The declaration is local on purpose: a `devpack.d.ts` beside this file is ignored by tsc (a `.ts` file with the
 * same base name wins), and a global `.d.ts` would not reach the bot SDK project.
 */
declare const __MC_DEVPACK__: boolean;

export const DEVPACK: boolean = typeof __MC_DEVPACK__ !== 'undefined' && __MC_DEVPACK__;
