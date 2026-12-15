import type { WorkspaceData } from '@/lib/marketingOS/app';

/**
 * The workspace's shared data as one marketing client sees it (docs/marketing/clients.md). Row security already keeps
 * out clients the person does not see; this narrows the rest to the client chosen in the bar, so every page that reads
 * the shared data (requests, calendar, publishing, campaigns) shows only that client's work. «كل العملاء» (null)
 * leaves the data as it is.
 *
 * Root rows carry `mkt_client_id`; children follow their parent: a publication, link or ad its post, a comment its
 * post or campaign, an execution, paid run or attribution its campaign. A row that names no parent stays.
 */
type Owned = { id: string; mkt_client_id?: string | null };

export function clientView(data: WorkspaceData, clientId: string | null): WorkspaceData {
  if (!clientId) return data;
  const outContent = new Set<string>();
  const outCampaign = new Set<string>();
  const keep = <T,>(rows: T[], out?: Set<string>) => rows.filter((row) => {
    const owner = (row as unknown as Owned).mkt_client_id;
    const mine = owner == null || owner === clientId;
    if (!mine) out?.add((row as unknown as Owned).id);
    return mine;
  });
  const content = keep(data.content, outContent);
  const campaigns = keep(data.campaigns, outCampaign);
  const byContent = (id: string | null | undefined) => !id || !outContent.has(id);
  const byCampaign = (id: string | null | undefined) => !id || !outCampaign.has(id);
  return {
    ...data,
    content,
    campaigns,
    assets: keep(data.assets),
    accounts: keep(data.accounts),
    publications: data.publications.filter((p) => byContent(p.content_id)),
    links: data.links.filter((l) => byContent(l.content_id)),
    paidAds: data.paidAds.filter((a) => byContent(a.content_id)),
    comments: data.comments.filter((c) => byContent(c.content_id) && byCampaign(c.campaign_id)),
    execution: data.execution.filter((e) => byCampaign(e.campaign_id)),
    paid: data.paid.filter((p) => byCampaign(p.campaign_id)),
    attributions: data.attributions.filter((a) => byCampaign(a.campaign_id)),
  };
}
