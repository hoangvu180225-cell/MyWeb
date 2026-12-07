const express = require("express");
const User = require("../models/User");
const Role = require("../models/Role");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const { missingPermissions } = require("../utils/rbac");
const {
  fail,
  detail,
  notAllowedFields,
  isPlainObject,
  isObjectId,
  parsePaging,
  parseSort,
  escapeRegex,
  pageMeta,
  roleView,
  userView,
  permissionView,
} = require("../utils/http");

const router = express.Router();
router.use(authenticate);

const CODE_RE = /^[a-z][a-z0-9-]{2,49}$/;

// Số người dùng (chưa bị xóa) đang mang role
const countUsers = (roleId) => User.countDocuments({ roles: roleId, status: { $ne: "deleted" } });

async function loadRole(req, res, next) {
  const { roleId } = req.params;
  const role = isObjectId(roleId) ? await Role.findById(roleId) : null;
  if (!role) return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
  req.role = role;
  next();
}

function requireObjectBody(req, res, next) {
  if (!isPlainObject(req.body)) return fail(res, 400, "VALIDATION_ERROR", "Body phải là một object JSON.");
  next();
}

// Kiểm tra mảng mã quyền: đúng kiểu và tồn tại trong danh mục
async function checkPermissionList(perms) {
  if (!Array.isArray(perms) || !perms.every((p) => typeof p === "string"))
    return { status: 400, code: "VALIDATION_ERROR", message: "Dữ liệu đầu vào không hợp lệ.", details: [detail("permissions", "INVALID_TYPE", "permissions phải là mảng mã quyền.")] };
  const known = new Set((await Permission.find({ code: { $in: perms } })).map((p) => p.code));
  const unknown = [...new Set(perms.filter((p) => !known.has(p)))];
  if (unknown.length)
    return {
      status: 400,
      code: "PERMISSION_NOT_FOUND",
      message: `Quyền không tồn tại: ${unknown.join(", ")}.`,
      details: unknown.map((p) => detail("permissions", "NOT_FOUND", `Quyền '${p}' không tồn tại.`)),
    };
  return null;
}

// Kiểm tra name/description (dùng cho POST và PATCH)
function validateRoleFields(body, { required }) {
  const details = [];
  if ("name" in body || required) {
    if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.trim().length > 100)
      details.push(detail("name", body.name ? "INVALID_LENGTH" : "REQUIRED", "Tên vai trò phải có 2–100 ký tự."));
  }
  if ("description" in body && body.description !== null && typeof body.description !== "string")
    details.push(detail("description", "INVALID_TYPE", "Mô tả phải là chuỗi."));
  return details;
}

const normalizeDescription = (d) => (d === null || d === undefined || String(d).trim() === "" ? null : String(d).trim());

// R1. GET /roles
router.get("/", requirePermission("roles:read"), async (req, res) => {
  const q = req.query;
  const details = [];
  const { page, limit } = parsePaging(q, details);
  const sort = parseSort(q.sort || "name", ["name", "code", "createdAt"], details);
  if (details.length) return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);

  const filter = {};
  const keyword = q.q === undefined ? "" : String(q.q).trim();
  if (keyword) {
    const re = { $regex: escapeRegex(keyword), $options: "i" };
    filter.$or = [{ name: re }, { code: re }];
  }
  const [roles, totalItems] = await Promise.all([
    Role.find(filter).sort({ ...sort, _id: 1 }).skip((page - 1) * limit).limit(limit),
    Role.countDocuments(filter),
  ]);
  const counts = await Promise.all(roles.map((r) => countUsers(r._id)));
  res.json({ data: roles.map((r, i) => roleView(r, counts[i])), meta: pageMeta(page, limit, totalItems) });
});

// R2. POST /roles
router.post("/", requirePermission("roles:create"), requireObjectBody, async (req, res) => {
  const body = req.body;
  const details = [...notAllowedFields(body, ["code", "name", "description", "permissions"]), ...validateRoleFields(body, { required: true })];
  if (typeof body.code !== "string" || !CODE_RE.test(body.code.trim()))
    details.push(detail("code", body.code ? "INVALID_VALUE" : "REQUIRED", "Mã vai trò: chữ thường, số, gạch nối; 3–50 ký tự; bắt đầu bằng chữ."));
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  const permissions = [...new Set(body.permissions ?? [])];
  const bad = await checkPermissionList(body.permissions ?? []);
  if (bad) return fail(res, bad.status, bad.code, bad.message, bad.details);

  // Chống leo thang: chỉ được cấp cho vai trò những quyền mình có (BR-02)
  const missing = missingPermissions(permissions, req.permissions);
  if (missing.length) return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể cấp quyền bạn không có: ${missing.join(", ")}.`);

  const code = body.code.trim();
  if (await Role.exists({ code })) return fail(res, 409, "ROLE_CODE_EXISTS", `Mã vai trò '${code}' đã tồn tại.`);

  const role = await Role.create({ code, name: body.name.trim(), description: normalizeDescription(body.description), permissions });
  res.status(201).location(`${req.baseUrl}/${role._id}`).json(roleView(role, 0));
});

// R3. GET /roles/:roleId
router.get("/:roleId", requirePermission("roles:read"), loadRole, async (req, res) => {
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

// R4. PATCH /roles/:roleId – chỉ sửa name, description
router.patch("/:roleId", requirePermission("roles:update"), requireObjectBody, loadRole, async (req, res) => {
  const body = req.body;
  const details = [...notAllowedFields(body, ["name", "description"]), ...validateRoleFields(body, { required: false })];
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  if ("name" in body) req.role.name = body.name.trim();
  if ("description" in body) req.role.description = normalizeDescription(body.description);
  await req.role.save();
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

// R5. DELETE /roles/:roleId
router.delete("/:roleId", requirePermission("roles:delete"), loadRole, async (req, res) => {
  const role = req.role;
  if (role.isSystem) return fail(res, 409, "SYSTEM_ROLE_PROTECTED", `Vai trò hệ thống '${role.code}' không được xóa.`);
  const inUse = await countUsers(role._id);
  if (inUse > 0) return fail(res, 409, "ROLE_IN_USE", `Vai trò '${role.code}' đang được gán cho ${inUse} người dùng.`);
  await role.deleteOne();
  await User.updateMany({ roles: role._id }, { $pull: { roles: role._id } }); // dọn tham chiếu ở tài khoản đã xóa mềm
  res.status(204).end();
});

// RP1. GET /roles/:roleId/permissions
router.get("/:roleId/permissions", requirePermission("roles:read"), loadRole, async (req, res) => {
  const perms = await Permission.find({ code: { $in: req.role.permissions } }).sort({ resource: 1, code: 1 });
  res.json({ data: perms.map(permissionView), meta: { totalItems: perms.length } });
});

// RP2. PUT /roles/:roleId/permissions – thay TOÀN BỘ bộ quyền
router.put("/:roleId/permissions", requirePermission("roles:update"), requireObjectBody, loadRole, async (req, res) => {
  const body = req.body;
  const details = notAllowedFields(body, ["permissions"]);
  if (!("permissions" in body)) details.push(detail("permissions", "REQUIRED", "Thiếu permissions."));
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  const bad = await checkPermissionList(body.permissions);
  if (bad) return fail(res, bad.status, bad.code, bad.message, bad.details);

  const role = req.role;
  if (role.isSystem) return fail(res, 409, "SYSTEM_ROLE_PROTECTED", `Không được đổi bộ quyền của vai trò hệ thống '${role.code}'.`);

  // Chống leo thang trên PHẦN THAY ĐỔI: quyền thêm vào và quyền bị bớt đi đều phải là quyền mình có
  const next = [...new Set(body.permissions)];
  const added = next.filter((p) => !role.permissions.includes(p));
  const removed = role.permissions.filter((p) => !next.includes(p));
  const missing = missingPermissions([...added, ...removed], req.permissions);
  if (missing.length) return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể thêm/bớt quyền bạn không có: ${missing.join(", ")}.`);

  role.permissions = next;
  await role.save();
  res.json(roleView(role, await countUsers(role._id)));
});

// Mở rộng: GET /roles/:roleId/users – người dùng đang mang vai trò
router.get("/:roleId/users", requirePermission("roles:read", "users:read"), loadRole, async (req, res) => {
  const details = [];
  const { page, limit } = parsePaging(req.query, details);
  if (details.length) return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);
  const filter = { roles: req.role._id, status: { $ne: "deleted" } };
  const [items, totalItems] = await Promise.all([
    User.find(filter).sort({ fullName: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).populate("roles"),
    User.countDocuments(filter),
  ]);
  res.json({ data: items.map(userView), meta: pageMeta(page, limit, totalItems) });
});

module.exports = router;
