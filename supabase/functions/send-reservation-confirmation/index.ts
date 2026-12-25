import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

async function sendEmail(to: string, toName: string, subject: string, html: string) {
  const apiKey = Deno.env.get("BREVO_SMTP_KEY")!;
  
  console.log(`Attempting to send email to ${to} via Brevo API`);
  
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "accept": "application/json",
      "api-key": apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      sender: {
        name: "Team Oxygen",
        email: "email@karimsaari.com",
      },
      to: [{ email: to, name: toName }],
      subject: subject,
      htmlContent: html,
    }),
  });

  if (!response.ok) {
    const errorData = await response.text();
    console.error(`Brevo API error: ${response.status} - ${errorData}`);
    throw new Error(`Brevo API error: ${response.status} - ${errorData}`);
  }

  const data = await response.json();
  console.log(`Email sent successfully to ${to}:`, data);
  return { success: true, messageId: data.messageId };
}

const escapeHtml = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Colonne `date` : formatée en UTC pour ne pas changer de jour
const dayFr = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const priceFr = (price: unknown) =>
  Number(price).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });

// Sortie prestataire : même texte que src/lib/externalOuting.ts (à modifier ensemble)
function externalDisclaimerHtml(outing: any): string {
  const provider = escapeHtml(outing.provider_name || "un prestataire externe");
  return `
    <div style="border:2px solid #ea580c;background:#fff7ed;padding:12px 16px;margin:16px 0;">
      <p><strong>⚠️ SORTIE PRESTATAIRE EXTERNE</strong></p>
      <p><strong>Sortie organisée et encadrée par ${provider}. Team Oxygen n'assure ni l'encadrement ni la sécurité. Cette sortie n'est pas couverte par l'assurance de l'association. Vérifiez vos garanties personnelles et celles du prestataire.</strong></p>
      ${Number(outing.price_per_person ?? 0) > 0 ? `<p>Le règlement est collecté par Team Oxygen via HelloAsso pour le compte de ${provider}, qui reste seul responsable de l'encadrement et de la sécurité.</p>` : ""}
      <p>La licence et l'assurance FSGT sont exigées par le règlement du club pour s'inscrire. Cela ne signifie pas qu'elles couvrent cette sortie.</p>
    </div>`;
}

// Rappel de règlement d'un participant confirmé (chaîne vide si rien à régler)
function externalPaymentHtml(outing: any, paymentStatus: string | null, link: string | null): string {
  const price = Number(outing.price_per_person ?? 0);
  if (!(price > 0) || paymentStatus === "regle" || paymentStatus === "rembourse") return "";
  return `
    <h2>💳 Règlement</h2>
    <p><strong>À régler : ${priceFr(price)}</strong>${outing.payment_deadline ? ` avant le ${dayFr(outing.payment_deadline)}` : ""}</p>
    ${link
      ? `<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0A3A49;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;">Régler sur HelloAsso</a></p>
         <p>Si vous venez de régler, ignorez ce message : le statut est mis à jour manuellement par le référent club.</p>`
      : "<p>Le lien de paiement sera communiqué par le référent club.</p>"}`;
}

async function getPaymentLink(supabase: any, outingId: string): Promise<string | null> {
  const { data } = await supabase
    .from("outing_payment_links")
    .select("helloasso_url")
    .eq("outing_id", outingId)
    .maybeSingle();
  return data?.helloasso_url ?? null;
}

interface ReservationRequest {
  outingId: string;
  type: "registration" | "cancellation" | "waitlist";
}

const handler = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

    // Get auth header from request
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      console.error("Unauthorized: No authorization header");
      return new Response(
        JSON.stringify({ error: "Unauthorized: No authorization header" }),
        { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Create client with user's token for authorization check
    const supabaseAuth = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userError } = await supabaseAuth.auth.getUser();
    if (userError || !user) {
      console.error("Unauthorized: Invalid token", userError);
      return new Response(
        JSON.stringify({ error: "Unauthorized: Invalid token" }),
        { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    console.log(`User ${user.id} requesting reservation confirmation`);

    const { outingId, type: requestedType }: ReservationRequest = await req.json();

    // Use service role for data queries
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Get user profile
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("email, first_name, last_name")
      .eq("id", user.id)
      .single();

    if (profileError || !profile) {
      console.error("Profile not found:", profileError);
      throw new Error("Profil non trouvé");
    }

    // Get outing details
    const { data: outing, error: outingError } = await supabase
      .from("outings")
      .select(`
        *,
        location_details:locations(name, address),
        organizer:profiles!outings_organizer_id_fkey(first_name, last_name, email)
      `)
      .eq("id", outingId)
      .single();

    if (outingError || !outing) {
      console.error("Outing not found:", outingError);
      throw new Error("Sortie non trouvée");
    }

    const isExternal = outing.is_external === true;

    // Le statut en base fait foi : une inscription peut avoir été placée en liste d'attente
    const { data: reservation } = await supabase
      .from("reservations")
      .select("status, payment_status")
      .eq("outing_id", outingId)
      .eq("user_id", user.id)
      .maybeSingle();
    const type = requestedType === "registration" && reservation?.status === "en_attente" ? "waitlist" : requestedType;

    // Le lien de paiement n'est envoyé qu'à un inscrit réellement confirmé
    const paymentHtml =
      isExternal && type === "registration" && reservation?.status === "confirmé"
        ? externalPaymentHtml(outing, reservation.payment_status, await getPaymentLink(supabase, outingId))
        : "";

    console.log(`Processing ${type} confirmation for outing: ${outing.title}`);

    const dateFormatted = new Date(outing.date_time).toLocaleDateString("fr-FR", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Paris",
    });

    const fullName = `${profile.first_name} ${profile.last_name}`;

    // Licence OK = fichier uploadé + date de validité non dépassée (saison en cours)
    let licenseMissing = false;
    if (type === "registration") {
      const { data: licenseRows } = await supabase.rpc("get_users_license_status", { p_user_ids: [user.id] });
      licenseMissing = ((licenseRows ?? []) as { has_license: boolean }[]).some((r) => !r.has_license);
    }

    let subject: string;
    let htmlContent: string;

    if (type === "registration") {
      subject = `✅ Inscription confirmée : ${outing.title}`;
      htmlContent = `
        <h1>Inscription confirmée !</h1>
        <p>Bonjour ${profile.first_name},</p>
        <p>Votre inscription à la sortie <strong>${outing.title}</strong> a bien été prise en compte.</p>
        ${isExternal ? externalDisclaimerHtml(outing) : ""}
        <h2>📅 Détails de la sortie</h2>
        <ul>
          <li><strong>Date :</strong> ${dateFormatted}</li>
          <li><strong>Type :</strong> ${outing.outing_type}</li>
          <li><strong>Lieu :</strong> ${outing.location_details?.name || outing.location}</li>
          ${outing.location_details?.address ? `<li><strong>Adresse :</strong> ${outing.location_details.address}</li>` : ""}
          ${isExternal ? `<li><strong>Prestataire :</strong> ${escapeHtml(outing.provider_name)}</li>` : ""}
          ${outing.organizer ? `<li><strong>${isExternal ? "Référent club (inscriptions)" : "Organisateur"} :</strong> ${outing.organizer.first_name} ${outing.organizer.last_name}</li>` : ""}
        </ul>
        ${outing.description ? `<p><strong>Description :</strong> ${outing.description}</p>` : ""}
        ${isExternal && outing.external_conditions ? `<p><strong>Conditions :</strong> ${escapeHtml(outing.external_conditions).replace(/\n/g, "<br>")}</p>` : ""}
        ${paymentHtml}
        ${isExternal && outing.cancellation_deadline ? `<p><strong>Annulation possible jusqu'au ${dayFr(outing.cancellation_deadline)}.</strong></p>` : ""}
        <h2>📄 Licence à jour indispensable</h2>
        <p>Une licence en cours de validité est <strong>obligatoire</strong> pour participer à la sortie.</p>
        ${licenseMissing ? `<p style="color:#b91c1c;"><strong>⚠️ Votre licence n'est pas à jour dans l'application</strong> (fichier non déposé ou date de validité dépassée). Merci de la déposer dès maintenant depuis votre profil, rubrique « Ma licence ».</p>` : ""}
        <p>En cas d'empêchement, merci d'annuler votre inscription dès que possible pour libérer une place.</p>
        <p>À bientôt !</p>
        <p>L'équipe Team Oxygen</p>
      `;
    } else if (type === "waitlist") {
      subject = `⏳ Liste d'attente : ${outing.title}`;
      htmlContent = `
        <h1>Vous êtes sur liste d'attente</h1>
        <p>Bonjour ${profile.first_name},</p>
        <p>La sortie <strong>${outing.title}</strong> est actuellement complète, mais vous avez été ajouté(e) à la liste d'attente.</p>
        ${isExternal ? externalDisclaimerHtml(outing) : ""}
        <h2>📅 Détails de la sortie</h2>
        <ul>
          <li><strong>Date :</strong> ${dateFormatted}</li>
          <li><strong>Type :</strong> ${outing.outing_type}</li>
          <li><strong>Lieu :</strong> ${outing.location_details?.name || outing.location}</li>
        </ul>
        ${isExternal && Number(outing.price_per_person ?? 0) > 0
          ? "<p>Vous serez automatiquement inscrit(e) si une place se libère : consultez régulièrement la page de la sortie dans l'application. <strong>Ne réglez rien tant que votre place n'est pas confirmée.</strong></p>"
          : "<p>Vous serez automatiquement inscrit(e) si une place se libère. Nous vous enverrons un email de confirmation dans ce cas.</p>"}
        <p>L'équipe Team Oxygen</p>
      `;
    } else {
      subject = `❌ Désinscription : ${outing.title}`;
      htmlContent = `
        <h1>Désinscription confirmée</h1>
        <p>Bonjour ${profile.first_name},</p>
        <p>Votre désinscription de la sortie <strong>${outing.title}</strong> prévue le ${dateFormatted} a bien été prise en compte.</p>
        ${isExternal && reservation?.payment_status === "regle" ? "<p>Votre règlement est enregistré. Le référent club est prévenu et vous contactera au sujet du remboursement, selon les conditions de la sortie.</p>" : ""}
        <p>Nous espérons vous retrouver lors d'une prochaine sortie !</p>
        <p>L'équipe Team Oxygen</p>
      `;
    }

    // Annulation d'un participant déjà réglé : le référent doit traiter le remboursement dans HelloAsso
    if (isExternal && type === "cancellation" && reservation?.status === "annulé" && reservation.payment_status === "regle" && outing.organizer?.email) {
      try {
        await sendEmail(
          outing.organizer.email,
          `${outing.organizer.first_name} ${outing.organizer.last_name}`,
          `💳 Remboursement à étudier : ${outing.title}`,
          `
            <h1>Annulation d'un participant ayant réglé</h1>
            <p>Bonjour ${escapeHtml(outing.organizer.first_name)},</p>
            <p><strong>${escapeHtml(fullName)}</strong> vient d'annuler son inscription à la sortie <strong>${escapeHtml(outing.title)}</strong> (${dateFormatted}). Son règlement de ${priceFr(outing.price_per_person)} est marqué « Réglé ».</p>
            ${outing.cancellation_deadline ? `<p>Date limite d'annulation : ${dayFr(outing.cancellation_deadline)}.</p>` : ""}
            <p>Le remboursement se fait dans HelloAsso. Pensez ensuite à le marquer « Remboursé » dans l'application.</p>
            <p>L'équipe Team Oxygen</p>
          `
        );
      } catch (refundError) {
        console.error("Failed to send refund alert:", refundError);
      }
    }

    // Inscription tardive (alerte J-3 déjà passée) sans licence à jour : prévenir immédiatement les encadrants
    if (licenseMissing && outing.license_alert_sent) {
      try {
        const { data: coInstructors } = await supabase
          .from("outing_co_instructors")
          .select("user_id")
          .eq("outing_id", outing.id);
        const encadrantIds = [
          ...new Set([outing.organizer_id, ...(coInstructors ?? []).map((c: any) => c.user_id)].filter(Boolean)),
        ];
        const { data: encadrants } = await supabase
          .from("profiles")
          .select("email, first_name, last_name")
          .in("id", encadrantIds);

        for (const enc of encadrants ?? []) {
          if (!enc.email) continue;
          await sendEmail(
            enc.email,
            `${enc.first_name} ${enc.last_name}`,
            `⚠️ ${outing.title} : inscription sans licence à jour`,
            `
              <h1>Inscription sans licence à jour</h1>
              <p>Bonjour ${enc.first_name},</p>
              <p><strong>${fullName}</strong> vient de s'inscrire à la sortie <strong>${outing.title}</strong> (${dateFormatted}) sans licence à jour dans l'application (fichier non déposé ou date de validité dépassée).</p>
              <p>Une licence en cours de validité est <strong>indispensable</strong> pour participer. Le participant a été invité à la déposer.</p>
              <p>L'équipe Team Oxygen</p>
            `
          );
        }
      } catch (alertError) {
        console.error("Failed to send late license alert:", alertError);
      }
    }

    try {
      await sendEmail(profile.email, fullName, subject, htmlContent);
      console.log(`Confirmation email sent to ${profile.email}`);

      return new Response(
        JSON.stringify({ success: true }),
        {
          status: 200,
          headers: { "Content-Type": "application/json", ...corsHeaders },
        }
      );
    } catch (emailError) {
      console.error(`Failed to send email to ${profile.email}:`, emailError);
      return new Response(
        JSON.stringify({ success: false, error: String(emailError) }),
        {
          status: 500,
          headers: { "Content-Type": "application/json", ...corsHeaders },
        }
      );
    }
  } catch (error: any) {
    console.error("Error in send-reservation-confirmation:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      {
        status: 500,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      }
    );
  }
};

serve(handler);
