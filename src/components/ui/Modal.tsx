import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {IconButton} from './standard/Button';
import {standardText,useStandardLanguage} from './standard/language';
import { X } from 'lucide-react';
import { TaskPageHostContext, useTaskPageHost } from './standard/TaskPageHost';

// When something is in the browser Fullscreen API (e.g. the finder's full-view
// map), only descendants of the fullscreen element paint on the top layer — a
// modal portaled to <body> renders on the hidden normal document, "outside" the
// map. Portal into the active fullscreen element instead so popups (units, send
// flows, …) open ON TOP of the full-view surface. Falls back to <body> normally.
const pickPortalTarget = (): Element =>
  (typeof document !== 'undefined' && document.fullscreenElement) || document.body;

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: string;
  /** The footer stays in view at the bottom of the window while the rest scrolls behind it. */
  footerInView?: boolean;
}

export default function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  maxWidth = 'max-w-lg',
  footerInView = false,
}: ModalProps) {
  // Track the portal target across the modal's lifetime so entering/leaving
  // full-view while it's open moves it onto/off the fullscreen surface.
  const [portalTarget, setPortalTarget] = useState<Element>(pickPortalTarget);
  const surface = useRef<HTMLDivElement>(null), host = useTaskPageHost();
  const pageCount = host.active ? 1 : 0, language=useStandardLanguage(), titleId=useId();
  const [{covered,outside},setCoverage]=useState({covered:false,outside:false});
  const topmost=()=>{const hosts=[...document.querySelectorAll('.modal-overlay')].filter(node=>node.getClientRects().length);return hosts[hosts.length-1]===surface.current;};
  const childDialogs=()=>[...document.querySelectorAll('[role=dialog]')].filter(node=>node!==surface.current?.querySelector('.modal-box')&&(!node.closest('.modal-overlay')||node.closest('.modal-overlay')===surface.current)&&node.getClientRects().length&&!node.closest('[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(node).visibility!=='hidden');
  const childDialog=()=>!!document.querySelector('.standard-overlay:not([data-suspended])')||childDialogs().length>0;
  useEffect(()=>{
    if(!open)return;
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
    return()=>{if(previous?.isConnected&&!document.querySelector('.standard-overlay:not([data-suspended])'))previous.focus({preventScroll:true});};
  },[open]);
  useEffect(()=>{
    if(!open)return;
    const sync=()=>{const covered=childDialog(),outside=!!document.querySelector('.standard-overlay:not([data-suspended])')||childDialogs().some(node=>!surface.current?.contains(node));setCoverage(old=>old.covered===covered&&old.outside===outside?old:{covered,outside});};sync();
    const observer=new MutationObserver(sync);observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['data-suspended','hidden']});return()=>observer.disconnect();
  },[open]);
  useEffect(()=>{
    if(!open||pageCount||covered||childDialog()||!topmost()||!surface.current)return;
    if(!surface.current.contains(document.activeElement)){const target=surface.current.querySelector<HTMLElement>('[data-modal-initial-focus]')??surface.current.querySelector<HTMLElement>('input:not([disabled]),textarea:not([disabled])')??surface.current.querySelector<HTMLElement>('button:not([disabled]),[tabindex]');target?.focus({preventScroll:true});}
  },[open,pageCount,portalTarget,covered]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || pageCount > 0 || !topmost()) return;
      // A standard Overlay (z-index 1000) open above this dialog owns Escape: it closes its picker, asks before
      // dropping a changed form, or closes itself. Its listener runs after this one (it was added later), so this
      // dialog must leave the key alone rather than close underneath it (D2-UI-1, wave rule 9). A suspended
      // Overlay (one that stepped aside for this dialog) does not count.
      if (childDialog()) return;
      e.preventDefault();onClose();
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [open, onClose, pageCount]);

  useEffect(() => {
    if (!open) return;
    const sync = () => setPortalTarget(pickPortalTarget());
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented || !surface.current) return;
      // The topmost dialog or its child picker owns focus; the Modal never traps underneath it.
      if (!topmost() || childDialog()) return;
      const elements = [...surface.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),[tabindex]')].filter((node) => node.tabIndex >= 0 && !node.closest('[hidden],[inert],[aria-hidden="true"],fieldset:disabled') && node.getClientRects().length > 0);
      const first = elements[0], last = elements[elements.length - 1], active = document.activeElement;
      if (!first || !last) return;
      if (!surface.current.contains(active) || (event.shiftKey ? active === first : active === last)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => document.removeEventListener('keydown', trap);
  }, [open, pageCount]);

  if (!open) return null;

  return createPortal(
    <TaskPageHostContext.Provider value={host.value}><div ref={surface} className={`modal-overlay ${pageCount ? 'standard-task-host' : 'px-4'}`} onClick={pageCount?undefined:event=>{if(event.target===event.currentTarget&&topmost()&&!childDialog())onClose();}}>
      <div
        className={`modal-box ${maxWidth}`} role={!pageCount&&!covered?'dialog':undefined} aria-modal={!pageCount&&!covered?true:undefined} aria-hidden={!pageCount&&covered&&outside||undefined}
        aria-labelledby={!pageCount&&title?titleId:undefined} aria-label={!pageCount&&!title?(language==='ar'?'نافذة':'Dialog'):undefined} tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {title && !pageCount && (
          <div className="flex items-center justify-between p-5 border-b border-sand/50">
            <h2 id={titleId} className="text-lg font-bold text-charcoal">{title}</h2>
            <IconButton label={standardText[language].close} icon={<X size={20}/>} onClick={onClose}/>

          </div>
        )}
        <div className="p-5 standard-task-host__original" hidden={!!pageCount}>{children}</div><div ref={host.setTarget} className="standard-task-host__body" hidden={!pageCount} />
        {footer && !pageCount && (
          <div className={`flex items-center justify-end gap-2 p-5 border-t border-sand/50${footerInView ? ' sticky bottom-0 z-10 bg-white' : ''}`}>
            {footer}
          </div>
        )}
      </div>
    </div></TaskPageHostContext.Provider>,
    portalTarget,
  );
}
