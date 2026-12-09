import handler from '../../../legacy-api/video/analyze.mjs';
import { bridgeVercelHandler } from '../grok/_bridge.mjs';

export default bridgeVercelHandler(handler);
