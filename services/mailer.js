/**
 * Email through Brevo's HTTPS API. Render's free plan blocks SMTP ports, so
 * an HTTP API is the option that works there. BREVO_BASE_URL exists for tests.
 */
function isEmailConfigured() {
  return Boolean(process.env.BREVO_API_KEY && process.env.EMAIL_FROM);
}

async function sendEmail({ to, name, subject, text }) {
  const base = process.env.BREVO_BASE_URL || 'https://api.brevo.com';
  const res = await fetch(`${base}/v3/smtp/email`, {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      sender: { email: process.env.EMAIL_FROM, name: process.env.EMAIL_FROM_NAME || 'MAC Multimedia Exams' },
      to: [{ email: to, name }],
      subject,
      textContent: text
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) {
    throw new Error(`Email provider returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

module.exports = { isEmailConfigured, sendEmail };
