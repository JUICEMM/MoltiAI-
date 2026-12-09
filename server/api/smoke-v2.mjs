import handler from '../../api/smoke-v2.mjs';
import { bridgeVercelHandler } from './grok/_bridge.mjs';

export default bridgeVercelHandler(handler);
