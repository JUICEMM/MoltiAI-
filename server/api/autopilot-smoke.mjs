import handler from '../../legacy-api/autopilot-smoke.mjs';
import { bridgeVercelHandler } from './grok/_bridge.mjs';

export default bridgeVercelHandler(handler);
