import handler from '../../../legacy-api/video/competitors.js';
import { bridgeVercelHandler } from '../grok/_bridge.mjs';

export default bridgeVercelHandler(handler);
