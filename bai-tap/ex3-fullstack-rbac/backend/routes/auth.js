const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { authenticate } = require("../middleware/auth");
const {
  fail,
  detail,
  notAllowedFields,
  isPlainObject,
  validateUserFields,
  validatePassword,
  normalizePhone,
  userView,
} = require("../utils/http");

const router = express.Router();
const ACCESS_TTL = Number(process.env.ACCESS_TOKEN_TTL || 3600);

// ---- Mở rộng: giới hạn số lần đăng nhập sai (429) ----
// Lưu trong bộ nhớ: email -> { count, first }. Đủ cho 1 tiến trình; nhiều instance thì cần Redis.
const MAX_FAILED = 5;
const WINDOW_MS = 15 * 60 * 1000;
const failedLogins = new Map();

function loginBlockedFor(key) {
  const entry = failedLogins.get(key);
  if (!entry) return 0;
  const elapsed = Date.now() - entry.first;
  if (elapsed > WINDOW_MS) {
    failedLogins.delete(key);
    return 0;
  }
  return entry.count >= MAX_FAILED ? Math.ceil((WINDOW_MS - elapsed) / 1000) : 0;
}

function recordFailedLogin(key) {
  const entry = failedLogins.get(key);
  if (!entry || Date.now() - entry.first > WINDOW_MS) failedLogins.set(key, { count: 1, first: Date.now() });
  else entry.count += 1;
}

// A1. POST /auth/tokens – Đăng nhập
router.post("/auth/tokens", async (req, res) => {
  const body = isPlainObject(req.body) ? req.body : {};
  const { grantType, email, password } = body;
  const details = [];
  if (grantType !== "password") details.push(detail("grantType", "UNSUPPORTED", "grantType phải là 'password'."));
  if (!email || typeof email !== "string") details.push(detail("email", "REQUIRED", "Thiếu email."));
  if (!password || typeof password !== "string") details.push(detail("password", "REQUIRED", "Thiếu mật khẩu."));
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  const key = email.trim().toLowerCase();
  const retryAfter = loginBlockedFor(key);
  if (retryAfter) {
    res.set("Retry-After", String(retryAfter));
    return fail(res, 429, "TOO_MANY_LOGIN_ATTEMPTS", `Đăng nhập sai quá ${MAX_FAILED} lần. Thử lại sau ${Math.ceil(retryAfter / 60)} phút.`);
  }

  // Tài khoản deleted coi như không tồn tại (BR-08)
  const user = await User.findOne({ email: key, status: { $ne: "deleted" } }).select("+passwordHash");
  const ok = user && (await bcrypt.compare(password, user.passwordHash));
  if (!ok) {
    recordFailedLogin(key);
    // Cùng một thông điệp cho sai email và sai mật khẩu: không để lộ email nào đã đăng ký
    return fail(res, 401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng.");
  }
  failedLogins.delete(key);

  // Đúng thông tin nhưng tài khoản bị khóa (BR-08)
  if (user.status === "locked") return fail(res, 403, "ACCOUNT_LOCKED", "Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.");

  user.lastLoginAt = new Date();
  await user.save();

  // Payload chỉ chứa sub; KHÔNG nhúng quyền vào token (BR-07)
  const accessToken = jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, { expiresIn: ACCESS_TTL, algorithm: "HS256" });
  res.set("Cache-Control", "no-store");
  res.json({ tokenType: "Bearer", accessToken, expiresIn: ACCESS_TTL });
});

const meView = (req) => ({ ...userView(req.user), permissions: [...req.permissions].sort() });

// M1. GET /me – Hồ sơ + vai trò + quyền hiệu lực
router.get("/me", authenticate, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(meView(req));
});

// Mở rộng: PATCH /me – tự sửa họ tên, số điện thoại (không tự đổi email/status/roles)
router.patch("/me", authenticate, async (req, res) => {
  if (!isPlainObject(req.body)) return fail(res, 400, "VALIDATION_ERROR", "Body phải là một object JSON.");
  const body = req.body;
  const details = [...notAllowedFields(body, ["fullName", "phone"]), ...validateUserFields(body, { required: false })];
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  if ("fullName" in body) req.user.fullName = body.fullName.trim();
  if ("phone" in body) req.user.phone = normalizePhone(body.phone);
  await req.user.save();
  res.json(meView(req));
});

// Mở rộng: PUT /me/password – đổi mật khẩu của mình
router.put("/me/password", authenticate, async (req, res) => {
  if (!isPlainObject(req.body)) return fail(res, 400, "VALIDATION_ERROR", "Body phải là một object JSON.");
  const body = req.body;
  const details = notAllowedFields(body, ["currentPassword", "newPassword"]);
  if (!body.currentPassword || typeof body.currentPassword !== "string")
    details.push(detail("currentPassword", "REQUIRED", "Nhập mật khẩu hiện tại."));
  const pw = validatePassword("newPassword", body.newPassword);
  if (pw) details.push(pw);
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  const user = await User.findById(req.user._id).select("+passwordHash");
  if (!(await bcrypt.compare(body.currentPassword, user.passwordHash)))
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", [
      detail("currentPassword", "INVALID_VALUE", "Mật khẩu hiện tại không đúng."),
    ]);
  user.passwordHash = await bcrypt.hash(body.newPassword, 10);
  await user.save();
  res.status(204).end();
});

module.exports = router;
