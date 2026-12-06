import { isolatedHandler } from '../_lib/isolation.js';
import { nodeHandler } from '../_lib/adRoutes/http.js';
import { googleSigninCheckHttp } from '../_lib/connect/googleSigninCheck.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

// Board E9: the daily check of Google sign-ins. Machine-only (CRON_SECRET), behind Connect and Google Connect.
export default isolatedHandler(nodeHandler(req => googleSigninCheckHttp(req), '/api/connect/google-signin-check'));
