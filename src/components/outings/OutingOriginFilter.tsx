import { Button } from "@/components/ui/button";
import type { OutingOrigin } from "@/lib/externalOuting";

const OPTIONS: { value: OutingOrigin; label: string }[] = [
  { value: "all", label: "Toutes" },
  { value: "club", label: "Club" },
  { value: "external", label: "Prestataire" },
];

interface OutingOriginFilterProps {
  value: OutingOrigin;
  onChange: (value: OutingOrigin) => void;
}

/** Sorties encadrées par le club ou confiées à un prestataire externe. */
const OutingOriginFilter = ({ value, onChange }: OutingOriginFilterProps) => (
  <div role="group" aria-label="Encadrement de la sortie" className="flex flex-wrap items-center gap-2">
    {OPTIONS.map((option) => (
      <Button
        key={option.value}
        type="button"
        size="sm"
        variant={value === option.value ? "ocean" : "outline"}
        aria-pressed={value === option.value}
        onClick={() => onChange(option.value)}
      >
        {option.label}
      </Button>
    ))}
  </div>
);

export default OutingOriginFilter;
