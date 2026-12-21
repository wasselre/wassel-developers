import type { ReactElement } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Building2,
  CalendarDays,
  Camera,
  Check,
  CircleCheck,
  Clock,
  Download,
  Ellipsis,
  File,
  FileText,
  FolderOpen,
  History,
  House,
  Image,
  Inbox,
  ListChecks,
  Lock,
  Megaphone,
  MessageCircle,
  OctagonX,
  Phone,
  Plus,
  RotateCcw,
  Scale,
  Search,
  Settings,
  TriangleAlert,
  Upload,
  Users,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';

export type StandardIconProps = Omit<LucideProps, 'ref'>;
export type StandardIcon = (props: StandardIconProps) => ReactElement;

/**
 * B5: lucide-style stroke icons on a 24 grid with a 2 px stroke and round ends,
 * hidden from screen readers. A button that shows only an icon names itself with aria-label.
 */
function standardIcon(Source: LucideIcon, name: string): StandardIcon {
  function Icon({ size = 20, strokeWidth = 2, ...props }: StandardIconProps) {
    return (
      <Source
        {...props}
        size={size}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      />
    );
  }
  Icon.displayName = `StandardIcon(${name})`;
  return Icon;
}

export const icons = {
  alert: standardIcon(AlertCircle, 'alert'),
  /** "Back" points right in Arabic (B5.4); use backIcon() to follow the language. */
  arrowRight: standardIcon(ArrowRight, 'arrowRight'),
  arrowLeft: standardIcon(ArrowLeft, 'arrowLeft'),
  activity: standardIcon(History, 'activity'),
  appointment: standardIcon(CalendarDays, 'appointment'),
  bell: standardIcon(Bell, 'bell'),
  camera: standardIcon(Camera, 'camera'),
  check: standardIcon(Check, 'check'),
  close: standardIcon(X, 'close'),
  done: standardIcon(CircleCheck, 'done'),
  download: standardIcon(Download, 'download'),
  empty: standardIcon(Inbox, 'empty'),
  file: standardIcon(File, 'file'),
  fileText: standardIcon(FileText, 'fileText'),
  folder: standardIcon(FolderOpen, 'folder'),
  home: standardIcon(House, 'home'),
  image: standardIcon(Image, 'image'),
  legal: standardIcon(Scale, 'legal'),
  lock: standardIcon(Lock, 'lock'),
  marketing: standardIcon(Megaphone, 'marketing'),
  more: standardIcon(Ellipsis, 'more'),
  phone: standardIcon(Phone, 'phone'),
  plus: standardIcon(Plus, 'plus'),
  projects: standardIcon(Building2, 'projects'),
  retry: standardIcon(RotateCcw, 'retry'),
  sales: standardIcon(Users, 'sales'),
  /** A stop sign: an action that halts something at once (the WhatsApp assistant's emergency stop). */
  stopSign: standardIcon(OctagonX, 'stopSign'),
  search: standardIcon(Search, 'search'),
  settings: standardIcon(Settings, 'settings'),
  tasks: standardIcon(ListChecks, 'tasks'),
  time: standardIcon(Clock, 'time'),
  upload: standardIcon(Upload, 'upload'),
  /** A warning triangle, for a danger strip (B1.6 colours). */
  warning: standardIcon(TriangleAlert, 'warning'),
  whatsapp: standardIcon(MessageCircle, 'whatsapp'),
  zoomIn: standardIcon(ZoomIn, 'zoomIn'),
  zoomOut: standardIcon(ZoomOut, 'zoomOut'),
} as const;

export type StandardIconName = keyof typeof icons;

/** The arrow for "back": → in right-to-left, ← in left-to-right (B5.4, A3). */
export function backIcon(direction: 'rtl' | 'ltr') {
  return direction === 'rtl' ? icons.arrowRight : icons.arrowLeft;
}
