import handler from '../../../../api/grok/tasks/[job_id].mjs';
import { bridgeVercelHandler } from '../_bridge.mjs';

export default bridgeVercelHandler(handler, { pathParam: 'job_id' });
