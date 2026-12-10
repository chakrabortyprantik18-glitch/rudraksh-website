
const express = require("express");
const { pool } = require("../db");
const { verifyAdmin } = require("../middleware/authMiddleware");

const {
  createManualPassToken,
  hashManualPassToken,
} = require("../utils/manualPassToken");

const {
  generateManualPassPdf,
} = require("../utils/manualPassGenerator");

const {
  sendManualConfirmationEmail,
} = require("../utils/manualConfirmationEmail");

const router = express.Router();

// =====================================================
// HELPERS
// =====================================================

function getApplicationData(application) {
  if (!application.application_data) {
    return {};
  }

  return typeof application.application_data === "string"
    ? JSON.parse(application.application_data)
    : application.application_data;
}

function getPublicApiUrl() {
  const url = process.env.PUBLIC_API_URL;

  if (!url) {
    throw new Error("PUBLIC_API_URL is not configured.");
  }

  return url.replace(/\/+$/, "");
}

async function findManualPass(applicationId, token) {
  const tokenHash = hashManualPassToken(token);

  if (!tokenHash) return null;

  const [rows] = await pool.execute(
    `SELECT
       mc.id,
       mc.application_id,
       mc.confirmation_type,
       mc.token_hash,
       mc.email_status,
       a.application_number,
       a.application_data
     FROM manual_confirmations mc
     INNER JOIN applications a
       ON a.id = mc.application_id
     WHERE mc.application_id = ?
       AND mc.token_hash = ?
     LIMIT 1`,
    [applicationId, tokenHash]
  );

  return rows[0] || null;
}

// =====================================================
// ADMIN: MANUALLY CONFIRM AND SEND ENTRY PASS
// =====================================================

router.post(
  "/:applicationId/confirm",
  verifyAdmin,
  async (req, res) => {
    const applicationId = Number(req.params.applicationId);

    if (
      !Number.isSafeInteger(applicationId) ||
      applicationId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid application ID.",
      });
    }

    try {
      // Validate configuration before creating a database record.
      const baseUrl = getPublicApiUrl();

      // Fetch application.
      const [applications] = await pool.execute(
        `SELECT
           id,
           application_number,
           applicant_email,
           application_data
         FROM applications
         WHERE id = ?
         LIMIT 1`,
        [applicationId]
      );

      if (!applications.length) {
        return res.status(404).json({
          success: false,
          message: "Application not found.",
        });
      }

      const application = applications[0];
      const data = getApplicationData(application);

      const participant = data?.participant || {};
      const performance = data?.performance || {};

      const recipient =
        participant.email || application.applicant_email;

      if (!recipient) {
        return res.status(400).json({
          success: false,
          message: "Participant email address is missing.",
        });
      }

      // Check for an existing manual confirmation.
      const [existing] = await pool.execute(
        `SELECT id, email_status
         FROM manual_confirmations
         WHERE application_id = ?
         LIMIT 1`,
        [applicationId]
      );

      if (
        existing.length &&
        existing[0].email_status === "sent"
      ) {
        return res.json({
          success: true,
          alreadyConfirmed: true,
          emailSent: true,
          message: "Manual confirmation has already been sent.",
        });
      }

      if (
        existing.length &&
        existing[0].email_status === "pending"
      ) {
        return res.status(409).json({
          success: false,
          message: "A manual confirmation is already being processed.",
        });
      }

      // Generate a separate manual-pass token.
      const { token, tokenHash } = createManualPassToken();

      // Create a new record or safely claim a failed record for retry.
      if (existing.length) {
        const [updateResult] = await pool.execute(
          `UPDATE manual_confirmations
           SET admin_id = ?,
               token_hash = ?,
               email_status = 'pending',
               email_sent_at = NULL
           WHERE id = ?
             AND email_status = 'failed'`,
          [req.admin.id, tokenHash, existing[0].id]
        );

        if (updateResult.affectedRows !== 1) {
          return res.status(409).json({
            success: false,
            message: "This confirmation is already being processed. Please refresh and try again.",
          });
        }
      } else {
        await pool.execute(
          `INSERT INTO manual_confirmations
             (
               application_id,
               admin_id,
               confirmation_type,
               token_hash,
               email_status
             )
           VALUES (?, ?, 'complimentary', ?, 'pending')`,
          [applicationId, req.admin.id, tokenHash]
        );
      }

      const verificationUrl =
        `${baseUrl}/api/manual-confirmations/verify/${token}`;

      const passDownloadUrl =
        `${baseUrl}/api/manual-confirmations/download/${applicationId}/${token}`;

      try {
        // Validate PDF generation before emailing the participant.
        // This uses the existing approved Utsav template.
        await generateManualPassPdf(
          application,
          verificationUrl
        );

        // Send the independent manual confirmation email.
        await sendManualConfirmationEmail({
          to: recipient,
          participantName: participant.fullName,
          applicationNumber: application.application_number,
          category: performance.category,
          performance: performance.option,
          group: performance.group,
          passDownloadUrl,
        });

        // Mark the manual confirmation as successfully sent.
        await pool.execute(
          `UPDATE manual_confirmations
           SET email_status = 'sent',
               email_sent_at = NOW()
           WHERE application_id = ?
             AND token_hash = ?`,
          [applicationId, tokenHash]
        );

        return res.json({
          success: true,
          emailSent: true,
          message: "Manual confirmation and complimentary entry pass email sent successfully.",
        });
      } catch (emailError) {
        console.error(
          "MANUAL CONFIRMATION PROCESSING ERROR:",
          emailError
        );

        await pool.execute(
          `UPDATE manual_confirmations
           SET email_status = 'failed'
           WHERE application_id = ?
             AND token_hash = ?`,
          [applicationId, tokenHash]
        );

        return res.status(502).json({
          success: false,
          emailSent: false,
          message: "Manual confirmation could not be completed. You can retry this operation.",
        });
      }
    } catch (error) {
      console.error(
        "MANUAL CONFIRMATION ERROR:",
        error
      );

      // Another admin may have created the record simultaneously.
      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
          success: false,
          message: "A manual confirmation already exists or is being processed. Please refresh the application.",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to process manual confirmation.",
      });
    }
  }
);

// =====================================================
// PUBLIC: VERIFY MANUAL ENTRY PASS QR CODE
// =====================================================

router.get("/verify/:token", async (req, res) => {
  try {
    const tokenHash = hashManualPassToken(req.params.token);

    if (!tokenHash) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: "Invalid entry-pass token.",
      });
    }

    const [rows] = await pool.execute(
      `SELECT
         mc.confirmation_type,
         mc.email_status,
         a.application_number,
         a.application_data
       FROM manual_confirmations mc
       INNER JOIN applications a
         ON a.id = mc.application_id
       WHERE mc.token_hash = ?
       LIMIT 1`,
      [tokenHash]
    );

    if (!rows.length || rows[0].email_status !== "sent") {
      return res.status(404).json({
        success: false,
        valid: false,
        message: "Manual entry pass not found or not issued.",
      });
    }

    const data = getApplicationData(rows[0]);

    return res.json({
      success: true,
      valid: true,
      confirmationType: rows[0].confirmation_type,
      applicationNumber: rows[0].application_number,
      participantName:
        data?.participant?.fullName || "Participant",
      message: "Valid complimentary/manual Utsav 2026 entry pass.",
    });
  } catch (error) {
    console.error(
      "MANUAL PASS VERIFICATION ERROR:",
      error
    );

    return res.status(500).json({
      success: false,
      valid: false,
      message: "Unable to verify manual entry pass.",
    });
  }
});

// =====================================================
// PUBLIC: DOWNLOAD MANUAL ENTRY PASS PDF
// =====================================================

router.get(
  "/download/:applicationId/:token",
  async (req, res) => {
    try {
      const applicationId = Number(req.params.applicationId);

      if (
        !Number.isSafeInteger(applicationId) ||
        applicationId <= 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid application ID.",
        });
      }

      const record = await findManualPass(
        applicationId,
        req.params.token
      );

      if (!record || record.email_status !== "sent") {
        return res.status(404).json({
          success: false,
          message: "Valid manual entry pass not found.",
        });
      }

      const verificationUrl =
        `${getPublicApiUrl()}/api/manual-confirmations/verify/${req.params.token}`;

      const pdfBuffer = await generateManualPassPdf(
        record,
        verificationUrl
      );

      res.setHeader(
        "Content-Type",
        "application/pdf"
      );

      res.setHeader(
        "Content-Disposition",
        `attachment; filename="Utsav-Manual-Pass-${record.application_number}.pdf"`
      );

      res.setHeader("Cache-Control", "no-store");

      return res.send(pdfBuffer);
    } catch (error) {
      console.error(
        "MANUAL PASS DOWNLOAD ERROR:",
        error
      );

      return res.status(500).json({
        success: false,
        message: "Unable to generate manual entry pass.",
      });
    }
  }
);

module.exports = router;
