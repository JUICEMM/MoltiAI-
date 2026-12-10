import handler from '../../legacy-api/smoke-platforms.mjs';
import { bridgeVercelHandler } from '../lib/legacy-bridge.mjs';

export default bridgeVercelHandler(handler);
