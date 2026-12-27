import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  getRegistrationForms,
  updateRegistrationStatus,
} from "../api/forms";

function Dashboard() {
  const navigate = useNavigate();

  const [forms, setForms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatingId, setUpdatingId] = useState(null);

  useEffect(() => {
    loadForms();
  }, []);

  // ========================================
  // LOAD REGISTRATION FORMS
  // ========================================

  async function loadForms() {
    try {
      setLoading(true);
      setError("");

      const response = await getRegistrationForms();

      setForms(response.forms || []);

      return true;
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.message ||
          "Unable to load registration forms."
      );

      return false;
    } finally {
      setLoading(false);
    }
  }

  // ========================================
  // GET CURRENT REGISTRATION STATUS
  // ========================================

  function getStatus(form) {
    if (form.registration_status) {
      return form.registration_status.toUpperCase();
    }

    if (form.event_status === "cancelled") {
      return "CANCELLED";
    }

    if (form.event_status === "completed") {
      return "COMPLETED";
    }

    if (form.event_status === "draft") {
      return "DRAFT";
    }

    if (
      form.event_status === "published" &&
      Number(form.is_active) === 1
    ) {
      return "PUBLISHED";
    }

    if (form.event_status === "published") {
      return "CLOSED";
    }

    return "DRAFT";
  }

  // ========================================
  // SUGGEST DATE TWO DAYS FROM TODAY (IST)
  // ========================================

  function getSuggestedClosingDate() {
    const indiaOffset = 330 * 60 * 1000;
    const twoDays = 2 * 24 * 60 * 60 * 1000;

    return new Date(
      Date.now() + indiaOffset + twoDays
    )
      .toISOString()
      .slice(0, 10);
  }

  // ========================================
  // REOPEN REGISTRATION WITH NEW DEADLINE
  // ========================================

  async function reopenRegistration(form) {
    const suggestedDate = getSuggestedClosingDate();

    const input = window.prompt(
      "Enter the new registration closing date (YYYY-MM-DD).\n\n" +
        "Registration will close at 11:59:59 PM IST on this date.",
      suggestedDate
    );

    if (input === null) {
      return;
    }

    const date = input.trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError("Enter a valid date in YYYY-MM-DD format.");
      return;
    }

    const parsedDate = new Date(`${date}T00:00:00Z`);

    if (
      !Number.isFinite(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date
    ) {
      setError("The selected date is invalid.");
      return;
    }

    const registrationEnd = `${date} 23:59:59`;

    await changeStatus(
      form,
      "published",
      registrationEnd
    );
  }

  // ========================================
  // CHANGE REGISTRATION STATUS
  // ========================================

  async function changeStatus(
    form,
    status,
    registrationEnd
  ) {
    const actions = {
      published: registrationEnd
        ? "reopen registration for"
        : "publish",
      closed: "close registration for",
      draft: "move back to draft",
    };

    const action = actions[status];

    let confirmationMessage =
      `Are you sure you want to ${action} "${form.title}"?`;

    if (registrationEnd) {
      confirmationMessage +=
        `\n\nNew closing time: ${registrationEnd} IST`;
    }

    const confirmed = window.confirm(
      confirmationMessage
    );

    if (!confirmed) {
      return;
    }

    try {
      setUpdatingId(form.id);
      setError("");

      await updateRegistrationStatus(
        form.id,
        status,
        registrationEnd
      );

      const refreshed = await loadForms();

      if (!refreshed) {
        return;
      }

      let successMessage = "";

      if (registrationEnd) {
        successMessage =
          "Registration reopened successfully!\n\n" +
          `Closing time: ${registrationEnd} IST`;
      } else if (status === "published") {
        successMessage =
          "Registration published successfully!";
      } else if (status === "closed") {
        successMessage =
          "Registration closed successfully!";
      } else if (status === "draft") {
        successMessage =
          "Form moved back to draft.";
      }

      window.alert(successMessage);
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.message ||
          "Unable to update registration status."
      );
    } finally {
      setUpdatingId(null);
    }
  }

  // ========================================
  // DASHBOARD UI
  // ========================================

  return (
    <main className="school-dashboard">
      <header className="school-dashboard-header">
        <h1>🌸 RUDRAKSH ADMIN 🌸</h1>

        <p>
          Welcome to the Registration Management System!
        </p>
      </header>

      {/* ADMIN OPTIONS */}

      <section className="dashboard-actions">
        <h2>MY OPTIONS ⭐</h2>

        <button
          className="dashboard-action create-form-button"
          onClick={() => navigate("/admin/forms/new")}
        >
          ➕ CREATE NEW REGISTRATION FORM
        </button>

        <button
          className="dashboard-action applications-button"
          onClick={() => navigate("/admin/applications")}
        >
          📋 VIEW APPLICATIONS
        </button>

        <button
          className="dashboard-action payments-button"
          onClick={() => navigate("/admin/payments")}
        >
          💰 VIEW PAYMENTS
        </button>

        <button
          className="dashboard-action attendance-button"
          onClick={() => navigate("/admin/attendance")}
        >
          ✅ MANAGE ATTENDANCE
        </button>
      </section>

      {/* REGISTRATION FORM MANAGEMENT */}

      <section className="dashboard-actions">
        <h2>MANAGE REGISTRATION FORMS 📝</h2>

        <button
          className="dashboard-action create-form-button"
          onClick={loadForms}
          disabled={loading || updatingId !== null}
        >
          🔄 REFRESH FORMS
        </button>

        {error && (
          <p className="dashboard-error" role="alert">
            {error}
          </p>
        )}

        {loading ? (
          <p>Loading saved forms...</p>
        ) : forms.length === 0 ? (
          <p>No registration forms found.</p>
        ) : (
          forms.map((form) => {
            const status = getStatus(form);
            const updating = updatingId === form.id;
            const buttonsDisabled = updatingId !== null;

            return (
              <article
                key={form.id}
                className="dashboard-form-item"
              >
                <h3>{form.title}</h3>

                <p>
                  Event: {form.event_title || "Utsav"}
                </p>

                <p>Fee: ₹{form.fee}</p>

                <p>
                  Status: <strong>{status}</strong>
                </p>

                <p>Form ID: {form.id}</p>

                {/* FORM ACTION BUTTONS */}

                <div className="dashboard-form-buttons">
                  {/* PUBLISH DRAFT */}

                  {status === "DRAFT" && (
                    <button
                      className="dashboard-action publish-form-button"
                      disabled={buttonsDisabled}
                      onClick={() =>
                        changeStatus(form, "published")
                      }
                    >
                      {updating
                        ? "PLEASE WAIT..."
                        : "🟢 PUBLISH"}
                    </button>
                  )}

                  {/* CLOSE REGISTRATION */}

                  {status === "PUBLISHED" && (
                    <button
                      className="dashboard-action close-form-button"
                      disabled={buttonsDisabled}
                      onClick={() =>
                        changeStatus(form, "closed")
                      }
                    >
                      {updating
                        ? "PLEASE WAIT..."
                        : "🔴 CLOSE REGISTRATION"}
                    </button>
                  )}

                  {/* REOPEN WITH NEW CLOSING DATE */}

                  {status === "CLOSED" && (
                    <button
                      className="dashboard-action publish-form-button"
                      disabled={buttonsDisabled}
                      onClick={() =>
                        reopenRegistration(form)
                      }
                    >
                      {updating
                        ? "PLEASE WAIT..."
                        : "🟢 REOPEN REGISTRATION"}
                    </button>
                  )}

                  {/* MOVE TO DRAFT */}

                  {status !== "DRAFT" &&
                    status !== "CANCELLED" &&
                    status !== "COMPLETED" && (
                      <button
                        className="dashboard-action draft-form-button"
                        disabled={buttonsDisabled}
                        onClick={() =>
                          changeStatus(form, "draft")
                        }
                      >
                        ↩ MOVE TO DRAFT
                      </button>
                    )}
                </div>
              </article>
            );
          })
        )}
      </section>
    </main>
  );
}

export default Dashboard;
