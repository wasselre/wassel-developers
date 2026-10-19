// Imported right after the network guard by main.tsx, so the device-cache
// reads (config copy, record cache meta + before-the-paint buckets) start
// before the rest of the app's modules evaluate and React renders. See
// src/lib/recordCache/prefetch.ts.
import { startDevicePrefetch } from '@/lib/recordCache/prefetch';

startDevicePrefetch();
