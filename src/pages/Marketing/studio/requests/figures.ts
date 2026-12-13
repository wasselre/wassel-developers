/**
 * The Requests page's views and its four figures, which are the list's filters (P13.S3.4). «يتطلب عملي» is the same thing
 * as the My work view, so the two always agree. Late work can be asked of one person or of everyone; what is in
 * production or approved is the whole team's, so those two open All content, where the number is the number of rows.
 */
export type RequestsView = 'mine' | 'all' | 'batches';
export type Figure = 'mine' | 'production' | 'overdue' | 'approved';
export interface Shown { view: RequestsView; figure: Exclude<Figure, 'mine'> | null }

export function openView(shown: Shown, view: RequestsView): Shown {
  return { view, figure: view === 'mine' && shown.figure !== 'overdue' ? null : shown.figure };
}

export function pressFigure(shown: Shown, figure: Figure): Shown {
  if (figure === 'mine') return openView(shown, shown.view === 'mine' ? 'all' : 'mine');
  if (shown.figure === figure) return { ...shown, figure: null };
  return { view: figure === 'overdue' ? shown.view : 'all', figure };
}
