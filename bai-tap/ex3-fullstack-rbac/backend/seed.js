require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Permission = require("./models/Permission");
const Role = require("./models/Role");
const User = require("./models/User");

const PERMISSIONS = [
  ["users:read", "Xem danh sách và chi tiết người dùng"],
  ["users:create", "Tạo người dùng"],
  ["users:update", "Sửa thông tin, khóa/mở khóa người dùng"],
  ["users:delete", "Xóa người dùng"],
  ["roles:read", "Xem vai trò và quyền của vai trò"],
  ["roles:create", "Tạo vai trò"],
  ["roles:update", "Sửa vai trò, thay bộ quyền của vai trò"],
  ["roles:delete", "Xóa vai trò"],
  ["roles:assign", "Gán / gỡ vai trò cho người dùng"],
  ["permissions:read", "Xem danh mục quyền"],
].map(([code, description]) => ({ code, resource: code.split(":")[0], action: code.split(":")[1], description }));

// Ma trận quyền mục II.1.5
const ROLES = [
  {
    code: "super-admin",
    name: "Quản trị viên tối cao",
    description: "Toàn quyền hệ thống",
    isSystem: true,
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    code: "user-manager",
    name: "Quản lý người dùng",
    description: "Quản lý tài khoản và gán vai trò",
    isSystem: true,
    permissions: ["users:read", "users:create", "users:update", "roles:read", "roles:assign", "permissions:read"],
  },
  {
    code: "auditor",
    name: "Kiểm toán viên",
    description: "Chỉ xem người dùng, vai trò và danh mục quyền",
    isSystem: true,
    permissions: ["users:read", "roles:read", "permissions:read"],
  },
  { code: "member", name: "Thành viên", description: "Người dùng thông thường", isSystem: true, permissions: [] },
  // Vai trò tự tạo (không phải hệ thống)
  {
    code: "tro-giang",
    name: "Trợ giảng",
    description: "Hỗ trợ xem danh sách người dùng",
    isSystem: false,
    permissions: ["users:read", "roles:read"],
  },
];

// Dữ liệu tối thiểu (mục 1.11).
// TODO trước khi nộp: thay tên/email của thành viên nhóm BTL và các bạn ngồi xung quanh bằng thông tin THẬT.
const USERS = [
  { email: "20235462@sis.hust.edu.vn", fullName: "Phan Hoàng Vũ", phone: "+84912345678", password: "Admin@2026", roles: ["super-admin"] },
  // Thành viên nhóm BTL
  { email: "thanhvien1@sis.hust.edu.vn", fullName: "Thành viên nhóm 1", phone: null, password: "Manager@2026", roles: ["user-manager"] },
  { email: "thanhvien2@sis.hust.edu.vn", fullName: "Thành viên nhóm 2", phone: null, password: "Auditor@2026", roles: ["auditor"] },
  // Các bạn ngồi xung quanh
  { email: "banbencanh1@sis.hust.edu.vn", fullName: "Bạn bên cạnh 1", phone: null, password: "Member@2026", roles: ["member"] },
  { email: "banbencanh2@sis.hust.edu.vn", fullName: "Bạn bên cạnh 2", phone: null, password: "Member@2026", roles: ["member", "tro-giang"] },
  { email: "banbencanh3@sis.hust.edu.vn", fullName: "Bạn bên cạnh 3", phone: null, password: "Member@2026", roles: ["member"] },
];

async function seed() {
  await Promise.all([Permission.deleteMany({}), Role.deleteMany({}), User.deleteMany({})]);
  await Promise.all([Permission.init(), Role.init(), User.init()]); // tạo unique index

  await Permission.insertMany(PERMISSIONS);
  const roles = await Role.insertMany(ROLES);
  const roleId = Object.fromEntries(roles.map((r) => [r.code, r._id]));

  for (const u of USERS) {
    await User.create({
      email: u.email,
      fullName: u.fullName,
      phone: u.phone ?? null,
      passwordHash: await bcrypt.hash(u.password, 10),
      roles: u.roles.map((code) => roleId[code]),
    });
  }
  console.log(`Đã tạo ${PERMISSIONS.length} quyền, ${roles.length} vai trò, ${USERS.length} người dùng.`);
}

if (require.main === module) {
  (async () => {
    await mongoose.connect(process.env.MONGODB_URI);
    await seed();
    await mongoose.disconnect();
  })();
}

module.exports = { seed, USERS };
