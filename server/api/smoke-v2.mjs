import handler from '../../legacy-api/smoke-v2.mjs';
import { bridgeVercelHandler } from '../lib/legacy-bridge.mjs';

export default bridgeVercelHandler(handler);
