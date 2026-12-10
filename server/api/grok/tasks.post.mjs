import handler from '../../../legacy-api/grok/tasks/index.mjs';
import { bridgeVercelHandler } from '../../lib/legacy-bridge.mjs';
import { METER_SPECS } from '../../lib/metering.ts';

export default bridgeVercelHandler(handler, { meter: METER_SPECS.grokTasks });
