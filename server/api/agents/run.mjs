import handler from '../../../api/agents/run.mjs';
import { bridgeVercelHandler } from '../grok/_bridge.mjs';

export default bridgeVercelHandler(handler);
