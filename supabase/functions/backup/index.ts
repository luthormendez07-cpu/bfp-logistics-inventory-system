/* The automatic backup. Every night the database calls this with a key that works once, within
   10 minutes (supabase/backups.sql). It takes a copy of the data and emails it from the station's
   Gmail to that same Gmail, so there is no address here that anyone could change.
   Nobody else can start it, and it never answers with data. Two files are attached: an Excel file to
   read, and a .sql file to put everything back (supabase/restore.sql).
   It uses the same secrets as the requests function, MAIL_USER and MAIL_PASSWORD (see SETUP.md).
   excel.js is js/excel.js with one line at the end. */
import { Buffer } from 'node:buffer';
import { createClient } from 'npm:@supabase/supabase-js@2.95.0';
import nodemailer from 'npm:nodemailer@11.4.1';
import { excelFile } from './excel.js';

const secretKey =
  JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const station = createClient(Deno.env.get('SUPABASE_URL')!, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const answer = (status: string, code: number) =>
  Response.json({ status }, { status: code, headers: { 'Cache-Control': 'no-store' } });

/* The file for the SQL Editor. The data is one quoted text, so nothing people typed can run in it. */
const restoreFile = (copy: string, day: string) => `-- BFP Logistics backup of ${day}.
-- Only for a new, empty Supabase project. First set it up with SETUP.md and run supabase/restore.sql.
-- Then paste all of this in the SQL Editor and press Run.
set standard_conforming_strings = on;
select private.restore_backup('${copy.replaceAll("'", "''")}'::jsonb);
`;

type Backup = { day: string; sheets: string; copy: string };

async function send({ day, sheets, copy }: Backup) {
  const user = Deno.env.get('MAIL_USER')?.trim(),
    pass = Deno.env.get('MAIL_PASSWORD')?.replace(/\s/g, ''); // Google shows it with spaces.
  if (!user || !pass) throw new Error('MAIL_USER and MAIL_PASSWORD are not set, so no backup was sent.');
  const date = new Date(day + 'T00:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
  const excel = new Uint8Array(await excelFile(JSON.parse(sheets)).arrayBuffer());
  const port = Number(Deno.env.get('MAIL_PORT') ?? 465);
  const text = [
    `This is the automatic backup of BFP Logistics, ${date}.`,
    'The Excel file is for reading. The .sql file is for putting everything back if the database is ever lost. Keep both.',
    'They have names, contact numbers and email addresses, so do not forward this email. Passwords are not in them.'
  ];
  await nodemailer
    .createTransport({
      host: Deno.env.get('MAIL_HOST') ?? 'smtp.gmail.com',
      port,
      secure: port === 465,
      auth: { user, pass },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 60000
    })
    .sendMail({
      from: { name: 'BFP Logistics', address: user },
      to: user,
      subject: `BFP Logistics backup, ${date}`,
      text: text.join('\n\n'),
      html: `<h2>Backup of ${date}</h2>${text.map(line => `<p>${line}</p>`).join('')}`,
      attachments: [
        {
          filename: `BFP Logistics backup ${day}.xlsx`,
          content: Buffer.from(excel),
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        },
        {
          filename: `BFP Logistics restore ${day}.sql`,
          content: Buffer.from(restoreFile(copy, day)),
          contentType: 'application/octet-stream'
        }
      ]
    });
}

Deno.serve(async req => {
  try {
    const body = req.method === 'POST' ? await req.json().catch(() => null) : null;
    const key = body?.key;
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return answer('not_allowed', 401);
    const { data, error } = await station.rpc('claim_backup', { p_key: key });
    if (error?.code === '42501') return answer('not_allowed', 403);
    if (error) throw error;
    const work = send(data as Backup)
      .then(
        () => true,
        problem => {
          console.error(problem);
          return false;
        }
      )
      .then(async sent => {
        const { error } = await station.rpc('finish_backup', { p_key: key, p_sent: sent });
        if (error) console.error(error);
      });
    // The database does not wait for the email.
    const runtime = (globalThis as { EdgeRuntime?: { waitUntil(work: Promise<unknown>): void } }).EdgeRuntime;
    if (runtime) runtime.waitUntil(work);
    else await work;
    return answer('ok', 200);
  } catch (error) {
    console.error(error);
    return answer('failed', 500);
  }
});
