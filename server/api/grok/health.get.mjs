import handler from '../../../legacy-api/grok/health.mjs';
import { bridgeVercelHandler } from './_bridge.mjs';

export default bridgeVercelHandler(handler);
