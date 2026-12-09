import handler from '../../legacy-api/smoke-v2.mjs';
import { bridgeVercelHandler } from './grok/_bridge.mjs';

export default bridgeVercelHandler(handler);
