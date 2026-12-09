import handler from '../../../api/video/competitors.js';
import { bridgeVercelHandler } from '../grok/_bridge.mjs';

export default bridgeVercelHandler(handler);
