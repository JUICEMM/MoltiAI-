import handler from '../../legacy-api/smoke-platforms.mjs';
import { bridgeVercelHandler } from './grok/_bridge.mjs';

export default bridgeVercelHandler(handler);
