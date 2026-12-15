// Outbound email for Vendabago — today it carries the low-stock alerts;
// password resets and anything else later will ride the same transport.
//
// SMTP is configured entirely from the environment:
//   SMTP_HOST, SMTP_PORT (default 587; 465 means implicit TLS),
//   SMTP_USER, SMTP_PASS, MAIL_FROM (defaults to SMTP_USER),
//   ALERT_EMAIL_TO (where alerts go; defaults to the shop's own inbox,
//   Mgsoapco@gmail.com).
//
// If the SMTP variables are not set, sendMail is a silent no-op that
// returns false (one log line the first time it is asked), so a deploy
// is safe before the credentials exist — the app runs exactly as before,
// just without email.

const nodemailer = require('nodemailer');

let transporter = null;
let loggedUnconfigured = false;

function smtpConfig() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SMTP_PORT) || 587;
  return { host, port, secure: port === 465, auth: { user, pass } };
}

function mailFrom() {
  return process.env.MAIL_FROM || process.env.SMTP_USER || '';
}

function alertRecipient() {
  return process.env.ALERT_EMAIL_TO || 'Mgsoapco@gmail.com';
}

function getTransporter(config) {
  if (!transporter) transporter = nodemailer.createTransport(config);
  return transporter;
}

// Returns true only when a message was actually handed to the SMTP
// server. False means "not sent" — unconfigured, or the send failed
// (the failure is logged, never thrown into the caller's request).
async function sendMail({ to, subject, text }) {
  const config = smtpConfig();
  if (!config) {
    if (!loggedUnconfigured) {
      console.log('Mailer: SMTP_HOST/SMTP_USER/SMTP_PASS are not set — email is disabled, alerts will not be sent.');
      loggedUnconfigured = true;
    }
    return false;
  }
  try {
    await getTransporter(config).sendMail({ from: mailFrom(), to, subject, text });
    return true;
  } catch (err) {
    console.error('Mailer: send failed:', err && err.message ? err.message : err);
    return false;
  }
}

module.exports = { sendMail, smtpConfig, mailFrom, alertRecipient };
