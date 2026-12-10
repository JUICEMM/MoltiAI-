import handler from '../../../legacy-api/agents/run.mjs';
import { bridgeVercelHandler } from '../../lib/legacy-bridge.mjs';
import { METER_SPECS } from '../../lib/metering.ts';

export default bridgeVercelHandler(handler, { meter: METER_SPECS.agentsRun });
