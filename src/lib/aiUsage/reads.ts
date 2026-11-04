/** Billing-only request ownership. A new scope, mutation, retry or unmount invalidates every older completion. */
export interface AiReadTicket {
  readonly generation: number;
  readonly scope: string;
}

export class AiReadController {
  private generation = 0;
  private live = true;
  private morePending = false;

  /** A retained controller starts a new mount; tickets from the previous mount stay obsolete. */
  activate(): void {
    this.live = true;
    this.invalidate();
  }

  begin(scope: string): AiReadTicket {
    this.generation += 1;
    this.morePending = false;
    return { generation: this.generation, scope };
  }

  owns(ticket: AiReadTicket): boolean {
    return this.live && ticket.generation === this.generation;
  }

  beginMore(ticket: AiReadTicket): AiReadTicket | null {
    if (!this.owns(ticket) || this.morePending) return null;
    this.morePending = true;
    return ticket;
  }

  endMore(ticket: AiReadTicket): void {
    if (this.owns(ticket)) this.morePending = false;
  }

  invalidate(): void {
    this.generation += 1;
    this.morePending = false;
  }

  dispose(): void {
    this.live = false;
    this.invalidate();
  }
}
