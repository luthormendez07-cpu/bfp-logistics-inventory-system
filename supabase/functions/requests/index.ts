/* Emails about requests: a copy when one was just stored, and the news when it is approved.
   The caller's own sign-in is sent to the database, and the database decides if they may do it
   (claim_copy and approve_request) and gives what goes in the email. So this can only email the
   address in a request, once for each of the two.
   The database itself also calls this, each morning at 8:00 and when everything is returned, with a key
   that works for 10 minutes (supabase/reminders.sql and issue-for-requests.sql). Then it sends the reminders and thank-you emails that are due.
   People without an account can also call this, from request.html. They get a code by email first,
   and only that code stores their request (supabase/no-account-requests.sql). The database makes and
   checks the code and has the limits. That part needs Supabase's secret key, which stays here.
   Requestors may have no account, so Supabase's own emails can't reach them. This sends through the
   station's Gmail instead, with the secrets MAIL_USER and MAIL_PASSWORD (see SETUP.md). */
import { createClient } from 'npm:@supabase/supabase-js@2.95.0';
import { corsHeaders } from 'npm:@supabase/supabase-js@2.95.0/cors';
import nodemailer from 'npm:nodemailer@11.4.1';

const url = Deno.env.get('SUPABASE_URL')!;
const publicKey =
  JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}').default ?? Deno.env.get('SUPABASE_ANON_KEY')!;
// Only for people without an account. Everyone else is checked with their own sign-in.
const secretKey = () =>
  JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const answer = (status: string, more = {}, code = 200) =>
  Response.json({ status, ...more }, { status: code, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } });

type Request = {
  code: string;
  first_name: string;
  requestor: string;
  email: string;
  contact_number: string;
  item_name: string;
  quantity: number;
  unit: string;
  purpose: string;
  return_date: string;
};
type Person = { first_name: string; requestor: string; email: string };
type Due = Person & {
  status: string;
  id: number;
  kind: 'reminder' | 'thanks';
  code: string;
  return_date: string;
  days_late: number;
  items: { item_name: string; serial_number: string; quantity: number; unit: string }[];
};
type Email = { subject: string; title: string; news: string; big?: string; lines: string[][]; last: string };

// What people typed goes into the email as text, never as HTML.
const safe = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const day = (date: string) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
const item = (request: Request) => [
  ['Request', request.code],
  ['Item', request.item_name],
  ['Quantity', `${request.quantity} ${request.unit}`]
];

const copyOf = (request: Request): Email => ({
  subject: `Your copy of request ${request.code}`,
  title: 'We received your request',
  news: 'This is your copy. Your request is waiting for approval.',
  lines: [
    ...item(request),
    ['Purpose', request.purpose],
    ['Return date', day(request.return_date)],
    ['Requestor', request.requestor],
    ['Contact number', request.contact_number],
    ['Email address', request.email]
  ],
  last: 'Please wait for another email that says it is ready for pickup.'
});
const approvalOf = (request: Request): Email => ({
  subject: `Your request ${request.code} is ready for pickup`,
  title: 'Your request is approved',
  news: 'Your request is approved, and the item is ready for pickup at the Tanay Fire Station.',
  lines: [...item(request), ['Return date', day(request.return_date)]],
  last: 'Please bring it back on or before the return date.'
});
// Nothing the person typed is in this one, so nobody can use it to send their own words to a stranger.
const codeFor = (code: string): Email => ({
  subject: `${code} is your BFP Logistics code`,
  title: 'Confirm your email address',
  news: 'Enter this code on the page where you are requesting an item:',
  big: code,
  lines: [],
  last: 'The code works for one hour. If you did not request an item, ignore this email and nothing happens. Never share this code.'
});
const itemsOf = ({ code, items }: Due, label: string) => [
  ['Request', code],
  ...items.flatMap(one => [
    ['Item', `${one.item_name} (${one.serial_number})`],
    [label, `${one.quantity} ${one.unit}`]
  ])
];
const reminderOf = (due: Due): Email => ({
  subject: due.days_late
    ? `Reminder: ${due.code} was due back on ${day(due.return_date)}`
    : `Reminder: ${due.code} is due back today`,
  title: due.days_late ? 'Please return what you borrowed' : 'Your return date is today',
  news: due.days_late
    ? `The return date was ${day(due.return_date)}, ${due.days_late === 1 ? 'yesterday' : `${due.days_late} days ago`}, and this is not returned yet.`
    : `Today, ${day(due.return_date)}, is the return date of what you borrowed.`,
  lines: itemsOf(due, 'Still to return'),
  last: 'Please bring it back to the Tanay Fire Station. You will get this reminder every day until everything is returned.'
});
const thanksOf = (due: Due): Email => ({
  subject: `Thank you for returning ${due.code}`,
  title: 'Thank you',
  news: 'We received everything you borrowed. Thank you for returning it and for taking care of it.',
  lines: itemsOf(due, 'Returned'),
  last: 'You do not need to do anything else.'
});

/* sent, failed when it surely did not go out, or unsure when the connection broke along the way. */
async function send(request: Person, { subject, title, news, big, lines, last }: Email) {
  const user = Deno.env.get('MAIL_USER')?.trim(),
    pass = Deno.env.get('MAIL_PASSWORD')?.replace(/\s/g, ''); // Google shows it with spaces.
  if (!user || !pass) {
    console.error('MAIL_USER and MAIL_PASSWORD are not set, so no email was sent.');
    return 'failed';
  }
  try {
    const hello = request.first_name ? `Hello ${request.first_name},` : 'Hello,',
      port = Number(Deno.env.get('MAIL_PORT') ?? 465);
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
        to: { name: request.requestor, address: request.email },
        subject,
        text: [
          hello,
          '',
          news,
          '',
          ...(big ? [big, ''] : []),
          ...lines.map(line => line.join(': ')),
          ...(lines.length ? [''] : []),
          last,
          '',
          'BFP Logistics, Tanay Fire Station'
        ].join('\n'),
        html: `<h2>${title}</h2><p>${safe(hello)}</p><p>${news}</p>
${big ? `<p style="font-size:28px;font-weight:bold;letter-spacing:4px">${big}</p>` : ''}
${lines.length ? `<table cellpadding="4">${lines.map(([name, value]) => `<tr><td>${name}</td><td><b>${safe(value)}</b></td></tr>`).join('')}</table>` : ''}
<p>${last}</p><p>BFP Logistics, Tanay Fire Station</p>`
      });
    return 'sent';
  } catch (error) {
    console.error(error);
    const { responseCode, code, originalCode } = error as {
      responseCode?: number;
      code?: string;
      originalCode?: string;
    };
    return responseCode || ['EAUTH', 'EDNS', 'EENVELOPE'].includes(code ?? '') || originalCode === 'ECONNREFUSED'
      ? 'failed'
      : 'unsure';
  }
}

/* Sends everything that is due, one by one. Supabase stops a function after 150 seconds, so it stops
   by itself before that, and the next run goes on. */
async function sendDue(key: string) {
  const station = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const next = async () => {
    const { data, error } = await station.rpc('claim_email', { p_key: key });
    if (error) throw error;
    return data as Due;
  };
  const start = Date.now();
  let due = await next(); // A wrong key stops here.
  const work = (async () => {
    while (due.status === 'ok') {
      const state = await send(due, due.kind === 'thanks' ? thanksOf(due) : reminderOf(due));
      const { error } = await station.rpc('finish_email', { p_key: key, p_id: due.id, p_state: state });
      if (error) throw error;
      if (Date.now() - start > 90000) return;
      due = await next();
    }
  })().catch(error => console.error(error));
  // The answer does not wait for the emails.
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil(work: Promise<unknown>): void } }).EdgeRuntime;
  if (runtime) runtime.waitUntil(work);
  else await work;
}

/* Someone without an account: first their email address, then the code from it with the request. */
async function visitor(body: Record<string, unknown>, network: string | null) {
  const station = createClient(url, secretKey(), { auth: { persistSession: false, autoRefreshToken: false } });
  const text = (name: string) => (typeof body[name] === 'string' ? (body[name] as string) : null);

  if (body.visitor === 'code') {
    const { data, error } = await station.rpc('start_visitor_request', { p_email: text('email'), p_network: network });
    if (error) throw error;
    if (data.status !== 'ok') return answer(data.status);
    const state = await send({ first_name: '', requestor: '', email: data.email }, codeFor(data.code));
    return state === 'failed' ? answer('not_sent') : answer('ok', { ticket: data.ticket });
  }

  const ticket = text('ticket') ?? '';
  if (body.visitor !== 'request' || !/^[0-9a-f-]{36}$/i.test(ticket) || !Number.isSafeInteger(body.quantity))
    return answer('failed', {}, 400);
  const { data, error } = await station.rpc('confirm_visitor_request', {
    p_ticket: ticket,
    p_code: text('code'),
    p_first: text('first'),
    p_middle: text('middle'),
    p_surname: text('surname'),
    p_contact: text('contact'),
    p_item: text('item'),
    p_quantity: body.quantity,
    p_unit: text('unit'),
    p_purpose: text('purpose'),
    p_return_date: text('return_date')
  });
  if (error) {
    // 22 and 23: what was typed does not fit the database's rules. The page checks the same ones first.
    if (/^2[23]/.test(error.code ?? '')) return answer('bad_details', {}, 400);
    throw error;
  }
  if (data.status !== 'ok') return answer(data.status);
  const { status: _status, first_time, first_name: _name, ...request } = data;
  // The same form sent twice gets one copy.
  return answer('ok', { request, told: first_time ? (await send(data, copyOf(data))) === 'sent' : null });
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const authorization = req.headers.get('Authorization');
    if (req.method !== 'POST') return answer('not_allowed', {}, 401);
    const body = (await req.json().catch(() => null)) ?? {};
    // Cloudflare writes the caller's internet address here. x-forwarded-for can be made up by the caller.
    if (typeof body.visitor === 'string') return await visitor(body, req.headers.get('cf-connecting-ip'));
    const { id, copy = false, key } = body;
    if (typeof key === 'string') {
      try {
        await sendDue(key);
      } catch (error) {
        if ((error as { code?: string }).code === '42501') return answer('not_allowed', {}, 403);
        throw error;
      }
      return answer('ok');
    }
    if (!authorization) return answer('not_allowed', {}, 401);
    if (!Number.isSafeInteger(id) || typeof copy !== 'boolean') return answer('failed', {}, 400);
    const caller = createClient(url, publicKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } }
    });
    const { data, error } = await caller.rpc(copy ? 'claim_copy' : 'approve_request', { p_id: id });
    if (error) {
      if (error.code === '42501') return answer('not_allowed', {}, 403);
      if (error.message === 'not_found') return answer('not_found');
      console.error(error);
      return answer('failed', {}, 500);
    }
    if (data.status !== 'ok') return answer(data.status, { decision: data.decision });
    return answer('ok', { told: (await send(data, copy ? copyOf(data) : approvalOf(data))) === 'sent' });
  } catch (error) {
    console.error(error);
    return answer('failed', {}, 500);
  }
});
