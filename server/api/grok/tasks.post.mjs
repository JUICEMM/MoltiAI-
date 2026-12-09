import handler from '../../../legacy-api/grok/tasks/index.mjs';
import { bridgeVercelHandler } from './_bridge.mjs';

export default bridgeVercelHandler(handler);
