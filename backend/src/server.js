require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { initSchema } = require("./config/db");
const authRoutes = require("./routes/auth");
const nseRoutes = require("./routes/nse");
const saasRoutes = require("./routes/saas");
const agentRoutes = require("./routes/agents");
const payoutRoutes = require("./routes/payouts");

if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is not set. Refusing to start.");
  process.exit(1);
}
if (process.env.JWT_SECRET.length < 32) {
  console.warn("JWT_SECRET is shorter than 32 characters. Use a long random value.");
}
if (!process.env.NSE_GATEWAY_SECRET) {
  console.warn("NSE_GATEWAY_SECRET is not set. Calls to the NSE gateway will be rejected.");
}

const app = express();
app.set("trust proxy", 1); // nginx is the only hop; makes req.ip the real client address
app.use(helmet());

// The portal and API share one origin behind nginx, so cross-origin access is off by
// default. List extra origins (for example a local dev server) in CORS_ORIGINS.
const allowedOrigins = (process.env.CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
app.use(cors({ origin: allowedOrigins.length ? allowedOrigins : false }));

app.use(express.json({ limit: "15mb" }));

app.get("/api/health", (req, res) => {
  res.json({ status: "online", service: "mf-app-commercial-backend", version: "1.3.0", environment: String(process.env.APP_ENV || "PROD").toUpperCase() });
});

app.use("/api/auth", authRoutes);
app.use("/api/nse", nseRoutes);
app.use("/api/saas", saasRoutes);
app.use("/api/agents", agentRoutes);
app.use("/api/payouts", payoutRoutes);

const PORT = process.env.PORT || 5000;

initSchema()
  .then(() => {
    app.listen(PORT, "127.0.0.1", () => {
      console.log("MF_APP Commercial Backend listening on port " + PORT);
    });
  })
  .catch((err) => {
    console.error("Failed to initialize PostgreSQL schema:", err);
    process.exit(1);
  });
