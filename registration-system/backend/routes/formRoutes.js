// ========================================
// ADMIN: CHANGE REGISTRATION STATUS
// ========================================

router.patch("/:id/status", verifyAdmin, async (req, res) => {
  const formId = Number(req.params.id);
  const { status, registrationEnd } = req.body || {};

  if (!Number.isSafeInteger(formId) || formId <= 0) {
    return res.status(400).json({
      success: false,
      message: "Invalid form ID.",
    });
  }

  if (!["draft", "published", "closed"].includes(status)) {
    return res.status(400).json({
      success: false,
      message: "Status must be draft, published or closed.",
    });
  }

  // Validate the new closing date in IST.
  if (registrationEnd !== undefined) {
    const match =
      typeof registrationEnd === "string" &&
      /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(
        registrationEnd
      );

    const date =
      match && new Date(registrationEnd.replace(" ", "T") + "Z");

    if (
      status !== "published" ||
      !match ||
      Number(match[1]) < 1000 ||
      !date ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 19).replace("T", " ") !== registrationEnd
    ) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid closing date and time.",
      });
    }
  }

  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [forms] = await connection.execute(
      `SELECT
        f.id,
        f.event_id,
        CASE
          WHEN e.registration_end IS NOT NULL
            AND e.registration_end < NOW()
          THEN 1
          ELSE 0
        END AS deadline_expired
      FROM forms f
      INNER JOIN events e ON e.id = f.event_id
      WHERE f.id = ?
      LIMIT 1
      FOR UPDATE`,
      [formId]
    );

    if (!forms.length) {
      await connection.rollback();

      return res.status(404).json({
        success: false,
        message: "Registration form not found.",
      });
    }

    const eventId = forms[0].event_id;

    // ========================================
    // PUBLISH OR REOPEN REGISTRATION
    // ========================================

    if (status === "published") {
      if (registrationEnd !== undefined) {
        const [check] = await connection.execute(
          `SELECT TIMESTAMPADD(
            MINUTE, -330, CAST(? AS DATETIME)
          ) > UTC_TIMESTAMP() AS is_future`,
          [registrationEnd]
        );

        if (Number(check[0].is_future) !== 1) {
          await connection.rollback();

          return res.status(400).json({
            success: false,
            message: "The new closing time must be in the future.",
          });
        }

        // Convert IST to the database session's time zone.
        await connection.execute(
          `UPDATE events
           SET registration_end = TIMESTAMPADD(
             MINUTE,
             TIMESTAMPDIFF(MINUTE, UTC_TIMESTAMP(), NOW()) - 330,
             CAST(? AS DATETIME)
           )
           WHERE id = ?`,
          [registrationEnd, eventId]
        );
      } else if (Number(forms[0].deadline_expired) === 1) {
        await connection.rollback();

        return res.status(400).json({
          success: false,
          message:
            "The closing date has passed. Reopen registration with a new deadline.",
        });
      }
    }

    // ========================================
    // MOVE TO DRAFT
    // ========================================

    if (status === "draft") {
      await connection.execute(
        `UPDATE forms
         SET is_active = 0
         WHERE id = ?`,
        [formId]
      );

      await connection.execute(
        `UPDATE events
         SET status = 'draft'
         WHERE id = ?`,
        [eventId]
      );
    }

    // ========================================
    // ACTIVATE REGISTRATION
    // ========================================

    else if (status === "published") {
      await connection.execute(
        `UPDATE events
         SET status = 'published'
         WHERE id = ?`,
        [eventId]
      );

      await connection.execute(
        `UPDATE forms
         SET is_active = 1
         WHERE id = ?`,
        [formId]
      );
    }

    // ========================================
    // CLOSE REGISTRATION
    // ========================================

    else {
      await connection.execute(
        `UPDATE events
         SET status = 'published'
         WHERE id = ?`,
        [eventId]
      );

      await connection.execute(
        `UPDATE forms
         SET is_active = 0
         WHERE id = ?`,
        [formId]
      );
    }

    await connection.commit();

    return res.json({
      success: true,
      message:
        status === "published"
          ? "Registration published successfully."
          : status === "closed"
          ? "Registration closed successfully."
          : "Registration saved as draft.",
      formId,
      status,
      ...(registrationEnd ? { registrationEnd } : {}),
    });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error(
      "Update registration status error:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message: "Unable to update registration status.",
    });
  } finally {
    if (connection) {
      connection.release();
    }
  }
});

module.exports = router;
