// One lucide drawing per step kind, so a card, a tile and the step editor show the same sign.
import { Braces, CircleHelp, CircleStop, FileText, GitBranch, Headset, Hourglass, Image, List, MessageSquare, MousePointerClick, Tag, UserPlus, type LucideIcon } from 'lucide-react';
import type { FlowNodeType } from '@/lib/whatsappFlows/types';

export const NODE_ICON: Record<FlowNodeType, LucideIcon> = {
  text: MessageSquare,
  buttons: MousePointerClick,
  list: List,
  question: CircleHelp,
  media: Image,
  condition: GitBranch,
  tag: Tag,
  assign: UserPlus,
  handoff: Headset,
  wait: Hourglass,
  template: FileText,
  set: Braces,
  end: CircleStop,
};

/** The kinds «Add a step» offers, in the order people reach for them. */
export const ADD_KINDS: FlowNodeType[] = ['text', 'buttons', 'list', 'question', 'condition', 'tag', 'wait', 'template', 'handoff'];

export function NodeIcon({ type, size = 20 }: { type: FlowNodeType; size?: number }) {
  const Icon = NODE_ICON[type];
  return <Icon size={size} aria-hidden="true" />;
}
