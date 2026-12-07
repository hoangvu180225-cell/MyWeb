const mongoose = require("mongoose");

// Gửi lỗi theo định dạng thống nhất { error: { code, message, details? } }
function fail(res, status, code, message, details) {
  const error = { code, message };
  if (details && details.length) error.details = details;
  return res.status(status).json({ error });
}

const detail = (field, issue, message) => ({ field, issue, message });

// Lỗi cho các trường không nằm trong allow-list (chống mass assignment)
function notAllowedFields(body, allowed) {
  return Object.keys(body || {})
    .filter((k) => !allowed.includes(k))
    .map((k) => detail(k, "FIELD_NOT_ALLOWED", `Trường '${k}' không được phép gửi lên endpoint này.`));
}

// Body phải là một object JSON (không phải mảng, chuỗi, null)
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Chỉ chấp nhận chuỗi 24 ký tự hex chuẩn (loại "abc", số 12 byte bất kỳ...)
const isObjectId = (id) =>
  typeof id === "string" && mongoose.isValidObjectId(id) && String(new mongoose.Types.ObjectId(id)) === id;

// Đọc và kiểm tra page/limit
function parsePaging(query, details) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? 10 : Number(query.limit);
  if (!Number.isInteger(page) || page < 1) details.push(detail("page", "INVALID_VALUE", "page phải là số nguyên ≥ 1."));
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    details.push(detail("limit", "OUT_OF_RANGE", "limit phải trong khoảng 1–100."));
  return { page, limit };
}

// sort=-createdAt,fullName -> { createdAt: -1, fullName: 1 }
function parseSort(raw, allowed, details) {
  const sort = {};
  for (const part of String(raw).split(",").map((s) => s.trim()).filter(Boolean)) {
    const field = part.replace(/^-/, "");
    if (!allowed.includes(field)) {
      details.push(detail("sort", "FIELD_NOT_SORTABLE", `Không sắp xếp được theo '${field}'.`));
      continue;
    }
    sort[field] = part.startsWith("-") ? -1 : 1;
  }
  return sort;
}

// Thoát ký tự đặc biệt trước khi đưa từ khóa vào $regex
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const pageMeta = (page, limit, totalItems) => ({
  page,
  limit,
  totalItems,
  totalPages: Math.max(1, Math.ceil(totalItems / limit)),
});

// ---- Kiểm tra dữ liệu người dùng (dùng chung cho POST /users, PATCH /users/:id, PATCH /me) ----
const EMAIL_RE = /^\S+@\S+\.\S+$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;
const PASSWORD_RE = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

// required = true: trường bắt buộc (tạo mới); false: chỉ kiểm tra trường có gửi lên (cập nhật)
function validateUserFields(body, { required }) {
  const details = [];
  if ("email" in body || required) {
    if (body.email === undefined || body.email === null || body.email === "")
      details.push(detail("email", "REQUIRED", "Email không được để trống."));
    else if (typeof body.email !== "string" || !EMAIL_RE.test(body.email.trim()))
      details.push(detail("email", "INVALID_VALUE", "Email không đúng định dạng."));
  }
  if ("fullName" in body || required) {
    if (body.fullName === undefined || body.fullName === null || body.fullName === "")
      details.push(detail("fullName", "REQUIRED", "Họ tên không được để trống."));
    else if (typeof body.fullName !== "string") details.push(detail("fullName", "INVALID_TYPE", "Họ tên phải là chuỗi."));
    else if (body.fullName.trim().length < 2 || body.fullName.trim().length > 100)
      details.push(detail("fullName", "INVALID_LENGTH", "Họ tên phải có 2–100 ký tự."));
  }
  if ("phone" in body && body.phone !== null && body.phone !== "") {
    if (typeof body.phone !== "string" || !PHONE_RE.test(body.phone.trim()))
      details.push(detail("phone", "INVALID_VALUE", "Số điện thoại theo định dạng E.164, ví dụ +84912345678."));
  }
  return details;
}

function validatePassword(field, value) {
  if (value === undefined || value === null || value === "") return detail(field, "REQUIRED", "Mật khẩu không được để trống.");
  if (typeof value !== "string" || !PASSWORD_RE.test(value))
    return detail(field, "WEAK_PASSWORD", "Mật khẩu tối thiểu 8 ký tự, có chữ hoa, chữ số và ký tự đặc biệt.");
  return null;
}

// Chuẩn hóa chuỗi: trim; phone rỗng -> null
const normalizePhone = (p) => (p === undefined ? undefined : p === null || String(p).trim() === "" ? null : String(p).trim());

// ---- Biểu diễn tài nguyên: CHỈ chọn trường được phép trả ra ----
const roleSummary = (r) => ({ id: String(r._id), code: r.code, name: r.name });

function userView(u) {
  return {
    id: String(u._id),
    email: u.email,
    fullName: u.fullName,
    phone: u.phone ?? null,
    status: u.status,
    roles: (u.roles || []).filter((r) => r && r.code).map(roleSummary),
    lastLoginAt: u.lastLoginAt ?? null,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function roleView(r, userCount) {
  return {
    id: String(r._id),
    code: r.code,
    name: r.name,
    description: r.description ?? null,
    isSystem: r.isSystem,
    permissions: [...r.permissions],
    userCount,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

const permissionView = (p) => ({ code: p.code, resource: p.resource, action: p.action, description: p.description });

module.exports = {
  fail,
  detail,
  notAllowedFields,
  isPlainObject,
  isObjectId,
  parsePaging,
  parseSort,
  escapeRegex,
  pageMeta,
  validateUserFields,
  validatePassword,
  normalizePhone,
  userView,
  roleView,
  roleSummary,
  permissionView,
};
