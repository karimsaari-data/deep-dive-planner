import { z } from "zod";

/**
 * Sorties confiées à un prestataire externe.
 *
 * Toute modification du texte de l'avertissement impose de changer la version :
 * elle est enregistrée avec chaque acceptation (reservations.external_terms_version).
 * Le même texte est repris dans les e-mails (supabase/functions/send-*).
 */
export const EXTERNAL_TERMS_VERSION = "v2-2026-12";

export type PaymentStatus = "a_regler" | "regle" | "rembourse";

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  a_regler: "À régler",
  regle: "Réglé",
  rembourse: "Remboursé",
};

export const externalDisclaimer = (providerName: string | null | undefined, hasPrice: boolean): string[] => {
  const provider = providerName || "un prestataire externe";
  return [
    `Sortie organisée et encadrée par ${provider}. Team Oxygen n'assure ni l'encadrement ni la sécurité. Cette sortie n'est pas couverte par l'assurance de l'association. Vérifiez vos garanties personnelles et celles du prestataire.`,
    ...(hasPrice
      ? [
          `Le règlement est collecté par Team Oxygen via HelloAsso pour le compte de ${provider}, qui reste seul responsable de l'encadrement et de la sécurité.`,
        ]
      : []),
    "La licence et l'assurance FSGT sont exigées par le règlement du club pour s'inscrire. Cela ne signifie pas qu'elles couvrent cette sortie.",
  ];
};

export const formatPrice = (price: number | string): string =>
  Number(price).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });

/** « 2027-01-15 » (colonne date, sans fuseau) → « 15 janvier 2027 » */
export const formatDateOnly = (date: string): string => {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
};

/** Date locale au format des champs `<input type="date">` */
export const toDateInput = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

// Même règle que la contrainte CHECK de outing_payment_links
export const HELLOASSO_URL_REGEX = /^https:\/\/([a-z0-9-]+\.)*helloasso\.com(\/[^\s<>"']*)?$/i;

export interface ExternalOutingValues {
  providerId: string;
  /** Tarif bateau (départ) choisi ; vide si non renseigné */
  rateId: string;
  price: string;
  helloassoUrl: string;
  paymentDeadline: string;
  cancellationDeadline: string;
  conditions: string;
}

export const EMPTY_EXTERNAL_VALUES: ExternalOutingValues = {
  providerId: "",
  rateId: "",
  price: "",
  helloassoUrl: "",
  paymentDeadline: "",
  cancellationDeadline: "",
  conditions: "",
};

export type ExternalOutingErrors = Partial<Record<keyof ExternalOutingValues, string>>;

export const parsePrice = (price: string): number | null => {
  const cleaned = price.trim().replace(",", ".");
  return cleaned === "" ? null : Number(cleaned);
};

const externalOutingSchema = z.object({
  providerId: z.string().min(1, "Sélectionnez le prestataire"),
  rateId: z.string(),
  price: z
    .string()
    .refine((v) => v.trim() === "" || /^\d{1,5}([.,]\d{1,2})?$/.test(v.trim()), "Montant invalide (ex. 45 ou 45,50)"),
  helloassoUrl: z
    .string()
    .trim()
    .max(500, "Lien trop long")
    .refine((v) => v === "" || HELLOASSO_URL_REGEX.test(v), "Le lien doit commencer par https:// et pointer vers helloasso.com"),
  paymentDeadline: z.string(),
  cancellationDeadline: z.string(),
  conditions: z.string().max(2000, "2000 caractères maximum"),
});

/** Renvoie les erreurs par champ (objet vide si tout est valide). */
export const validateExternalOuting = (values: ExternalOutingValues, outingDate?: Date): ExternalOutingErrors => {
  const errors: ExternalOutingErrors = {};
  const parsed = externalOutingSchema.safeParse(values);
  if (parsed.success === false) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as keyof ExternalOutingValues;
      errors[key] ??= issue.message;
    }
  }
  if (values.helloassoUrl.trim() && !errors.price && !(Number(parsePrice(values.price)) > 0)) {
    errors.price = "Indiquez le prix par personne pour utiliser un lien de paiement";
  }
  if (outingDate) {
    const day = toDateInput(outingDate);
    if (values.paymentDeadline > day) errors.paymentDeadline = "La date doit précéder la sortie";
    if (values.cancellationDeadline > day) errors.cancellationDeadline = "La date doit précéder la sortie";
  }
  return errors;
};

/** Colonnes de `outings` correspondant aux champs saisis (hors lien HelloAsso, table séparée). */
export const toExternalColumns = (values: ExternalOutingValues) => ({
  provider_id: values.providerId,
  price_per_person: parsePrice(values.price),
  payment_deadline: values.paymentDeadline || null,
  cancellation_deadline: values.cancellationDeadline || null,
  external_conditions: values.conditions.trim() || null,
});

/** Part du bateau financée par l'association, une fois les participations déduites. */
export const clubContribution = (boatCost: number, price: number, participants: number): number =>
  Math.max(0, boatCost - price * participants);

interface CancellableOuting {
  is_external?: boolean;
  cancellation_deadline?: string | null;
}

/** Rappel affiché avant l'annulation d'une inscription à une sortie prestataire. */
export const externalCancellationNotice = (
  outing: CancellableOuting | null | undefined,
  paymentStatus?: string | null
): string | null => {
  if (!outing?.is_external) return null;
  const parts: string[] = [];
  if (outing.cancellation_deadline) {
    parts.push(
      toDateInput(new Date()) > outing.cancellation_deadline
        ? `La date limite d'annulation (${formatDateOnly(outing.cancellation_deadline)}) est dépassée : le remboursement n'est pas garanti.`
        : `Annulation possible jusqu'au ${formatDateOnly(outing.cancellation_deadline)}.`
    );
  }
  if (paymentStatus === "regle") {
    parts.push("Votre règlement est enregistré : le référent club sera prévenu et vous contactera au sujet du remboursement.");
  }
  parts.push("Une réinscription demandera d'accepter à nouveau l'avertissement et vous placera en fin de liste.");
  return parts.join(" ");
};

export type InsuranceStatus = "missing" | "expired" | "soon" | "ok";

/** Validité de la RC pro à une date donnée (aujourd'hui par défaut). « soon » : moins de 30 jours restants. */
export const insuranceStatus = (expiry: string | null | undefined, on: Date = new Date()): InsuranceStatus => {
  if (!expiry) return "missing";
  if (expiry < toDateInput(on)) return "expired";
  const limit = new Date(on);
  limit.setDate(limit.getDate() + 30);
  return expiry <= toDateInput(limit) ? "soon" : "ok";
};

/** Message à afficher si la RC pro ne couvre pas la sortie, sinon null. */
export const insuranceWarning = (expiry: string | null | undefined, outingDate: Date = new Date()): string | null => {
  const status = insuranceStatus(expiry, outingDate);
  if (status === "missing") return "Assurance RC pro du prestataire non renseignée : demandez l'attestation avant la sortie.";
  if (status === "expired") {
    return expiry! < toDateInput(new Date())
      ? `Assurance RC pro du prestataire expirée depuis le ${formatDateOnly(expiry!)}.`
      : `Assurance RC pro du prestataire valable jusqu'au ${formatDateOnly(expiry!)} seulement, avant la date de la sortie.`;
  }
  return null;
};

/** Vignette carrée (JPEG en data URI) enregistrée dans la fiche du prestataire. */
export const toPhotoThumbnail = async (file: File, size = 192): Promise<string> => {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image illisible");
  // Portrait : cadrage au tiers haut, où se trouve le visage
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 3, side, side, 0, 0, size, size);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.8);
};

/** Filtre des listes de sorties : encadrées par le club ou confiées à un prestataire */
export type OutingOrigin = "all" | "club" | "external";

export const matchesOrigin = (outing: { is_external?: boolean | null }, origin: OutingOrigin): boolean =>
  origin === "all" || (origin === "external") === !!outing.is_external;
