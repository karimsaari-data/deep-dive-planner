import { useId } from "react";
import { AlertTriangle } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { Outing } from "@/hooks/useOutings";
import { externalDisclaimer, formatDateOnly, formatPrice } from "@/lib/externalOuting";

interface ExternalTermsCheckboxProps {
  outing: Outing;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/** Acceptation obligatoire de l'avertissement (également imposée par la base). */
const ExternalTermsCheckbox = ({ outing, checked, onCheckedChange }: ExternalTermsCheckboxProps) => {
  const id = useId();
  const price = Number(outing.price_per_person ?? 0);

  return (
    <div className="space-y-3 rounded-md border-2 border-orange-500 bg-orange-50 p-3 text-sm text-orange-950 dark:bg-orange-950/30 dark:text-orange-100">
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0 text-orange-600" />
            Sortie prestataire externe
          </p>
          {externalDisclaimer(outing.provider_name, price > 0).map((text, i) => (
            <p key={i}>{text}</p>
          ))}
          {price > 0 && (
            <p className="font-medium">
              Participation : {formatPrice(price)} par personne
              {outing.payment_deadline && <>, à régler avant le {formatDateOnly(outing.payment_deadline)}</>}. Le lien
              de paiement est communiqué une fois l'inscription confirmée.
            </p>
          )}
          {outing.external_conditions && (
            <p className="whitespace-pre-wrap">Conditions : {outing.external_conditions}</p>
          )}
          <p>
            Vos nom, téléphone, niveau d'apnée et contact d'urgence peuvent être transmis au prestataire pour
            l'organisation et la sécurité de la sortie.
          </p>
      <div className="flex items-start gap-3">
        <Checkbox id={id} checked={checked} onCheckedChange={(v) => onCheckedChange(v === true)} className="mt-0.5" />
        <Label htmlFor={id} className="cursor-pointer font-medium leading-snug">
          J'ai lu cet avertissement : Team Oxygen n'encadre pas, ne sécurise pas et n'assure pas cette sortie.
        </Label>
      </div>
    </div>
  );
};

export default ExternalTermsCheckbox;
