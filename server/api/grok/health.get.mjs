import handler from '../../../legacy-api/grok/health.mjs';
import { bridgeVercelHandler } from '../../lib/legacy-bridge.mjs';

export default bridgeVercelHandler(handler);
