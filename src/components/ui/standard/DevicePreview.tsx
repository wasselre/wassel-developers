/**
 * A phone or a laptop with live content on its screen (Saad, 13 Dec 2026), so a post, an ad or a brochure is shown
 * instead of described. After two 21st.dev components he gave, «iPhone 16 Pro» and «MacBook Pro», rebuilt from the
 * standard tokens in the style of the WhatsApp line's phone: the shade band (B1.8) for the frame, no platform colours.
 * The originals shared one SVG id, which broke two devices on a page; nothing here needs an id but the switch's own.
 *
 * The switch changes the frame around the content, never the content: `children` stay the same elements, in the same
 * place, through every turn, so a video keeps its place, its sound setting and its load state (TikTok's consent opens
 * only after that exact video has loaded).
 */
import { useId, useState, type ReactNode } from 'react';
import { standardDirection, useStandardLanguage } from './language';
import { ViewSwitch, viewSwitchTabId } from './ViewSwitch';
import './tokens.css';
import './DevicePreview.css';

export type Device = 'phone' | 'laptop';

export interface DevicePreviewProps {
  children: ReactNode;
  /** What the picture shows, for screen readers: «كيف سيظهر المنشور». */
  label: string;
  /** Leave out to let the preview keep its own choice, starting on the phone. */
  device?: Device;
  onDeviceChange?: (device: Device) => void;
  /** Offers «هاتف | حاسوب» above the device. */
  switchable?: boolean;
  /** The phone's size: small 240 × 400, medium 280 × 560 (default), large 320 × 640. The laptop follows: 400, 560 or 720 at most. */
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
    <figure className={`standard-device standard-device--${size} ${className}`.trim()} data-device={shown} data-turn={(turn && turned) || undefined}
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
        <div className="standard-device__body">
          <span className="standard-device__notch" aria-hidden="true" />
          {/* A long caption or page scrolls inside the screen, so the keyboard can reach it too. */}
          <div className="standard-device__screen" id={screen} tabIndex={0}
            {...(switchable ? { role: 'tabpanel', 'aria-labelledby': viewSwitchTabId(id, shown) } : { role: 'group', 'aria-label': label })}>
            {children}
          </div>
        </div>
        <span className="standard-device__base" aria-hidden="true" />
      </div>
    </figure>
  );
}
