import handler from '../../../legacy-api/video/competitors.js';
import { bridgeVercelHandler } from '../../lib/legacy-bridge.mjs';
import { METER_SPECS } from '../../lib/metering.ts';

export default bridgeVercelHandler(handler, { meter: METER_SPECS.videoCompetitors });
