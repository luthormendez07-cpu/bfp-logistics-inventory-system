/* Approves a person and emails them, or changes an account's email, for the Super admin.
   Also changes a person's own email, once they enter the code that was sent to the new address.
   This needs Supabase's secret key, which stays here on Supabase's server.
   The caller's own sign-in is sent to the database first, and the database
   decides if they may do it (approve_account, start_email_change, start_my_email and confirm_my_email).
   The code goes out through the station's Gmail, with the same secrets MAIL_USER and MAIL_PASSWORD
   as the requests function (see SETUP.md). */
import { createClient } from 'npm:@supabase/supabase-js@2.95.0';
import { corsHeaders } from 'npm:@supabase/supabase-js@2.95.0/cors';
import nodemailer from 'npm:nodemailer@11.4.1';

const url = Deno.env.get('SUPABASE_URL')!;
const key = (name: string, older: string) => JSON.parse(Deno.env.get(name) || '{}').default ?? Deno.env.get(older)!;
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), noSession);

const answer = (status: string, more = {}, code = 200) =>
  Response.json({ status, ...more }, { status: code, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } });
const text = (value: unknown, longest: number) => (typeof value === 'string' ? value.trim().slice(0, longest) : '');

function problem(error: { code?: string }) {
  if (error.code === 'email_exists' || error.code === 'user_already_exists') return answer('email_used');
  if (error.code === 'validation_failed' || error.code === 'email_address_invalid') return answer('email_bad');
  console.error(error);
  return answer('failed', {}, 500);
}

/* Tells a person that they are approved. Supabase sends it with the email account set
   up under SMTP Settings, using the "Magic link" template (email-approved.html).
   That template shows the approval only while the note below is on the account, so
   nobody else can make Supabase send it. Says if the email went out. */
async function tellApproved(id: string, person: { email: string; first_name: string; username: string }) {
  const note = (approved: unknown) => admin.auth.admin.updateUserById(id, { user_metadata: { approved } });
  try {
    const { error } = await note({ first_name: person.first_name, username: person.username });
    if (error) throw error;
    const { error: notSent } = await admin.auth.signInWithOtp({
      email: person.email,
      options: { shouldCreateUser: false }
    });
    if (notSent) throw notSent;
    return true;
  } catch (error) {
    console.error(error);
    return false;
  } finally {
    const { error } = await note(null);
    if (error) console.error(error);
  }
}

// What people typed goes into the email as text, never as HTML.
const safe = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/* Emails the code to the new address. Says if the email went out. */
async function sendCode({ code, email, first_name }: { code: string; email: string; first_name: string }) {
  const user = Deno.env.get('MAIL_USER')?.trim(),
    pass = Deno.env.get('MAIL_PASSWORD')?.replace(/\s/g, ''); // Google shows it with spaces.
  if (!user || !pass) {
    console.error('MAIL_USER and MAIL_PASSWORD are not set, so no email was sent.');
    return false;
  }
  try {
    const port = Number(Deno.env.get('MAIL_PORT') ?? 465);
    const hello = `Hello ${first_name},`,
      news = 'Enter this code in Settings, under Profile, to use this email address for your BFP Logistics account:';
    const last =
      'The code works for one hour. If this was not you, ignore this email and nothing changes. Never share this code.';
    await nodemailer
      .createTransport({
        host: Deno.env.get('MAIL_HOST') ?? 'smtp.gmail.com',
        port,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 20000
      })
      .sendMail({
        from: { name: 'BFP Logistics', address: user },
        to: { name: '', address: email },
        subject: 'Your code to change your BFP Logistics email',
        text: [hello, '', news, '', code, '', last].join('\n'),
        html: `<h2>Confirm your new email</h2><p>${safe(hello)}</p><p>${news}</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:4px">${code}</p><p>${last}</p>`
      });
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const authorization = req.headers.get('Authorization');
    if (req.method !== 'POST' || !authorization) return answer('not_allowed', {}, 401);
    const caller = createClient(url, key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), {
      ...noSession,
      global: { headers: { Authorization: authorization } }
    });
    const body = await req.json();
    const email = text(body.email, 190);

    if (body.action === 'approve') {
      const id = text(body.id, 36);
      const { data: person, error: refused } = await caller.rpc('approve_account', { p_id: id });
      if (refused) return answer('not_allowed', {}, 403);
      return answer('ok', { told: await tellApproved(id, person) });
    }

    if (body.action === 'email') {
      const id = text(body.id, 36);
      const { data: start, error: refused } = await caller.rpc('start_email_change', { p_id: id, p_email: email });
      if (refused) return answer('not_allowed', {}, 403);
      if (start !== 'ok') return answer(start);
      const { error } = await admin.auth.admin.updateUserById(id, { email, email_confirm: true });
      return error ? problem(error) : answer('ok');
    }

    // A person's own email. The old one stays until the code from the new address is entered.
    if (body.action === 'my_email') {
      const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
      const { data: start, error: refused } = await caller.rpc('start_my_email', {
        p_email: email,
        p_password: password
      });
      if (refused) return answer('not_allowed', {}, 403);
      if (start.status !== 'ok') return answer(start.status);
      const { data: made, error } = await admin.rpc('make_email_code', { p_change: start.change });
      if (error) throw error;
      return answer((await sendCode(made)) ? 'ok' : 'not_sent');
    }
    if (body.action === 'my_email_code') {
      const { data: confirmed, error: refused } = await caller.rpc('confirm_my_email', { p_code: text(body.code, 6) });
      if (refused) return answer('not_allowed', {}, 403);
      if (confirmed.status !== 'ok') return answer(confirmed.status);
      const { error } = await admin.auth.admin.updateUserById(confirmed.id, {
        email: confirmed.email,
        email_confirm: true
      });
      return error ? problem(error) : answer('ok', { email: confirmed.email });
    }
    return answer('failed', {}, 400);
  } catch (error) {
    console.error(error);
    return answer('failed', {}, 500);
  }
});
