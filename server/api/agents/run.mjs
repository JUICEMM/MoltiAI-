import handler from '../../../legacy-api/agents/run.mjs';
import { bridgeVercelHandler } from '../grok/_bridge.mjs';

export default bridgeVercelHandler(handler);
