/**
 * The Application module Loom's toolchain reads: `loom build` loads it before
 * bundling to find the skills folder `skills()` names. The source refuses every
 * ask, so loading the module reaches no host, and the entry (`main.ts`) is
 * what runs the real one.
 */
import { MimirError } from '@mimir/contract';

import { createApp } from './app';

const refusal = () => new MimirError('invariant', 'The toolchain Application reaches no host.');

export const application = createApp({
  git: {
    originUrl: () => Promise.resolve(undefined),
    readConfig: () => Promise.resolve(undefined),
    writeConfig: () => Promise.resolve(false),
  },
  work: {
    diagnose: () => Promise.reject(refusal()),
    engine: () => Promise.reject(refusal()),
    mcp: () => Promise.reject(refusal()),
    storeRefusal: refusal,
  },
});
