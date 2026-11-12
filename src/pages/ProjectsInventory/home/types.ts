/** How the home's parts move around the workspace; the addresses are the old page's (PARITY B4, C5, C6, C9, D7). */
export interface InventoryNav {
  /** Opens a section with an optional unit status and project; the chosen project is kept when none is given. */
  jump: (tab: string, status?: string, project?: string) => void;
  /** A project's page; from the projects list it keeps that list's filters in the address (F5). */
  openProject: (id: string, fromList?: boolean) => void;
  /** The units list opened on one unit. */
  openUnit: (id: string) => void;
  /** Sets or clears `?project=` and leaves a project page. */
  setProject: (id: string) => void;
}
