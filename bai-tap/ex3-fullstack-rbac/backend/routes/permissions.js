const express = require("express");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const { permissionView } = require("../utils/http");

const router = express.Router();
router.use(authenticate);

// P1. GET /permissions?resource=users – danh mục quyền (chỉ đọc)
// Express tự sinh ETag cho res.json và trả 304 Not Modified khi client gửi If-None-Match khớp.
router.get("/", requirePermission("permissions:read"), async (req, res) => {
  const filter = {};
  if (req.query.resource !== undefined) filter.resource = String(req.query.resource);
  const perms = await Permission.find(filter).sort({ resource: 1, code: 1 });
  res.set("Cache-Control", "private, no-cache"); // luôn hỏi lại server, dùng ETag để nhận 304
  res.json({ data: perms.map(permissionView), meta: { totalItems: perms.length } });
});

module.exports = router;
