import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0";

const CRON_SECRET = Deno.env.get("CRON_SECRET");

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

const dateFr = (iso: string) =>
  new Date(iso).toLocaleDateString("fr-FR", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Paris",
  });

// Licence OK = fichier uploadé + date de validité non dépassée (saison en cours)
async function getMissingLicenseUserIds(supabase: any, userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const { data } = await supabase.rpc("get_users_license_status", { p_user_ids: userIds });
  return new Set<string>(
    ((data ?? []) as { user_id: string; has_license: boolean }[])
      .filter((r) => !r.has_license)
      .map((r) => r.user_id)
  );
}

// Organisateur + co-encadrants d'une sortie
async function getEncadrants(supabase: any, outing: any) {
  const { data: coInstructors } = await supabase
    .from("outing_co_instructors")
    .select("user_id")
    .eq("outing_id", outing.id);
  const ids = [
    ...new Set([outing.organizer_id, ...(coInstructors ?? []).map((c: any) => c.user_id)].filter(Boolean)),
  ];
  if (ids.length === 0) return [];
  const { data: encadrants } = await supabase
    .from("profiles")
    .select("email, first_name, last_name")
    .in("id", ids);
  return encadrants ?? [];
}

// RC pro des prestataires actifs : e-mail aux administrateurs 30 jours avant l'échéance, puis à l'expiration.
// La clé enregistrée contient la date d'expiration : un renouvellement réarme l'alerte.
async function alertProviderInsurance(supabase: any) {
  const now = new Date();
  const hour = Number(now.toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/Paris" }));
  if (hour < 8 || hour > 20) return;

  const isoDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });
  const today = isoDay(now);
  const { data: providers, error } = await supabase
    .from("external_providers")
    .select("id, name, contact_name, phone, email, insurance_company, insurance_expiry, insurance_alert_key")
    .eq("is_active", true)
    .not("insurance_expiry", "is", null)
    .lte("insurance_expiry", isoDay(new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)));
  if (error) throw error;

  const due = (providers ?? [])
    .map((p: any) => {
      const expired = p.insurance_expiry < today;
      return { ...p, expired, key: `${p.insurance_expiry}:${expired ? "expired" : "soon"}` };
    })
    .filter((p: any) => p.key !== p.insurance_alert_key);
  if (due.length === 0) return;

  const { data: roles } = await supabase.from("user_roles").select("user_id").eq("role", "admin");
  const { data: admins } = await supabase
    .from("profiles")
    .select("email, first_name, last_name")
    .in("id", (roles ?? []).map((r: any) => r.user_id));

  for (const p of due) {
    let sent = 0;
    for (const admin of admins ?? []) {
      if (!admin.email) continue;
      try {
        await sendEmail(
          admin.email,
          `${admin.first_name} ${admin.last_name}`,
          p.expired ? `⛔ RC pro expirée : ${p.name}` : `⚠️ RC pro à renouveler : ${p.name}`,
          `
            <h1>Assurance RC pro ${p.expired ? "expirée" : "à renouveler"}</h1>
            <p>Bonjour ${escapeHtml(admin.first_name)},</p>
            <p>L'assurance RC pro du prestataire <strong>${escapeHtml(p.name)}</strong>${p.insurance_company ? ` (${escapeHtml(p.insurance_company)})` : ""} ${p.expired ? "a expiré" : "arrive à échéance"} le <strong>${dayFr(p.insurance_expiry)}</strong>.</p>
            <p>Demandez-lui la nouvelle attestation${p.expired ? " et ne maintenez aucune sortie avant de l'avoir reçue" : ""}, puis mettez sa fiche à jour : Administration, onglet « Prestataires ».</p>
            ${p.contact_name || p.phone || p.email ? `<p>Contact : ${[p.contact_name, p.phone, p.email].filter(Boolean).map(escapeHtml).join(" · ")}</p>` : ""}
            <p>L'équipe Team Oxygen</p>
          `
        );
        sent++;
      } catch (emailError) {
        console.error(`Failed to send insurance alert for provider ${p.id}:`, emailError);
      }
    }
    if (sent > 0) {
      await supabase.from("external_providers").update({ insurance_alert_key: p.key }).eq("id", p.id);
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

    // Authorization check: cron secret, service role key, internal cron token, or admin user
    const authHeader = req.headers.get("Authorization");
    const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;

    // Internal cron token: a random secret stored in Vault and sent by the pg_cron job.
    // Validated via the service-role-only RPC public.check_reminders_token so the token
    // never needs to be configured as a function env var.
    let cronTokenValid = false;
    if (bearer) {
      const svc = createClient(supabaseUrl, supabaseServiceKey);
      const { data } = await svc.rpc("check_reminders_token", { p_token: bearer });
      cronTokenValid = data === true;
    }

    // Check for cron secret authorization
    if (CRON_SECRET && authHeader === `Bearer ${CRON_SECRET}`) {
      console.log("Authorized via CRON_SECRET");
    } else if (authHeader === `Bearer ${supabaseServiceKey}`) {
      // Allow service role key for internal cron calls
      console.log("Authorized via SERVICE_ROLE_KEY (cron job)");
    } else if (cronTokenValid) {
      console.log("Authorized via internal cron token (Vault)");
    } else if (authHeader) {
      // Check for admin user authorization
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

      // Use service role to check if user is admin
      const supabaseService = createClient(supabaseUrl, supabaseServiceKey);
      const { data: userRoles } = await supabaseService
        .from("user_roles")
        .select("role")
        .eq("user_id", user.id);

      const isAdmin = userRoles?.some(r => r.role === "admin");
      if (!isAdmin) {
        console.error(`User ${user.id} is not an admin`);
        return new Response(
          JSON.stringify({ error: "Unauthorized: Admin access required" }),
          { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders } }
        );
      }
      console.log(`Authorized via admin user: ${user.id}`);
    } else {
      console.error("Unauthorized: No authorization provided");
      return new Response(
        JSON.stringify({ error: "Unauthorized: No authorization provided" }),
        { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    console.log("Starting reminder check...");

    // Une erreur ici ne doit pas bloquer les rappels de sortie
    try {
      await alertProviderInsurance(supabase);
    } catch (insuranceError) {
      console.error("Error in provider insurance alert:", insuranceError);
    }

    // Phase 1 : alerte licences à J-3 (une seule fois par sortie).
    // Les participants sans licence à jour sont relancés et les encadrants reçoivent le récapitulatif.
    const in72Hours = new Date(Date.now() + 72 * 60 * 60 * 1000);
    const { data: licenseOutings, error: licenseOutingsError } = await supabase
      .from("outings")
      .select(`
        *,
        location_details:locations(name, address)
      `)
      .eq("license_alert_sent", false)
      .eq("is_deleted", false)
      .gte("date_time", new Date().toISOString())
      .lte("date_time", in72Hours.toISOString());

    if (licenseOutingsError) {
      console.error("Error fetching outings for license alert:", licenseOutingsError);
    }

    for (const outing of licenseOutings ?? []) {
      const { data: confirmed } = await supabase
        .from("reservations")
        .select(`
          user_id,
          profile:profiles(email, first_name, last_name)
        `)
        .eq("outing_id", outing.id)
        .eq("status", "confirmé");

      const missing = await getMissingLicenseUserIds(supabase, (confirmed ?? []).map((r: any) => r.user_id));
      const missingReservations = (confirmed ?? []).filter((r: any) => missing.has(r.user_id));
      const when = dateFr(outing.date_time);

      for (const r of missingReservations) {
        const profile = (r as any).profile;
        if (!profile?.email) continue;
        try {
          await sendEmail(
            profile.email,
            `${profile.first_name} ${profile.last_name}`,
            `📄 Licence à fournir avant la sortie : ${outing.title}`,
            `
              <h1>Licence à fournir</h1>
              <p>Bonjour ${profile.first_name},</p>
              <p>Vous êtes inscrit(e) à la sortie <strong>${outing.title}</strong> (${when}).</p>
              ${outing.is_external ? externalDisclaimerHtml(outing) : ""}
              <p><strong>Une licence à jour est indispensable pour participer.</strong> Votre licence n'est pas à jour dans l'application (fichier non déposé ou date de validité dépassée).</p>
              <p>Merci de la déposer dès maintenant depuis votre profil, rubrique « Ma licence ». ${outing.is_external ? "" : "Sans licence valide, l'accès à l'eau pourra vous être refusé."}</p>
              <p>L'équipe Team Oxygen</p>
            `
          );
        } catch (emailError) {
          console.error(`Failed to send license request to ${profile.email}:`, emailError);
        }
      }

      if (missingReservations.length > 0) {
        const names = missingReservations
          .map((r: any) => `${r.profile?.first_name ?? ""} ${r.profile?.last_name ?? ""}`.trim())
          .filter(Boolean);
        for (const enc of await getEncadrants(supabase, outing)) {
          if (!enc.email) continue;
          try {
            await sendEmail(
              enc.email,
              `${enc.first_name} ${enc.last_name}`,
              `⚠️ ${outing.title} : ${names.length} participant(s) sans licence à jour`,
              `
                <h1>Licences à vérifier</h1>
                <p>Bonjour ${enc.first_name},</p>
                <p>Pour la sortie <strong>${outing.title}</strong> (${when}), ${names.length} participant(s) inscrit(s) n'ont pas de licence à jour dans l'application (fichier non déposé ou date de validité dépassée) :</p>
                <ul>${names.map((n: string) => `<li>${n}</li>`).join("")}</ul>
                <p>Une licence en cours de validité est <strong>indispensable</strong> pour participer. Ils viennent d'être relancés ; un nouveau récapitulatif vous sera envoyé la veille de la sortie.</p>
                <p>L'équipe Team Oxygen</p>
              `
            );
          } catch (emailError) {
            console.error(`Failed to send license alert to ${enc.email}:`, emailError);
          }
        }
      }

      await supabase.from("outings").update({ license_alert_sent: true }).eq("id", outing.id);
    }

    // Phase 2 : rappel de la veille.
    // Find upcoming outings (within the next 24h) that haven't had reminders sent yet.
    // Using a rolling [now, now+24h] window (rather than a narrow 24-26h band) makes the
    // job robust to its scheduling cadence: an hourly cron reminds each outing as soon as
    // it enters the 24h window, and the reminder_sent flag guarantees a single send.
    const now = new Date();
    const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const { data: upcomingOutings, error: outingsError } = await supabase
      .from("outings")
      .select(`
        *,
        location_details:locations(name, address)
      `)
      .eq("reminder_sent", false)
      .gte("date_time", now.toISOString())
      .lte("date_time", in24Hours.toISOString());

    if (outingsError) {
      console.error("Error fetching outings:", outingsError);
      throw outingsError;
    }

    console.log(`Found ${upcomingOutings?.length ?? 0} outings needing reminders`);

    let totalNotified = 0;

    for (const outing of upcomingOutings ?? []) {
      // Get confirmed reservations
      const { data: reservations, error: resError } = await supabase
        .from("reservations")
        .select(`
          id,
          user_id,
          payment_status,
          profile:profiles(email, first_name, last_name)
        `)
        .eq("outing_id", outing.id)
        .eq("status", "confirmé");

      if (resError) {
        console.error(`Error fetching reservations for ${outing.id}:`, resError);
        continue;
      }

      const isExternal = outing.is_external === true;
      const paymentLink = isExternal ? await getPaymentLink(supabase, outing.id) : null;

      const dateFormatted = new Date(outing.date_time).toLocaleDateString("fr-FR", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Paris",
      });

      // Licence OK = fichier uploadé + date de validité non dépassée (saison en cours)
      const { data: licenseRows } = await supabase.rpc("get_users_license_status", {
        p_user_ids: (reservations ?? []).map((r: any) => r.user_id),
      });
      const missingLicenseUserIds = new Set<string>(
        ((licenseRows ?? []) as { user_id: string; has_license: boolean }[])
          .filter((r) => !r.has_license)
          .map((r) => r.user_id)
      );

      for (const reservation of reservations ?? []) {
        const profile = reservation.profile as any;
        if (!profile?.email) continue;

        const fullName = `${profile.first_name} ${profile.last_name}`;
        const licenseMissing = missingLicenseUserIds.has((reservation as any).user_id);

        try {
          await sendEmail(
            profile.email,
            fullName,
            `⏰ Rappel : ${outing.title} demain`,
            `
              <h1>Rappel de sortie</h1>
              <p>Bonjour ${profile.first_name},</p>
              <p>Nous vous rappelons que vous êtes inscrit(e) à la sortie <strong>${outing.title}</strong> prévue demain :</p>
              <ul>
                <li><strong>Date :</strong> ${dateFormatted}</li>
                <li><strong>Lieu :</strong> ${outing.location_details?.name || outing.location}</li>
                ${outing.location_details?.address ? `<li><strong>Adresse :</strong> ${outing.location_details.address}</li>` : ""}
              </ul>
              ${isExternal ? externalDisclaimerHtml(outing) + externalPaymentHtml(outing, (reservation as any).payment_status, paymentLink) : `
              <h2>⚠️ Rappels de sécurité AIDA</h2>
              <ul>
                <li>Ne jamais pratiquer l'apnée seul</li>
                <li>Toujours avoir un binôme de surveillance</li>
                <li>Respecter les temps de récupération entre les apnées</li>
                <li>S'hydrater correctement avant et après la session</li>
                <li>Signaler tout malaise ou fatigue à l'encadrant</li>
              </ul>`}
              <h2>📄 Licence à jour indispensable</h2>
              <p>Une licence en cours de validité est <strong>obligatoire</strong> pour participer à la sortie. ${isExternal ? "" : "Sans licence à jour, l'accès à l'eau pourra être refusé."}</p>
              ${licenseMissing ? `<p style="color:#b91c1c;"><strong>⚠️ Votre licence n'est pas à jour dans l'application</strong> (fichier non déposé ou date de validité dépassée). Merci de l'ajouter dès maintenant depuis votre profil, rubrique « Ma licence ».</p>` : ""}
              <p>En cas d'empêchement, merci d'annuler votre inscription dès que possible pour libérer une place.</p>
              <p>À demain !</p>
              <p>L'équipe Team Oxygen</p>
            `
          );
          totalNotified++;
          console.log(`Reminder sent to ${profile.email} for outing ${outing.title}`);
        } catch (emailError) {
          console.error(`Failed to send reminder to ${profile.email}:`, emailError);
        }
      }

      // Alerte encadrants (organisateur + co-encadrants) : participants sans licence à jour
      const missingNames = (reservations ?? [])
        .filter((r: any) => missingLicenseUserIds.has(r.user_id))
        .map((r: any) => `${r.profile?.first_name ?? ""} ${r.profile?.last_name ?? ""}`.trim())
        .filter(Boolean);

      if (missingNames.length > 0) {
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
          try {
            await sendEmail(
              enc.email,
              `${enc.first_name} ${enc.last_name}`,
              `⚠️ ${outing.title} : ${missingNames.length} participant(s) sans licence à jour`,
              `
                <h1>Licences à vérifier</h1>
                <p>Bonjour ${enc.first_name},</p>
                <p>Pour la sortie <strong>${outing.title}</strong> (${dateFormatted}), ${missingNames.length} participant(s) inscrit(s) n'ont pas de licence à jour dans l'application (fichier non déposé ou date de validité dépassée) :</p>
                <ul>${missingNames.map((n: string) => `<li>${n}</li>`).join("")}</ul>
                <p>Une licence en cours de validité est <strong>indispensable</strong> pour participer. Pensez à les relancer avant la sortie.</p>
                <p>L'équipe Team Oxygen</p>
              `
            );
          } catch (emailError) {
            console.error(`Failed to send license alert to ${enc.email}:`, emailError);
          }
        }
      }

      // Mark reminder as sent
      await supabase
        .from("outings")
        .update({ reminder_sent: true })
        .eq("id", outing.id);
    }

    console.log(`Reminder process completed. Total notified: ${totalNotified}`);

    return new Response(
      JSON.stringify({ 
        success: true, 
        outingsProcessed: upcomingOutings?.length ?? 0,
        totalNotified 
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      }
    );
  } catch (error: any) {
    console.error("Error in send-reminders:", error);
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
