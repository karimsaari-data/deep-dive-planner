import { CheckCircle2, CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Outing, Reservation } from "@/hooks/useOutings";
import { useOutingPaymentLink } from "@/hooks/useExternalOutings";
import { formatDateOnly, formatPrice } from "@/lib/externalOuting";

/** Règlement d'un participant confirmé : lien HelloAsso, montant, échéance et statut. */
const ExternalPaymentBlock = ({ outing, reservation }: { outing: Outing; reservation: Reservation }) => {
  const price = Number(outing.price_per_person ?? 0);
  const canPay = !!outing.is_external && price > 0 && reservation.status === "confirmé";
  const { data: link, isLoading } = useOutingPaymentLink(outing.id, canPay);
  if (!canPay) return null;

  if (reservation.payment_status === "regle") {
    return (
      <p className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm font-medium text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
        <CheckCircle2 className="h-4 w-4 shrink-0" />
        Règlement de {formatPrice(price)} enregistré
      </p>
    );
  }
  if (reservation.payment_status === "rembourse") {
    return <p className="rounded-md border p-3 text-sm">Votre règlement a été remboursé.</p>;
  }

  return (
    <div className="space-y-2 rounded-md border border-orange-300 p-3">
      <p className="text-sm">
        <strong>À régler : {formatPrice(price)}</strong>
        {outing.payment_deadline && <> avant le {formatDateOnly(outing.payment_deadline)}</>}
      </p>
      {link ? (
        <>
          <Button variant="ocean" className="w-full gap-2" asChild>
            <a href={link} target="_blank" rel="noopener noreferrer">
              <CreditCard className="h-4 w-4" />
              Régler sur HelloAsso
            </a>
          </Button>
          <p className="text-xs text-muted-foreground">
            Le statut passe à « Réglé » après vérification par le référent club : un délai est normal après votre paiement.
          </p>
        </>
      ) : (
        !isLoading && (
          <p className="text-xs text-muted-foreground">Le lien de paiement sera communiqué par le référent club.</p>
        )
      )}
    </div>
  );
};

export default ExternalPaymentBlock;
