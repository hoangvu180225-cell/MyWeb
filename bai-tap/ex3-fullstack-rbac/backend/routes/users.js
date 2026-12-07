const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Role = require("../models/Role");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const { missingPermissions, isLastSuperAdmin, findSuperAdminRole, hasRole } = require("../utils/rbac");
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
  validateUserFields,
  validatePassword,
  normalizePhone,
  userView,
  roleSummary,
  permissionView,
} = require("../utils/http");

const router = express.Router();
router.use(authenticate); // mọi endpoint dưới đây đều cần đăng nhập

const sameId = (a, b) => String(a) === String(b);

// Middleware nạp user theo :userId (bỏ qua user đã xóa mềm)
async function loadUser(req, res, next) {
  const { userId } = req.params;
  const user = isObjectId(userId) ? await User.findOne({ _id: userId, status: { $ne: "deleted" } }).populate("roles") : null;
  if (!user) return fail(res, 404, "USER_NOT_FOUND", "Không tìm thấy người dùng.");
  req.target = user;
  next();
}

// Middleware nạp role theo :roleId
async function loadRole(req, res, next) {
  const { roleId } = req.params;
  const role = isObjectId(roleId) ? await Role.findById(roleId) : null;
  if (!role) return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
  req.role = role;
  next();
}

// Body của POST/PATCH phải là object JSON
function requireObjectBody(req, res, next) {
  if (!isPlainObject(req.body)) return fail(res, 400, "VALIDATION_ERROR", "Body phải là một object JSON.");
  next();
}

// U1. GET /users – danh sách (tìm kiếm, lọc, phân trang)
router.get("/", requirePermission("users:read"), async (req, res) => {
  const q = req.query;
  const details = [];
  const { page, limit } = parsePaging(q, details);
  const sort = parseSort(q.sort || "-createdAt", ["fullName", "email", "createdAt", "lastLoginAt"], details);
  if (q.status !== undefined && !["active", "locked"].includes(q.status))
    details.push(detail("status", "INVALID_VALUE", "status phải là active hoặc locked."));
  if (q.roleId !== undefined && !isObjectId(q.roleId)) details.push(detail("roleId", "INVALID_VALUE", "roleId không phải ObjectId hợp lệ."));
  const keyword = q.q === undefined ? "" : String(q.q).trim();
  if (q.q !== undefined && keyword.length < 2) details.push(detail("q", "TOO_SHORT", "Từ khóa tìm kiếm phải có tối thiểu 2 ký tự."));
  if (details.length) return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);

  const filter = { status: q.status || { $ne: "deleted" } }; // không bao giờ trả người dùng deleted
  if (q.roleId) filter.roles = q.roleId; // mảng chứa phần tử roleId
  if (keyword) {
    const re = { $regex: escapeRegex(keyword), $options: "i" };
    filter.$or = [{ fullName: re }, { email: re }];
  }

  const [items, totalItems] = await Promise.all([
    User.find(filter)
      .sort({ ...sort, _id: 1 }) // _id để thứ tự ổn định giữa các trang
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("roles"),
    User.countDocuments(filter),
  ]);
  res.json({ data: items.map(userView), meta: pageMeta(page, limit, totalItems) });
});

// U2. POST /users – tạo người dùng
router.post("/", requirePermission("users:create"), requireObjectBody, async (req, res) => {
  const body = req.body;

  // 1. Allow-list + validate từng trường
  const details = [...notAllowedFields(body, ["email", "fullName", "phone", "password", "roleIds"]), ...validateUserFields(body, { required: true })];
  const pw = validatePassword("password", body.password);
  if (pw) details.push(pw);
  if (body.roleIds !== undefined && (!Array.isArray(body.roleIds) || !body.roleIds.every(isObjectId)))
    details.push(detail("roleIds", "INVALID_VALUE", "roleIds phải là mảng ObjectId hợp lệ."));
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  // 2. Vai trò: có roleIds -> cần roles:assign, mọi role phải tồn tại, không vượt quyền người gọi
  let roles;
  const roleIds = [...new Set(body.roleIds || [])];
  if (roleIds.length) {
    if (!req.permissions.has("roles:assign")) return fail(res, 403, "FORBIDDEN", "Gán vai trò khi tạo người dùng cần quyền roles:assign.");
    roles = await Role.find({ _id: { $in: roleIds } });
    if (roles.length !== roleIds.length) return fail(res, 400, "ROLE_NOT_FOUND", "Có vai trò không tồn tại trong roleIds.");
    const missing = missingPermissions(roles.flatMap((r) => r.permissions), req.permissions);
    if (missing.length)
      return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể gán vai trò có quyền bạn không có: ${missing.join(", ")}.`);
  } else {
    roles = await Role.find({ code: "member" }); // mặc định
  }

  // 3. Email trùng (kể cả tài khoản đã xóa mềm - BR-01) -> 409; unique index là lưới an toàn
  const email = body.email.trim().toLowerCase();
  if (await User.exists({ email })) return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");

  // 4. Tạo
  const user = await User.create({
    email,
    fullName: body.fullName.trim(),
    phone: normalizePhone(body.phone) ?? null,
    passwordHash: await bcrypt.hash(body.password, 10),
    roles: roles.map((r) => r._id),
  });
  await user.populate("roles");
  res.status(201).location(`${req.baseUrl}/${user._id}`).json(userView(user));
});

// U3. GET /users/:userId – chi tiết
router.get("/:userId", requirePermission("users:read"), loadUser, (req, res) => res.json(userView(req.target)));

// U4. PATCH /users/:userId – cập nhật một phần, khóa/mở khóa
router.patch("/:userId", requirePermission("users:update"), requireObjectBody, loadUser, async (req, res) => {
  const body = req.body;
  const user = req.target;

  const details = [...notAllowedFields(body, ["fullName", "phone", "email", "status"]), ...validateUserFields(body, { required: false })];
  if ("status" in body && !["active", "locked"].includes(body.status))
    details.push(detail("status", "INVALID_VALUE", "status chỉ nhận active hoặc locked."));
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  if (body.status === "locked" && user.status !== "locked") {
    if (sameId(user._id, req.user._id)) return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự khóa tài khoản của mình.");
    if (await isLastSuperAdmin(user)) return fail(res, 409, "LAST_SUPER_ADMIN", "Không thể khóa super-admin đang hoạt động cuối cùng.");
  }

  if ("email" in body) {
    const email = body.email.trim().toLowerCase();
    if (email !== user.email && (await User.exists({ email, _id: { $ne: user._id } })))
      return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");
    user.email = email;
  }
  // Chỉ gán những trường có trong body; trường không gửi giữ nguyên
  if ("fullName" in body) user.fullName = body.fullName.trim();
  if ("phone" in body) user.phone = normalizePhone(body.phone);
  if ("status" in body) user.status = body.status;

  await user.save(); // save() chạy lại validator của schema
  res.json(userView(user));
});

// U5. DELETE /users/:userId – xóa mềm
router.delete("/:userId", requirePermission("users:delete"), loadUser, async (req, res) => {
  const user = req.target;
  if (sameId(user._id, req.user._id)) return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự xóa tài khoản của mình.");
  if (await isLastSuperAdmin(user)) return fail(res, 409, "LAST_SUPER_ADMIN", "Không thể xóa super-admin đang hoạt động cuối cùng.");
  user.status = "deleted";
  await user.save();
  res.status(204).end();
});

// UR1. GET /users/:userId/roles
router.get("/:userId/roles", requirePermission("users:read"), loadUser, (req, res) => {
  const data = req.target.roles.filter((r) => r && r.code).map(roleSummary);
  res.json({ data, meta: { totalItems: data.length } });
});

// UR2. PUT /users/:userId/roles/:roleId – gán vai trò (idempotent)
router.put("/:userId/roles/:roleId", requirePermission("roles:assign"), loadUser, loadRole, async (req, res) => {
  const missing = missingPermissions(req.role.permissions, req.permissions);
  if (missing.length)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể gán vai trò '${req.role.code}' vì bạn không có quyền: ${missing.join(", ")}.`);
  await User.updateOne({ _id: req.target._id }, { $addToSet: { roles: req.role._id } }); // không tạo bản trùng
  res.status(204).end();
});

// UR3. DELETE /users/:userId/roles/:roleId – gỡ vai trò (idempotent)
router.delete("/:userId/roles/:roleId", requirePermission("roles:assign"), loadUser, loadRole, async (req, res) => {
  const { target, role } = req;
  if (sameId(target._id, req.user._id)) return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự gỡ vai trò của mình.");
  const missing = missingPermissions(role.permissions, req.permissions);
  if (missing.length)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể gỡ vai trò '${role.code}' vì bạn không có quyền: ${missing.join(", ")}.`);
  const sa = await findSuperAdminRole();
  if (sa && sameId(sa._id, role._id) && hasRole(target, role._id) && (await isLastSuperAdmin(target)))
    return fail(res, 409, "LAST_SUPER_ADMIN", "Không thể gỡ vai trò super-admin của super-admin đang hoạt động cuối cùng.");
  await User.updateOne({ _id: target._id }, { $pull: { roles: role._id } });
  res.status(204).end();
});

// Mở rộng: GET /users/:userId/permissions – quyền hiệu lực và nguồn gốc (vai trò nào cấp)
router.get("/:userId/permissions", requirePermission("users:read", "roles:read"), loadUser, async (req, res) => {
  const roles = req.target.roles.filter((r) => r && r.code);
  const codes = [...new Set(roles.flatMap((r) => r.permissions))];
  const catalog = await Permission.find({ code: { $in: codes } }).sort({ resource: 1, code: 1 });
  const data = catalog.map((p) => ({
    ...permissionView(p),
    sources: roles.filter((r) => r.permissions.includes(p.code)).map(roleSummary),
  }));
  res.json({ data, meta: { totalItems: data.length } });
});

module.exports = router;
