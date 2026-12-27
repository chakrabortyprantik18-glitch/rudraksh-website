const express = require("express");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");

const { pool } = require("../db");
const {
  uploadParticipantPhoto,
} = require("../middleware/participantUpload");
const { hashPassToken } = require("../utils/passToken");

const FileType = require("file-type");

const router = express.Router();

// ========================================
// GENERATE APPLICATION NUMBER
// ========================================

function generateApplicationNumber() {
  return `RUD-${Date.now()}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;
}

// ========================================
// CLEAN TEXT
// ========================================

function clean(value, maxLength = 200) {
  return typeof value === "string"
    ? value.trim().slice(0, maxLength)
    : "";
}

// ========================================
// PARSE JSON
// ========================================

function parseJSON(value) {
  try {
    return typeof value === "string"
      ? JSON.parse(value)
      : value;
  } catch {
    return null;
  }
}

// ========================================
// PUBLIC: SUBMIT PARTICIPANT APPLICATION
// POST /api/applications
// ========================================

router.post(
  "/",

  // ========================================
  // PARTICIPANT PHOTO UPLOAD
  // ========================================

  (req, res, next) => {
    uploadParticipantPhoto(req, res, (error) => {
      if (error) {
        return res.status(400).json({
          success: false,
          message:
            error.message || "Photo upload failed.",
        });
      }

      next();
    });
  },

  async (req, res) => {
    let connection;
    let photoPath = null;
    let applicationSaved = false;

    try {
      // ========================================
      // VALIDATE FORM ID
      // ========================================

      const formId = Number(req.body.formId);

      if (
        !Number.isSafeInteger(formId) ||
        formId <= 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid registration form.",
        });
      }

      // ========================================
      // READ PARTICIPANT DETAILS
      // ========================================

      const participant = parseJSON(
        req.body.participant
      );

      const performance = parseJSON(
        req.body.performance
      );

      if (!participant || !performance) {
        return res.status(400).json({
          success: false,
          message:
            "Invalid participant or competition details.",
        });
      }

      const fullName = clean(
        participant.fullName
      );

      const schoolName = clean(
        participant.schoolName
      );

      const guardianName = clean(
        participant.guardianName
      );

      const phone = clean(
        participant.phone,
        30
      );

      const email = clean(
        participant.email,
        190
      );

      const dateOfBirth = clean(
        participant.dateOfBirth,
        20
      );

      const address = clean(
        participant.address,
        1000
      );

      // ========================================
      // VALIDATE PARTICIPANT DETAILS
      // ========================================

      if (
        !fullName ||
        !schoolName ||
        !guardianName ||
        !/^\d{10}$/.test(phone) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
          email
        )
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Please provide valid mandatory participant details.",
        });
      }

      // ========================================
      // VALIDATE COMPETITION DETAILS
      // ========================================

      if (
        typeof performance.category !== "string" ||
        typeof performance.option !== "string" ||
        !performance.category.trim() ||
        !performance.option.trim()
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Competition and performance type are required.",
        });
      }

      // ========================================
      // VALIDATE PHOTO
      // ========================================

      if (!req.file) {
        return res.status(400).json({
          success: false,
          message:
            "Participant photograph is required.",
        });
      }

      const detectedType = await FileType.fromFile(
        req.file.path
      );

      const allowedMimeTypes = [
        "image/jpeg",
        "image/png",
        "image/webp",
      ];

      if (
        !detectedType ||
        !allowedMimeTypes.includes(
          detectedType.mime
        )
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Uploaded file is not a valid JPG, PNG or WEBP image.",
        });
      }

      photoPath = req.file.filename;

      // ========================================
      // CONNECT TO DATABASE
      // ========================================

      connection = await pool.getConnection();

      await connection.beginTransaction();

      // ========================================
      // CHECK REGISTRATION STATUS
      //
      // Compare the deadline using MySQL NOW()
      // to match the dashboard and public API.
      // ========================================

      const [forms] = await connection.execute(
        `SELECT
           f.id,
           f.fee,
           f.is_active,
           e.status,
           CASE
             WHEN e.registration_end IS NOT NULL
               AND e.registration_end < NOW()
             THEN 1
             ELSE 0
           END AS deadline_expired
         FROM forms f
         INNER JOIN events e
           ON e.id = f.event_id
         WHERE f.id = ?
         LIMIT 1
         FOR UPDATE`,
        [formId]
      );

      // ========================================
      // BLOCK CLOSED REGISTRATIONS
      // ========================================

      if (
        !forms.length ||
        forms[0].status !== "published" ||
        Number(forms[0].is_active) !== 1 ||
        Number(forms[0].deadline_expired) === 1
      ) {
        await connection.rollback();

        return res.status(400).json({
          success: false,
          message:
            "Registration is currently closed.",
        });
      }

      // ========================================
      // LOAD FORM FIELDS
      // ========================================

      const [fields] = await connection.execute(
        `SELECT label, options
         FROM form_fields
         WHERE form_id = ?`,
        [formId]
      );

      // ========================================
      // FIND SELECTED CATEGORY
      // ========================================

      const categoryField = fields.find(
        (field) =>
          field.label === performance.category
      );

      const categories = parseJSON(
        categoryField?.options
      );

      const selectedOption = Array.isArray(
        categories
      )
        ? categories.find((item) => {
            if (typeof item === "string") {
              return item === performance.option;
            }

            return (
              item &&
              item.name === performance.option
            );
          })
        : null;

      if (!categoryField || !selectedOption) {
        await connection.rollback();

        return res.status(400).json({
          success: false,
          message:
            "Invalid competition selection.",
        });
      }

      // ========================================
      // VALIDATE PARTICIPANT GROUP
      // ========================================

      const groups = Array.isArray(
        selectedOption.groups
      )
        ? selectedOption.groups
        : [];

      if (groups.length > 0) {
        const validGroup = groups.some(
          (group) => {
            if (typeof group === "string") {
              return group === performance.group;
            }

            return (
              group &&
              (group.name || group.label) ===
                performance.group
            );
          }
        );

        if (!validGroup) {
          await connection.rollback();

          return res.status(400).json({
            success: false,
            message:
              "Invalid participant group.",
          });
        }
      }

      // ========================================
      // VALIDATE REGISTRATION FEE
      // ========================================

      const fee = Number(forms[0].fee);

      if (
        !Number.isFinite(fee) ||
        fee < 0
      ) {
        throw new Error(
          "Invalid registration fee configured."
        );
      }

      // ========================================
      // GENERATE APPLICATION NUMBER
      // ========================================

      const applicationNumber =
        generateApplicationNumber();

      // ========================================
      // PREPARE APPLICATION DATA
      // ========================================

      const applicationData = {
        participant: {
          fullName,
          schoolName,
          guardianName,
          phone,
          email,
          dateOfBirth,
          address,
          photo: photoPath,
        },

        performance: {
          category: performance.category.trim(),
          option: performance.option.trim(),
          group: clean(
            performance.group,
            100
          ),
        },
      };

      // ========================================
      // SAVE APPLICATION
      // ========================================

      const [applicationResult] =
        await connection.execute(
          `INSERT INTO applications
           (
             form_id,
             application_number,
             applicant_name,
             applicant_email,
             applicant_phone,
             application_data,
             status
           )
           VALUES (
             ?, ?, ?, ?, ?, ?,
             'pending_payment'
           )`,
          [
            formId,
            applicationNumber,
            fullName,
            email,
            phone,
            JSON.stringify(applicationData),
          ]
        );

      // ========================================
      // COMMIT TRANSACTION
      // ========================================

      await connection.commit();

      applicationSaved = true;

      // ========================================
      // SUCCESS RESPONSE
      // ========================================

      return res.status(201).json({
        success: true,

        message:
          "Application saved. Proceed to payment.",

        applicationId:
          applicationResult.insertId,

        applicationNumber,

        amount: fee,

        currency: "INR",
      });
    } catch (error) {
      // ========================================
      // ROLLBACK ON ERROR
      // ========================================

      if (connection) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          console.error(
            "Application rollback error:",
            rollbackError.message
          );
        }
      }

      console.error(
        "Application submission error:",
        error.message
      );

      return res.status(500).json({
        success: false,
        message:
          "Unable to submit application.",
      });
    } finally {
      // ========================================
      // RELEASE DATABASE CONNECTION
      // ========================================

      if (connection) {
        connection.release();
      }

      // ========================================
      // REMOVE UNUSED UPLOADED PHOTO
      // ========================================

      if (
        !applicationSaved &&
        req.file?.path
      ) {
        try {
          if (fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
          }
        } catch (cleanupError) {
          console.error(
            "Participant photo cleanup error:",
            cleanupError.message
          );
        }
      }
    }
  }
);

// ========================================
// PUBLIC: VERIFY ENTRY PASS USING QR TOKEN
// GET /api/applications/verify/:token
// ========================================

router.get(
  "/verify/:token",
  async (req, res) => {
    try {
      // ========================================
      // HASH VERIFICATION TOKEN
      // ========================================

      const tokenHash = hashPassToken(
        req.params.token
      );

      if (!tokenHash) {
        return res.status(400).json({
          success: false,
          valid: false,
          message:
            "Invalid verification code.",
        });
      }

      // ========================================
      // FIND APPLICATION
      // ========================================

      const [rows] = await pool.execute(
        `SELECT
           application_number,
           applicant_name,
           application_data,
           status
         FROM applications
         WHERE pass_token_hash = ?
         LIMIT 1`,
        [tokenHash]
      );

      // ========================================
      // CHECK PASS VALIDITY
      // ========================================

      if (
        !rows.length ||
        rows[0].status !== "confirmed"
      ) {
        return res.status(404).json({
          success: false,
          valid: false,

          message:
            "Entry pass not found or not valid.",
        });
      }

      // ========================================
      // READ APPLICATION DATA
      // ========================================

      const applicationData = parseJSON(
        rows[0].application_data
      );

      const performance =
        applicationData?.performance || {};

      // ========================================
      // VALID ENTRY PASS RESPONSE
      // ========================================

      return res.json({
        success: true,

        valid: true,

        message:
          "Valid Utsav 2026 entry pass.",

        participant:
          rows[0].applicant_name,

        applicationNumber:
          rows[0].application_number,

        category:
          performance.category || "N/A",

        competition:
          performance.option || "N/A",

        group:
          performance.group || "N/A",
      });
    } catch (error) {
      console.error(
        "Pass verification error:",
        error.message
      );

      return res.status(500).json({
        success: false,
        valid: false,

        message:
          "Unable to verify entry pass.",
      });
    }
  }
);

// ========================================
// EXPORT ROUTER
// ========================================

module.exports = router;
