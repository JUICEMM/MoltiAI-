import type { EventHandler } from 'nitro/h3';
import type { MeterSpec } from './metering';

export function bridgeVercelHandler(
  // Legacy Vercel-style handlers are untyped JavaScript.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (req: any, res: any) => unknown,
  options?: { pathParam?: string; meter?: MeterSpec },
): EventHandler;
