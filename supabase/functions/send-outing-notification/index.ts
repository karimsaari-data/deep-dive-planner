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

interface NotificationRequest {
  outingId: string;
  type: "cancellation" | "reminder" | "removal" | "external_acceptance";
  reason?: string;
  targetUserId?: string;
}

/**
 * Adapte le corps du mail d'annulation au motif choisi par l'organisateur.
 * Renvoie le HTML des paragraphes situés entre la salutation et la formule de fin.
 * Les motifs connus donnent un message dédié ; un motif libre garde une phrase
 * générique suivie d'une ligne « Motif : … ».
 */
function buildCancellationBody(reason: string | undefined, title: string, dateFormatted: string): string {
  const outingRef = `la sortie <strong>${title}</strong> prévue le ${dateFormatted}`;
  const normalized = (reason ?? "").trim().toLowerCase();

  switch (normalized) {
    case "météo défavorable":
      return `<p>Nous sommes au regret de vous informer que ${outingRef} est annulée en raison de conditions météo défavorables. La sécurité de tous reste notre priorité.</p>`;
    case "nombre d'inscrits insuffisant":
      return `<p>Nous sommes au regret de vous informer que ${outingRef} est annulée faute d'un nombre suffisant d'inscrits pour la maintenir dans de bonnes conditions.</p>`;
    case "encadrant indisponible":
      return `<p>Nous sommes au regret de vous informer que ${outingRef} est annulée en raison de l'indisponibilité de l'encadrant.</p>`;
    case "problème logistique":
      return `<p>Nous sommes au regret de vous informer que ${outingRef} est annulée pour un problème logistique.</p>`;
    default: {
      const base = `<p>Nous sommes au regret de vous informer que ${outingRef} a été annulée.</p>`;
      const motif = reason?.trim() ? `<p><strong>Motif :</strong> ${reason.trim()}</p>` : "";
      return base + motif;
    }
  }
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

    console.log(`User ${user.id} attempting notification request`);

    const { outingId, type, reason, targetUserId }: NotificationRequest = await req.json();

    // Use service role for data queries
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Get outing details
    const { data: outing, error: outingError } = await supabase
      .from("outings")
      .select(`
        *,
        location_details:locations(name, address)
      `)
      .eq("id", outingId)
      .single();

    if (outingError || !outing) {
      console.error("Outing not found:", outingError);
      throw new Error("Sortie non trouvée");
    }

    // Verify user is admin or organizer of this outing
    const { data: userRoles } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id);

    const isAdmin = userRoles?.some(r => r.role === "admin");
    const isOrganizer = outing.organizer_id === user.id;

    if (!isAdmin && !isOrganizer) {
      console.error(`User ${user.id} not authorized for outing ${outingId}`);
      return new Response(
        JSON.stringify({ error: "Unauthorized: Must be admin or organizer of this outing" }),
        { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    console.log(`Processing ${type} notification for outing: ${outingId} by user ${user.id}`);

    // Participant ajouté par le référent à une sortie prestataire : il doit accepter lui-même l'avertissement
    if (type === "external_acceptance") {
      if (!outing.is_external || !targetUserId) {
        return new Response(
          JSON.stringify({ error: "Notification réservée à un participant d'une sortie prestataire" }),
          { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
        );
      }

      const { data: pending } = await supabase
        .from("reservations")
        .select("id, external_terms_accepted_at, profile:profiles(email, first_name, last_name)")
        .eq("outing_id", outingId)
        .eq("user_id", targetUserId)
        .eq("status", "en_attente")
        .maybeSingle();
      const target = pending?.profile as any;
      if (!pending || pending.external_terms_accepted_at || !target?.email) {
        return new Response(
          JSON.stringify({ error: "Aucune acceptation en attente pour ce participant" }),
          { status: 404, headers: { "Content-Type": "application/json", ...corsHeaders } }
        );
      }

      await sendEmail(
        target.email,
        `${target.first_name} ${target.last_name}`,
        `✋ Action requise : ${outing.title}`,
        `
          <h1>Confirmez votre place</h1>
          <p>Bonjour ${escapeHtml(target.first_name)},</p>
          <p>Le référent club vous a ajouté(e) à la sortie <strong>${escapeHtml(outing.title)}</strong> (${new Date(outing.date_time).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" })}).</p>
          ${externalDisclaimerHtml(outing)}
          ${Number(outing.price_per_person ?? 0) > 0 ? `<p><strong>Prix : ${priceFr(outing.price_per_person)} par personne</strong>${outing.payment_deadline ? `, à régler avant le ${dayFr(outing.payment_deadline)}` : ""}. Ne réglez rien avant la confirmation de votre place.</p>` : ""}
          <p><strong>Votre place n'est pas encore confirmée.</strong> Ouvrez la page de la sortie dans l'application, lisez l'avertissement et acceptez-le. Si vous ne souhaitez pas participer, annulez l'inscription depuis la même page.</p>
          <p>L'équipe Team Oxygen</p>
        `
      );

      return new Response(
        JSON.stringify({ success: true, notified: 1 }),
        { status: 200, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Single-participant removal (e.g. not selected in a lottery draw)
    if (type === "removal") {
      if (!targetUserId) {
        return new Response(
          JSON.stringify({ error: "targetUserId is required for a removal notification" }),
          { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
        );
      }

      const { data: reservation, error: resError } = await supabase
        .from("reservations")
        .select(`id, status, payment_status, profile:profiles(email, first_name, last_name)`)
        .eq("outing_id", outingId)
        .eq("user_id", targetUserId)
        .in("status", ["confirmé", "en_attente"])
        .maybeSingle();

      if (resError) {
        console.error("Error fetching reservation:", resError);
        throw resError;
      }

      if (!reservation) {
        return new Response(
          JSON.stringify({ error: "Réservation active introuvable pour ce participant" }),
          { status: 404, headers: { "Content-Type": "application/json", ...corsHeaders } }
        );
      }

      const { error: updateError } = await supabase
        .from("reservations")
        .update({ status: "annulé", cancelled_at: new Date().toISOString() })
        .eq("id", reservation.id);

      if (updateError) {
        console.error("Error updating reservation:", updateError);
        throw updateError;
      }

      const dateFormattedRemoval = new Date(outing.date_time).toLocaleDateString("fr-FR", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Paris",
      });

      const profile = reservation.profile as any;
      let emailSent = false;
      if (profile?.email) {
        const fullName = `${profile.first_name} ${profile.last_name}`;
        const subject = `Votre place pour la sortie : ${outing.title}`;
        const defaultMessage = `Votre place pour la sortie <strong>${outing.title}</strong> prévue le ${dateFormattedRemoval} n'a malheureusement pas pu être maintenue.`;
        const htmlContent = `
          <h1>Concernant votre inscription</h1>
          <p>Bonjour ${profile.first_name},</p>
          <p>${reason || defaultMessage}</p>
          ${reservation.payment_status === "regle" ? "<p>Votre règlement est enregistré : le référent club vous contactera pour le remboursement.</p>" : ""}
          <p>Nous espérons vous retrouver lors d'une prochaine sortie !</p>
          <p>L'équipe Team Oxygen</p>
        `;
        try {
          await sendEmail(profile.email, fullName, subject, htmlContent);
          emailSent = true;
        } catch (emailError) {
          console.error(`Failed to send removal email to ${profile.email}:`, emailError);
        }
      }

      return new Response(
        JSON.stringify({ success: true, notified: emailSent ? 1 : 0 }),
        { status: 200, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Get all reservations with user profiles (confirmed and waitlisted)
    const { data: reservations, error: resError } = await supabase
      .from("reservations")
      .select(`
        id,
        status,
        payment_status,
        profile:profiles(email, first_name, last_name)
      `)
      .eq("outing_id", outingId)
      .in("status", ["confirmé", "en_attente"]);

    if (resError) {
      console.error("Error fetching reservations:", resError);
      throw resError;
    }

    console.log(`Found ${reservations?.length ?? 0} reservations to notify`);

    const dateFormatted = new Date(outing.date_time).toLocaleDateString("fr-FR", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Paris",
    });

    const emailResults = [];
    for (const reservation of reservations ?? []) {
      const profile = reservation.profile as any;
      if (!profile?.email) continue;

      const fullName = `${profile.first_name} ${profile.last_name}`;
      const subject = type === "cancellation"
        ? `❌ Annulation de la sortie : ${outing.title}`
        : `⏰ Rappel : ${outing.title} demain`;

      const htmlContent = type === "cancellation"
        ? `
          <h1>Sortie annulée</h1>
          <p>Bonjour ${profile.first_name},</p>
          ${buildCancellationBody(reason, outing.title, dateFormatted)}
          ${reservation.payment_status === "regle" ? "<p>Votre règlement est enregistré : le référent club vous contactera pour le remboursement.</p>" : ""}
          <p>Lieu : ${outing.location_details?.name || outing.location}</p>
          <p>Nous espérons vous retrouver lors d'une prochaine sortie !</p>
          <p>L'équipe Team Oxygen</p>
        `
        : `
          <h1>Rappel de sortie</h1>
          <p>Bonjour ${profile.first_name},</p>
          <p>Nous vous rappelons que vous êtes inscrit(e) à la sortie <strong>${outing.title}</strong> prévue demain :</p>
          <ul>
            <li><strong>Date :</strong> ${dateFormatted}</li>
            <li><strong>Lieu :</strong> ${outing.location_details?.name || outing.location}</li>
            ${outing.location_details?.address ? `<li><strong>Adresse :</strong> ${outing.location_details.address}</li>` : ""}
          </ul>
          ${outing.is_external ? externalDisclaimerHtml(outing) : `
          <h2>⚠️ Rappels de sécurité AIDA</h2>
          <ul>
            <li>Ne jamais pratiquer l'apnée seul</li>
            <li>Toujours avoir un binôme de surveillance</li>
            <li>Respecter les temps de récupération entre les apnées</li>
            <li>S'hydrater correctement avant et après la session</li>
            <li>Signaler tout malaise ou fatigue à l'encadrant</li>
          </ul>`}
          <p>En cas d'empêchement, merci d'annuler votre inscription dès que possible pour libérer une place.</p>
          <p>À demain !</p>
          <p>L'équipe Team Oxygen</p>
        `;

      try {
        const result = await sendEmail(profile.email, fullName, subject, htmlContent);
        emailResults.push({ email: profile.email, success: true });
        console.log(`Email sent to ${profile.email}`);
      } catch (emailError) {
        console.error(`Failed to send email to ${profile.email}:`, emailError);
        emailResults.push({ email: profile.email, success: false, error: String(emailError) });
      }
    }

    // Sortie prestataire annulée : elle disparaît de l'application, le référent garde donc par mail
    // la liste de tous les règlements à rembourser (y compris les désistements antérieurs).
    if (type === "cancellation" && outing.is_external && outing.organizer_id) {
      try {
        const { data: paid } = await supabase
          .from("reservations")
          .select("profile:profiles(first_name, last_name)")
          .eq("outing_id", outingId)
          .eq("payment_status", "regle");
        const { data: referent } = await supabase
          .from("profiles")
          .select("email, first_name, last_name")
          .eq("id", outing.organizer_id)
          .maybeSingle();
        if (paid?.length && referent?.email) {
          await sendEmail(
            referent.email,
            `${referent.first_name} ${referent.last_name}`,
            `💳 ${paid.length} remboursement(s) à traiter : ${outing.title}`,
            `
              <h1>Remboursements à traiter</h1>
              <p>Bonjour ${escapeHtml(referent.first_name)},</p>
              <p>La sortie <strong>${escapeHtml(outing.title)}</strong> (${dateFormatted}) est annulée. Règlements enregistrés (${priceFr(outing.price_per_person ?? 0)} par personne) :</p>
              <ul>${paid.map((r: any) => `<li>${escapeHtml(`${r.profile?.first_name ?? ""} ${r.profile?.last_name ?? ""}`.trim())}</li>`).join("")}</ul>
              <p>Les remboursements se font dans HelloAsso. Conservez ce message : la sortie n'est plus consultable dans l'application.</p>
              <p>L'équipe Team Oxygen</p>
            `
          );
        }
      } catch (refundError) {
        console.error("Failed to send refund list:", refundError);
      }
    }

    // If cancellation, update all reservations to cancelled
    if (type === "cancellation") {
      const { error: updateError } = await supabase
        .from("reservations")
        .update({
          status: "annulé",
          cancelled_at: new Date().toISOString(),
        })
        .eq("outing_id", outingId)
        .in("status", ["confirmé", "en_attente"]);

      if (updateError) {
        console.error("Error updating reservations:", updateError);
      }
    }

    // Mark reminder as sent
    if (type === "reminder") {
      await supabase
        .from("outings")
        .update({ reminder_sent: true })
        .eq("id", outingId);
    }

    const successCount = emailResults.filter(r => r.success).length;

    return new Response(
      JSON.stringify({ 
        success: true, 
        notified: successCount,
        total: reservations?.length ?? 0,
        results: emailResults
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      }
    );
  } catch (error: any) {
    console.error("Error in send-outing-notification:", error);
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
