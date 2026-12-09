import handler from '../../legacy-api/smoke.mjs';
import { bridgeVercelHandler } from './grok/_bridge.mjs';

export default bridgeVercelHandler(handler);
