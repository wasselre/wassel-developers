import { isolatedHandler } from './_lib/isolation.js';
import { feeNoticeHttp } from './_lib/feeNotice/http.js';

export const config = { runtime: 'edge', regions: ['bom1'] };
export default isolatedHandler(feeNoticeHttp);
