require("dotenv").config();

const express = require("express");
const cors = require("cors");

const { testDatabaseConnection } = require("./db");

const authRoutes = require("./routes/authRoutes");
const formRoutes = require("./routes/formRoutes");
const applicationRoutes = require("./routes/applicationRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const adminApplicationRoutes = require("./routes/adminApplicationRoutes");
const adminPaymentRoutes = require("./routes/adminPaymentRoutes");
const manualConfirmationRoutes = require("./routes/manualConfirmationRoutes");

const app = express();

// ========================================
// CORS CONFIGURATION
// ========================================

const allowedOrigins = [
  "https://www.rudrakshsocialculturalorganization.online",
  "https://rudrakshsocialculturalorganization.online",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests without an Origin header,
      // such as server-to-server webhooks.
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(null, false);
    },

    methods: [
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ],

    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "Accept",
    ],

    optionsSuccessStatus: 204,
    maxAge: 600,
  })
);

// ========================================
// JSON MIDDLEWARE
// ========================================

app.use(
  express.json({
    verify: (req, res, buffer) => {
      if (
        req.originalUrl.split("?")[0] ===
        "/api/payments/webhook"
      ) {
        req.rawBody = Buffer.from(buffer);
      }
    },
  })
);

// ========================================
// API HOME
// ========================================

app.get("/", (req, res) => {
  return res.json({
    success: true,
    message: "Rudraksh Registration API is running",
  });
});

// ========================================
// DATABASE HEALTH CHECK
// ========================================

app.get("/api/health", async (req, res) => {
  try {
    const connected = await testDatabaseConnection();

    return res.status(connected ? 200 : 503).json({
      success: connected,
      database: connected
        ? "connected"
        : "disconnected",
    });
  } catch (error) {
    console.error(
      "Health check error:",
      error.message
    );

    return res.status(503).json({
      success: false,
      database: "disconnected",
    });
  }
});

// ========================================
// AUTHENTICATION ROUTES
// ========================================

app.use("/api/auth", authRoutes);

// ========================================
// REGISTRATION FORM ROUTES
// ========================================

app.use("/api/forms", formRoutes);

// ========================================
// PARTICIPANT APPLICATION ROUTES
// ========================================

app.use("/api/applications", applicationRoutes);

// ========================================
// RAZORPAY PAYMENT ROUTES
// ========================================

app.use("/api/payments", paymentRoutes);

// ========================================
// ADMIN APPLICATION ROUTES
// ========================================

app.use(
  "/api/admin/applications",
  adminApplicationRoutes
);

// ========================================
// ADMIN PAYMENT ROUTES
// ========================================

app.use(
  "/api/admin/payments",
  adminPaymentRoutes
);

// ========================================
// ADMIN MANUAL CONFIRMATION
// ========================================

app.use(
  "/api/admin/manual-confirmations",
  manualConfirmationRoutes
);

// ========================================
// PUBLIC ENTRY PASS ROUTES
// ========================================

app.use(
  "/api/manual-confirmations",
  manualConfirmationRoutes
);

// ========================================
// START SERVER
// ========================================

const PORT = process.env.PORT || 5001;

app.listen(PORT, () => {
  console.log(
    `Registration API running on port ${PORT}`
  );
});
