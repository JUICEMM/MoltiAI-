import handler from '../../legacy-api/smoke.mjs';
import { bridgeVercelHandler } from '../lib/legacy-bridge.mjs';
import { METER_SPECS } from '../lib/metering.ts';

// Calls the Render worker directly; its /api/** sub-calls are metered by their own routes.
export default bridgeVercelHandler(handler, { meter: METER_SPECS.smokeWorker('ANY /api/smoke') });
