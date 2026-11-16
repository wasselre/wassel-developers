import { ChoiceButtons, type ChoiceButtonsProps } from '@/components/ui/standard/ChoiceButtons';

/** ChoiceButtons with its title shown above the group, not only to screen readers (P7.7, L7.2; UI review r1, UI-3). */
export function Choices(props: ChoiceButtonsProps) {
  return (
    <div className="reader__choices">
      <p className="reader__group-label" aria-hidden="true">{props.label}</p>
      <ChoiceButtons {...props} />
    </div>
  );
}
