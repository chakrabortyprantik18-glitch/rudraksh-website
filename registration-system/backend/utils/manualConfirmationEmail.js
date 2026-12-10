
const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 465),
  secure: Number(process.env.SMTP_PORT || 465) === 465,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

async function sendManualConfirmationEmail({
  to,
  participantName,
  applicationNumber,
  category,
  performance,
  group,
  passDownloadUrl,
}) {
  if (!to || !passDownloadUrl) {
    throw new Error(
      "Recipient email and entry pass URL are required."
    );
  }

  const safeName = escapeHtml(participantName);
  const safeApplication = escapeHtml(applicationNumber);
  const safeCategory = escapeHtml(category);
  const safePerformance = escapeHtml(performance);
  const safeGroup = escapeHtml(group);

  return transporter.sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject: "Utsav 2026 - Manual Registration Confirmation",

    html: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#30251f;line-height:1.7">

        <h2 style="color:#7b1e2b">
          Rudraksh Utsav 2026
        </h2>

        <p>Dear ${safeName || "Participant"},</p>

        <p>
          Your registration has been manually confirmed
          by the event organizers.
        </p>

        <div style="background:#f7f1e9;padding:18px;border-radius:8px">

          <h3>Registration Details</h3>

          <p>
            <strong>Application:</strong>
            ${safeApplication}
          </p>

          <p>
            <strong>Category:</strong>
            ${safeCategory}
          </p>

          <p>
            <strong>Performance:</strong>
            ${safePerformance}
          </p>

          <p>
            <strong>Group:</strong>
            ${safeGroup}
          </p>

          <p>
            <strong>Confirmation type:</strong>
            Complimentary / Manual
          </p>

        </div>

        <p>
          Your entry pass is available below.
          Please keep it available for verification
          at the event venue.
        </p>

        <p style="text-align:center;margin:30px 0">
          <a
            href="${escapeHtml(passDownloadUrl)}"
            style="background:#7b1e2b;color:#fff;padding:13px 24px;text-decoration:none;border-radius:6px;font-weight:bold"
          >
            DOWNLOAD ENTRY PASS
          </a>
        </p>

        <p>
          <strong>Payment information:</strong>
          This is a manual/complimentary registration
          confirmation. It does not represent a
          verified Razorpay payment.
        </p>

        <p>
          Regards,<br/>
          Rudraksh Social & Cultural Organization
        </p>

      </div>
    `,
  });
}

function escapeHtml(value) {
  return String(value || "").replace(
    /[&<>"']/g,
    (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[character]
  );
}

module.exports = {
  sendManualConfirmationEmail,
};
