const Role = require("../models/Role");
const User = require("../models/User");

const SUPER_ADMIN = "super-admin";

// Những quyền trong danh sách mà người gọi KHÔNG có (dùng chống leo thang đặc quyền - BR-02)
const missingPermissions = (codes, myPermissions) => [...new Set(codes)].filter((c) => !myPermissions.has(c));

// Vai trò super-admin (dùng cho BR-04)
const findSuperAdminRole = () => Role.findOne({ code: SUPER_ADMIN });

const hasRole = (user, roleId) => user.roles.some((r) => String(r._id || r) === String(roleId));

// user có phải super-admin ACTIVE cuối cùng không (BR-04)
async function isLastSuperAdmin(user) {
  if (user.status !== "active") return false; // khóa/xóa người đã bị khóa không làm giảm số SA active
  const sa = await findSuperAdminRole();
  if (!sa || !hasRole(user, sa._id)) return false;
  const others = await User.countDocuments({ _id: { $ne: user._id }, status: "active", roles: sa._id });
  return others === 0;
}

module.exports = { SUPER_ADMIN, missingPermissions, findSuperAdminRole, hasRole, isLastSuperAdmin };
