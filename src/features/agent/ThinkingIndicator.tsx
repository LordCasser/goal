import { useTranslation } from "../../lib/i18n";
import { TextShimmer } from "../../components/arc";

/** Calm live status row powered by Arc TextShimmer; keeps role="status" for accessibility. */
export function ThinkingIndicator({ label }: { label?: string }) {
  const { t } = useTranslation("ai");
  const text = label ?? t("agent.thinking");
  return (
    <p
      role="status"
      aria-live="polite"
      className="coach-thinking flex items-center gap-2 text-caption text-secondary"
    >
      <TextShimmer active>{text}</TextShimmer>
    </p>
  );
}
