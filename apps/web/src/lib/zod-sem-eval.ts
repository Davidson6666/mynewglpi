// MUST be the first import of main.tsx. zod would try to compile its validators with
// `new Function()`, which the front's Content-Security-Policy forbids (script-src has no
// unsafe-eval): the attempt is only a probe and it falls back by itself, but the browser reports
// each attempt as a violation. The probe also runs when the schemas are created at import time, so
// this switch has to be set before any module that creates a schema (the shared package does).
import { z } from 'zod';

z.config({ jitless: true });
