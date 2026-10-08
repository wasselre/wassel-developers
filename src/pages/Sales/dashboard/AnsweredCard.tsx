import OutcomeSummary, { type OutcomeSummaryProps } from './OutcomeSummary';

export default function AnsweredCard(props: OutcomeSummaryProps) {
  return <OutcomeSummary {...props} outcome="answered"/>;
}
