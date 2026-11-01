/**
 * The company's public facts for server code (messages, the WhatsApp assistant).
 * app_company_profile_public() is the same read a customer page makes. A failure
 * throws: a message must not go out under a guessed name.
 */
import { EMPTY_COMPANY_PROFILE, type PublicCompanyProfile } from '../../src/lib/companyProfile/format.js';

interface RpcClient {
  rpc(name: string): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export async function loadCompanyProfile(client: RpcClient): Promise<PublicCompanyProfile> {
  const { data, error } = await client.rpc('app_company_profile_public');
  if (error) throw new Error(`Could not read the company profile: ${error.message}`);
  return { ...EMPTY_COMPANY_PROFILE, ...(data as Partial<PublicCompanyProfile> | null) };
}
