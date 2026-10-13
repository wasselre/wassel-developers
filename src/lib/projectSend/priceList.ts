/**
 * Price lists are not sent to everyone. When a project has a price-list file
 * among its sendable files, the salesperson is asked on every send whether to
 * include it; the saved files are sent either way, the price list only on yes.
 */
import type { ProjectMessage } from './client';

const PRICE_LIST = /(أسعار|اسعار|إسعار|price)/i;

export function isPriceList(file: { name: string | null }): boolean {
  return !!file.name && PRICE_LIST.test(file.name);
}

/** The project's price-list files (sendable files whose name says prices). */
export function priceListFiles(project: Pick<ProjectMessage, 'files'> | null) {
  return project ? project.files.filter(isPriceList) : [];
}

/** The files to send: the saved files without any price list, then the price
 *  lists when the salesperson said yes. At most 6, as the server allows; a
 *  price list asked for keeps its place over the last saved file. */
export function sendFileIds(project: Pick<ProjectMessage, 'files' | 'file_ids'>, includePriceList: boolean): string[] {
  const byId = new Map(project.files.map((f) => [f.id, f]));
  const saved = project.file_ids.filter((id) => byId.has(id) && !isPriceList(byId.get(id)!));
  const prices = includePriceList ? priceListFiles(project).map((f) => f.id) : [];
  return [...saved.slice(0, Math.max(0, 6 - prices.length)), ...prices].slice(0, 6);
}
