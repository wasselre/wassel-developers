/**
 * A real-looking phone or laptop with live content on its screen (Saad, 13 Dec 2026), so a post, an ad or a brochure is
 * shown instead of described. The devices are the two 21st.dev components he gave, drawn exactly as given (DeviceFrames).
 *
 * The switch changes the device around the content, never the content: `children` stay the same elements, in the same
 * place, through every turn, so a video keeps its place, its sound setting and its load state (TikTok's consent opens
 * only after that exact video has loaded). That is why the screen is an ordinary element between two drawings.
 */
import { createContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { LaptopBody, LaptopNotch, PhoneBody, PhoneIsland } from './DeviceFrames';
import { standardDirection, useStandardLanguage } from './language';
import { ViewSwitch, viewSwitchTabId } from './ViewSwitch';
import './tokens.css';
import './DevicePreview.css';

export type Device = 'phone' | 'laptop';

/** Which device is around the content, for a drawing that follows it (PostPreview). */
export const ShownDevice = createContext<Device>('phone');

export interface DevicePreviewProps {
  children: ReactNode;
  /** What the picture shows, for screen readers: «كيف سيظهر المنشور». */
  label: string;
  /** Leave out to let the preview keep its own choice, starting on the phone. */
  device?: Device;
  onDeviceChange?: (device: Device) => void;
  /** Offers «هاتف | حاسوب» above the device. */
  switchable?: boolean;
  /** The phone's size: small 200 × 400, medium 280 × 560 (default), large 320 × 640. The laptop follows: 456, 640 or 820 wide at most. */
  size?: 'small' | 'medium' | 'large';
  /** The short turn when the device changes (F6's recorded decision, 13 Dec 2026); none under reduced motion. */
  turn?: boolean;
  /** The quiet word above the device, «معاينة»; null where the page already says it. */
  caption?: string | null;
  className?: string;
}

const TEXT = {
  ar: { preview: 'معاينة', device: 'الجهاز', phone: 'هاتف', laptop: 'حاسوب' },
  en: { preview: 'Preview', device: 'Device', phone: 'Phone', laptop: 'Laptop' },
} as const;

export function DevicePreview({ children, label, device, onDeviceChange, switchable = false, size = 'medium', turn = true, caption, className = '' }: DevicePreviewProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const id = useId();
  const [own, setOwn] = useState<Device>('phone');
  // The turn belongs to the switch: a device that is only being drawn for the first time stays still.
  const [turned, setTurned] = useState(false);
  // A stop for the keyboard only when there is something to scroll.
  const screenRef = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const node = screenRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const look = () => setScrolls(node.scrollHeight > node.clientHeight + 1);
    const watch = new ResizeObserver(look);
    watch.observe(node);
    for (const child of node.children) watch.observe(child);
    look();
    return () => watch.disconnect();
  }, [children]);
  const shown = device ?? own;
  const screen = `${id}-screen`;
  const words = caption === undefined ? text.preview : caption;
  const choose = (next: string) => {
    const to: Device = next === 'laptop' ? 'laptop' : 'phone';
    if (to === shown) return;
    setTurned(true);
    if (device === undefined) setOwn(to);
    onDeviceChange?.(to);
  };
  return (
    <figure className={`standard-device standard-device--${size} ${className}`.trim()} data-device={shown} data-switchable={switchable || undefined} data-turn={(turn && turned) || undefined}
      dir={standardDirection(language)} aria-label={label}>
      {(words || switchable) && (
        <figcaption className="standard-device__head">
          {words && <span className="standard-device__caption">{words}</span>}
          {switchable && (
            <ViewSwitch id={id} label={text.device} panelId={screen} value={shown} onChange={choose}
              items={[{ key: 'phone', label: text.phone }, { key: 'laptop', label: text.laptop }]} />
          )}
        </figcaption>
      )}
      <div className="standard-device__stage">
        <div className="standard-device__unit">
          {shown === 'phone' ? <PhoneBody /> : <LaptopBody />}
          <div ref={screenRef} className="standard-device__screen" id={screen} tabIndex={scrolls ? 0 : undefined}
            {...(switchable ? { role: 'tabpanel', 'aria-labelledby': viewSwitchTabId(id, shown) } : { role: 'group', 'aria-label': label })}>
            <ShownDevice.Provider value={shown}>{children}</ShownDevice.Provider>
          </div>
          {shown === 'phone' ? <PhoneIsland /> : <LaptopNotch />}
        </div>
      </div>
    </figure>
  );
}
