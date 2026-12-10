import handler from '../../legacy-api/autopilot-smoke.mjs';
import { bridgeVercelHandler } from '../lib/legacy-bridge.mjs';
import { METER_SPECS } from '../lib/metering.ts';

// Renders on the Render worker directly.
export default bridgeVercelHandler(handler, { meter: METER_SPECS.smokeWorker('ANY /api/autopilot-smoke') });
