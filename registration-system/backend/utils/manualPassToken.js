
const crypto = require("crypto");

function createManualPassToken() {
  const token = crypto.randomBytes(32).toString("hex");

  const tokenHash = crypto
    .createHash("sha256")
    .update(token)
    .digest("hex");

  return { token, tokenHash };
}

function hashManualPassToken(token) {
  if (
    typeof token !== "string" ||
    !/^[a-f0-9]{64}$/i.test(token)
  ) {
    return null;
  }

  return crypto
    .createHash("sha256")
    .update(token)
    .digest("hex");
}

module.exports = {
  createManualPassToken,
  hashManualPassToken,
};
