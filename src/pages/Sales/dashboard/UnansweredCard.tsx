import OutcomeSummary, { type OutcomeSummaryProps } from './OutcomeSummary';

export default function UnansweredCard(props: OutcomeSummaryProps & { detailsAvailable: boolean }) {
  return <OutcomeSummary {...props} outcome="unanswered"/>;
}
