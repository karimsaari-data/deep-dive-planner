import { AlertTriangle, Globe, Mail, Phone, User } from "lucide-react";
import type { Outing } from "@/hooks/useOutings";
import { useOutingProviderContact } from "@/hooks/useExternalOutings";
import { externalDisclaimer, formatDateOnly, formatPrice } from "@/lib/externalOuting";
import { formatFullName } from "@/lib/formatName";

/** Bandeau permanent des sorties confiées à un prestataire : avertissement, contact et conditions. */
const ExternalOutingBanner = ({ outing }: { outing: Outing }) => {
  const { data: contact } = useOutingProviderContact(outing.id, !!outing.is_external);
  if (!outing.is_external) return null;

  const price = Number(outing.price_per_person ?? 0);

  return (
    <div
      role="note"
      className="mb-6 rounded-xl border-2 border-orange-500 bg-orange-50 p-4 text-sm text-orange-950 dark:bg-orange-950/30 dark:text-orange-100"
    >
      <p className="mb-2 flex items-center gap-2 font-bold uppercase tracking-wide">
        <AlertTriangle className="h-5 w-5 shrink-0 text-orange-600" />
        Sortie prestataire externe
      </p>
      <div className="space-y-2">
        {externalDisclaimer(outing.provider_name, price > 0).map((text, i) => (
          <p key={i} className={i === 0 ? "font-medium" : undefined}>{text}</p>
        ))}
      </div>

      <dl className="mt-3 space-y-1 border-t border-orange-300 pt-3 dark:border-orange-800">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {contact?.photo && (
            <img src={contact.photo} alt={`Photo de ${contact.contact_name || outing.provider_name}`} className="h-16 w-16 rounded-full border-2 border-orange-300 object-cover" />
          )}
          <dt className="font-semibold">Prestataire : {outing.provider_name}</dt>
          {contact?.contact_name && (
            <dd className="flex items-center gap-1"><User className="h-3.5 w-3.5" />{contact.contact_name}</dd>
          )}
          {contact?.phone && (
            <dd>
              <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`} className="flex items-center gap-1 underline">
                <Phone className="h-3.5 w-3.5" />{contact.phone}
              </a>
            </dd>
          )}
          {contact?.email && (
            <dd>
              <a href={`mailto:${contact.email}`} className="flex items-center gap-1 underline">
                <Mail className="h-3.5 w-3.5" />{contact.email}
              </a>
            </dd>
          )}
          {contact?.website && (
            <dd>
              <a href={contact.website} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 underline">
                <Globe className="h-3.5 w-3.5" />Site web
              </a>
            </dd>
          )}
        </div>
        {outing.organizer && (
          <div>Référent club (inscriptions) : {formatFullName(outing.organizer.first_name, outing.organizer.last_name)}</div>
        )}
        {price > 0 && (
          <div>
            Participation : <strong>{formatPrice(price)}</strong> par personne
            {outing.payment_deadline && <> · à régler avant le {formatDateOnly(outing.payment_deadline)}</>}
          </div>
        )}
        {outing.cancellation_deadline && (
          <div>Annulation possible jusqu'au {formatDateOnly(outing.cancellation_deadline)}</div>
        )}
      </dl>

      {outing.external_conditions && (
        <div className="mt-3 border-t border-orange-300 pt-3 dark:border-orange-800">
          <p className="font-semibold">Conditions</p>
          <p className="whitespace-pre-wrap">{outing.external_conditions}</p>
        </div>
      )}
    </div>
  );
};

export default ExternalOutingBanner;
