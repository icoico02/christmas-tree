// Anything else under /api is not an endpoint.
import { json } from '../_lib/core.js';

export const onRequest = () => json({ error: 'not_found' }, 404);
