import { readFileSync } from 'node:fs';
import { buildCloudPhonePlan, companyCloudPhone } from '../infra/whatsapp-cloud-phone/plan.mjs';
const cfg=companyCloudPhone(JSON.parse(readFileSync(new URL('../config/whatsapp-cloud-phone.json',import.meta.url),'utf8')));
const plan=buildCloudPhonePlan(cfg);
console.log(`Cloud-phone preparation valid: ${plan.expectedPhone}; DuoPlus ${plan.cloudPhone.status}; gateway inactive; ${plan.missingConfiguration.length} hosting fields pending.`);
