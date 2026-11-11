import { getServiceSupabase } from './supabaseServer.js';

export interface AgentQueueConversation {
  flow: 'in' | 'out';
}

export async function queueForAgent(line: string, conversation: AgentQueueConversation, message: string): Promise<unknown> {
  const { data, error } = await getServiceSupabase().rpc(
    conversation.flow === 'in' ? 'app_wa_agent_enqueue' : 'app_wa_agent_human',
    { p_session: line, p_message: message },
  );
  if (error) throw new Error('Agent event persistence failed');
  return data;
}
