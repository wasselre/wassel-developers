import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { standardDirection, standardText, useStandardLanguage } from './language';
import { useNarrowScreen } from './responsive';
import './tokens.css';
import './Overlay.css';

export interface OverlayAction {
  label: string;
  onClick: () => void | Promise<void>;
  busy?: boolean;
  /** The existing shared Button saved receipt, shown only after the caller acknowledges persistence. */
  result?: 'saved';
  onResultEnd?: () => void;
  disabledReason?: string;
  /** This action takes focus when the overlay opens (a safe choice such as Cancel). Ignored for a danger action. */
  initialFocus?: boolean;
  /**
   * The main action only: 'danger' for an irreversible step that needs more than ConfirmAction holds (a reason box,
   * several fields). Focus never starts on it, so Enter cannot run it at once.
   */
  tone?: 'main' | 'danger';
  /** The main action only: a class and a ref for its button (ConfirmAction's red button, which takes focus back after a failure). */
  className?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}

export interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  primary?: OverlayAction;
  secondary?: OverlayAction;
  phonePresentation?: 'sheet' | 'full-screen';
  replace?: boolean;
  closeBlocked?: boolean;
  closeDisabledReason?: string;
  /**
   * 'wide': a reference view opened inside a live task (project units, project details, a map editor). A centred
   * card up to 1080 px on a computer, full-screen on a phone (phonePresentation is then ignored).
   */
  size?: 'default' | 'wide';
  /**
   * Steps the overlay aside while an old dialog (Modal, FilePreviewModal and the like, which portal to the page at
   * z-index 40-50, below the overlay's 1000) is open from inside it: the overlay is hidden, keeps its content and
   * state, and stops handling Escape and Tab, so the old dialog's own Escape closes only that dialog. When suspend
   * turns false the overlay shows again and focus returns to where it was. Pass the old dialog's open flag.
   */
  suspend?: boolean;
}

type LayerKind = 'picker' | 'replace';

interface OverlayLayer {
  id: string;
  /** The layer this one was opened from (a picker inside a picker's sheet): it stays open underneath (RV6-2, 390). */
  parentId: string | null;
  title: string;
  kind: LayerKind;
  onClose: () => void;
  closeBlocked: boolean;
  closeDisabledReason?: string;
}

interface OverlayContextValue {
  open: boolean;
  activeLayerId: string | null;
  /** Every open layer, bottom first; the last is the one shown. */
  layerIds: readonly string[];
  bodyElement: HTMLDivElement | null;
  actionsElement: HTMLDivElement | null;
  openLayer: (layer: OverlayLayer) => () => void;
  updateLayer: (id: string, closeBlocked: boolean, closeDisabledReason?: string) => void;
}

const OverlayContext = createContext<OverlayContextValue | null>(null);
/** The embedded layer whose content is being drawn, so a layer opened inside it stacks on it instead of replacing it. */
const OverlayLayerParentContext = createContext<string | null>(null);
export const OverlayLayerParent = OverlayLayerParentContext.Provider;
let openOverlayCount = 0;

export function useOverlayContext() {
  return useContext(OverlayContext);
}

interface EmbeddedLayerOptions {
  open: boolean;
  enabled: boolean;
  title: string;
  kind: LayerKind;
  onClose: () => void;
  closeBlocked?: boolean;
  closeDisabledReason?: string;
}

export function useOverlayLayer({
  open,
  enabled,
  title,
  kind,
  onClose,
  closeBlocked = false,
  closeDisabledReason,
}: EmbeddedLayerOptions) {
  const overlay = useOverlayContext();
  const parentId = useContext(OverlayLayerParentContext);
  const id = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const active = enabled && open && overlay?.activeLayerId === id;
  // Open but covered by a layer opened from it: its content stays mounted (hidden), so the covering picker keeps its
  // place and the short form underneath keeps what was typed.
  const mounted = enabled && open && Boolean(overlay?.layerIds.includes(id));
  const openLayer = overlay?.openLayer;
  const updateLayer = overlay?.updateLayer;
  const parentOpen = overlay?.open ?? false;

  useLayoutEffect(() => {
    if (!open || !enabled || !parentOpen || !openLayer) return;
    return openLayer({
      id,
      parentId,
      title,
      kind,
      onClose: () => closeRef.current(),
      closeBlocked,
      closeDisabledReason,
    });
  }, [enabled, id, kind, open, openLayer, parentId, parentOpen, title]);

  useLayoutEffect(() => {
    if (!open || !enabled || !parentOpen || !updateLayer) return;
    updateLayer(id, closeBlocked, closeDisabledReason);
  }, [closeBlocked, closeDisabledReason, enabled, id, open, parentOpen, updateLayer]);

  useEffect(() => {
    if (!active || !overlay?.bodyElement) return;
    const body = overlay.bodyElement;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const actions = overlay.actionsElement;
    const initial = shown(body.querySelectorAll<HTMLElement>('[data-overlay-initial-focus], [data-picker-initial-focus]'))
      ?? shown(actions?.querySelectorAll<HTMLElement>('[data-overlay-initial-focus]'))
      ?? safeInitialControl(body)
      ?? (actions ? safeInitialControl(actions) : null);
    initial?.focus({ preventScroll: true });
    return () => {
      window.setTimeout(() => {
        if (opener?.isConnected) opener.focus({ preventScroll: true });
      }, 0);
    };
  }, [active, overlay?.bodyElement]);

  if (!overlay || !enabled || !parentOpen) return null;
  return {
    id,
    active,
    mounted,
    bodyElement: overlay.bodyElement,
    actionsElement: overlay.actionsElement,
  };
}

const DANGER = '[data-tone="danger"]';

/** The first element not inside a covered (hidden) layer. */
function shown(elements: NodeListOf<HTMLElement> | undefined) {
  return elements ? [...elements].find((element) => !element.closest('[hidden]')) ?? null : null;
}

/** The first control that is safe to focus on opening: never a danger button, so Enter cannot act at once. */
function safeInitialControl(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>(
    'input:not([disabled]), button:not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"]',
  )].find((element) => !element.matches(DANGER) && element.getAttribute('aria-hidden') !== 'true' && !element.closest('[hidden]')) ?? null;
}

function focusableElements(surface: HTMLElement) {
  return [...surface.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]',
  )].filter((element) => element.tabIndex >= 0
    && element.getAttribute('aria-hidden') !== 'true'
    && element.getClientRects().length > 0);
}

function ActionButtons({ primary, secondary, fullWidth }: {
  primary?: OverlayAction;
  secondary?: OverlayAction;
  fullWidth: boolean;
}) {
  if (!primary && !secondary) return null;
  return (
    <>
      {primary && (
        <Button
          ref={primary.buttonRef}
          className={primary.className}
          tone={primary.tone === 'danger' ? 'danger' : 'main'}
          fullWidth={fullWidth}
          data-overlay-initial-focus={(primary.initialFocus && primary.tone !== 'danger') || undefined}
          busy={primary.busy}
          result={primary.result}
          onResultEnd={primary.onResultEnd}
          disabledReason={primary.disabledReason}
          onClick={() => primary.onClick()}
        >
          {primary.label}
        </Button>
      )}
      {secondary && (
        <Button
          tone="quiet"
          fullWidth={fullWidth}
          data-overlay-initial-focus={secondary.initialFocus || undefined}
          busy={secondary.busy}
          disabledReason={secondary.disabledReason}
          onClick={() => secondary.onClick()}
        >
          {secondary.label}
        </Button>
      )}
    </>
  );
}

export function Overlay({
  open,
  onClose,
  title,
  children,
  primary,
  secondary,
  phonePresentation = 'sheet',
  replace = false,
  closeBlocked = false,
  closeDisabledReason,
  size = 'default',
  suspend = false,
}: OverlayProps) {
  const language = useStandardLanguage();
  const text = standardText[language];
  const narrow = useNarrowScreen();
  const parent = useOverlayContext();
  const embedded = replace && Boolean(parent?.open);
  const layer = useOverlayLayer({
    open,
    enabled: embedded,
    title,
    kind: 'replace',
    onClose,
    closeBlocked,
    closeDisabledReason,
  });
  const titleId = useId();
  const closeReasonId = useId();
  // Only descendants of the native fullscreen element paint on its top layer.
  const [portalTarget, setPortalTarget] = useState<Element | null>(() => typeof document === 'undefined' ? null : document.fullscreenElement ?? document.body);
  useLayoutEffect(() => {
    if (!open) return;
    const sync = () => setPortalTarget(document.fullscreenElement ?? document.body);
    sync(); document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [open]);
  const [claimed, setClaimed] = useState(false);
  const claimedRef = useRef(false);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [layers, setLayers] = useState<OverlayLayer[]>([]);
  const activeLayer = layers.length ? layers[layers.length - 1]! : null;
  const activeLayerRef = useRef<OverlayLayer | null>(null);
  activeLayerRef.current = activeLayer;
  const layersRef = useRef<OverlayLayer[]>(layers);
  layersRef.current = layers;
  const [bodyElement, setBodyElement] = useState<HTMLDivElement | null>(null);
  const [actionsElement, setActionsElement] = useState<HTMLDivElement | null>(null);
  const dismissRef = useRef<() => void>(() => undefined);
  const suspendRef = useRef(suspend);
  suspendRef.current = suspend;
  const resumeFocusRef = useRef<HTMLElement | null>(null);

  // A layer opened from an open layer stacks on it; any other layer replaces what is open (closing it, unless its close
  // is blocked), as one picker at a time did before.
  const openLayer = useCallback((next: OverlayLayer) => {
    const current = layersRef.current;
    const at = current.findIndex((layer) => layer.id === next.id);
    const parentAt = next.parentId ? current.findIndex((layer) => layer.id === next.parentId) : -1;
    const keep = at >= 0 ? at : parentAt + 1;
    for (const layer of current.slice(keep)) {
      if (layer.id !== next.id && !layer.closeBlocked) layer.onClose();
    }
    const stack = [...current.slice(0, keep), next];
    layersRef.current = stack;
    setLayers(stack);
    return () => setLayers((open) => {
      const left = open.filter((layer) => layer.id !== next.id);
      layersRef.current = left;
      return left.length === open.length ? open : left;
    });
  }, []);

  const updateLayer = useCallback((id: string, blocked: boolean, reason?: string) => {
    setLayers((open) => {
      const index = open.findIndex((layer) => layer.id === id);
      const current = open[index];
      if (!current || (current.closeBlocked === blocked && current.closeDisabledReason === reason)) return open;
      const next = [...open];
      next[index] = { ...current, closeBlocked: blocked, closeDisabledReason: reason };
      layersRef.current = next;
      return next;
    });
  }, []);

  const layerIds = useMemo(() => layers.map((layer) => layer.id), [layers]);

  const context = useMemo<OverlayContextValue>(() => ({
    open: claimed && open,
    activeLayerId: activeLayer?.id ?? null,
    layerIds,
    bodyElement,
    actionsElement,
    openLayer,
    updateLayer,
  }), [actionsElement, activeLayer?.id, bodyElement, claimed, layerIds, open, openLayer, updateLayer]);

  useLayoutEffect(() => {
    if (embedded) {
      setClaimed(false);
      return;
    }
    if (!open) {
      setClaimed(false);
      return;
    }
    if (claimedRef.current) return;
    if (openOverlayCount > 0) {
      if (import.meta.env.DEV) {
        console.warn('Overlay: another Overlay is already open; close it before opening a second one.');
      }
      setClaimed(false);
      return;
    }
    openOverlayCount += 1;
    claimedRef.current = true;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setClaimed(true);
    return () => {
      if (!claimedRef.current) return;
      claimedRef.current = false;
      openOverlayCount = Math.max(0, openOverlayCount - 1);
    };
  }, [embedded, open]);

  const layerBlocked = Boolean(activeLayer?.closeBlocked);
  const blocked = closeBlocked || layerBlocked;
  const blockedReason = layerBlocked ? activeLayer?.closeDisabledReason : closeDisabledReason;

  dismissRef.current = () => {
    if (blocked) return;
    const current = activeLayerRef.current;
    if (current) current.onClose();
    else onClose();
  };

  useEffect(() => {
    if (!claimed || !open || !surfaceRef.current) return;
    const surface = surfaceRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const initial = surface.querySelector<HTMLElement>('[data-overlay-initial-focus]')
      ?? focusableElements(surface).find((element) => !element.matches(DANGER))
      ?? surface;
    initial.focus({ preventScroll: true });

    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || suspendRef.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismissRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      // The Undo bar of something removed in this window stands outside it, and Tab reaches it after the last button.
      const own = focusableElements(surface);
      const undo = [...document.querySelectorAll<HTMLElement>('[data-undo-root]')].flatMap(focusableElements);
      const controls = [...own, ...undo];
      if (!controls.length) {
        event.preventDefault();
        surface.focus({ preventScroll: true });
        return;
      }
      const active = document.activeElement;
      const at = controls.indexOf(active as HTMLElement);
      // Inside the window the browser moves by itself; at its ends, in the bar and from anywhere else it is moved here.
      const inside = surface.contains(active) && active !== own[event.shiftKey ? 0 : own.length - 1];
      if (inside) return;
      event.preventDefault();
      const next = event.shiftKey ? (at > 0 ? at - 1 : controls.length - 1) : at + 1;
      controls[next % controls.length]!.focus();
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      document.body.style.overflow = previousOverflow;
      const opener = openerRef.current;
      window.setTimeout(() => {
        if (!surfaceRef.current && opener?.isConnected) opener.focus({ preventScroll: true });
      }, 0);
    };
  }, [claimed, open, portalTarget]);

  // Suspended: remember what had focus inside the overlay; resumed: put it back (the old dialog returns focus to
  // its own opener, which may not be inside the overlay any more).
  useEffect(() => {
    if (!claimed || !open || !surfaceRef.current) return;
    const surface = surfaceRef.current;
    if (suspend) {
      const active = document.activeElement;
      resumeFocusRef.current = active instanceof HTMLElement && surface.contains(active) ? active : null;
      return;
    }
    const previous = resumeFocusRef.current;
    if (!previous) return;
    resumeFocusRef.current = null;
    const target = previous.isConnected ? previous : surface;
    window.setTimeout(() => target.focus({ preventScroll: true }), 0);
  }, [claimed, open, suspend]);

  if (embedded) {
    if (!open || !layer?.mounted || !layer.bodyElement) return null;
    return (
      <>
        {createPortal(
          <div className="standard-overlay__replacement" hidden={!layer.active}>
            <OverlayLayerParentContext.Provider value={layer.id}>{children}</OverlayLayerParentContext.Provider>
          </div>,
          layer.bodyElement,
        )}
        {layer.active && layer.actionsElement && (primary || secondary) && createPortal(
          <ActionButtons primary={primary} secondary={secondary} fullWidth={narrow} />,
          layer.actionsElement,
        )}
      </>
    );
  }

  if (!open || !claimed || typeof document === 'undefined' || !portalTarget) return null;

  const wide = size === 'wide';
  const presentation = narrow ? (wide ? 'full-screen' : phonePresentation) : 'dialog';
  // Any layer opened inside the sheet (a picker, or a sheet that replaces the content) goes back to it: «رجوع», not ✕.
  const layerOpen = Boolean(activeLayer);
  const BackIcon = language === 'ar' ? ArrowRight : ArrowLeft;
  return createPortal(
    <div
      className={`standard-overlay standard-overlay--${presentation}${wide ? ' standard-overlay--wide' : ''}`}
      dir={standardDirection(language)}
      data-suspended={suspend || undefined}
      aria-hidden={suspend || undefined}
    >
      <button
        type="button"
        className="standard-overlay__backdrop"
        aria-label={text.close}
        aria-hidden="true"
        tabIndex={-1}
        onClick={() => dismissRef.current()}
      />
      <div
        ref={surfaceRef}
        className={`standard-overlay__surface standard-overlay__surface--${presentation}${wide && !narrow ? ' standard-overlay__surface--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        {presentation === 'sheet' && <div className="standard-overlay__handle" aria-hidden="true" />}
        <div className="standard-overlay__header">
          <h2 id={titleId}>{activeLayer?.title ?? title}</h2>
          <div className="standard-overlay__header-close">
            <IconButton
              label={layerOpen ? text.back : text.close}
              icon={layerOpen ? <BackIcon /> : <X />}
              disabled={blocked}
              aria-describedby={blockedReason ? closeReasonId : undefined}
              onClick={() => dismissRef.current()}
            />
            {blockedReason && <span id={closeReasonId} className="standard-button__reason">{blockedReason}</span>}
          </div>
        </div>
        <OverlayContext.Provider value={context}>
          <div className="standard-overlay__body">
            <div className="standard-overlay__original" hidden={Boolean(activeLayer)}>{children}</div>
            <div ref={setBodyElement} className="standard-overlay__subview" />
          </div>
          <div className="standard-overlay__actions" hidden={Boolean(activeLayer)}>
            <ActionButtons primary={primary} secondary={secondary} fullWidth={narrow} />
          </div>
          <div ref={setActionsElement} className="standard-overlay__actions" />
        </OverlayContext.Provider>
      </div>
    </div>,
    portalTarget,
  );
}
