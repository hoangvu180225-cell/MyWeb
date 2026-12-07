require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const { fail, detail } = require("./utils/http");

function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // chạy sau proxy của dịch vụ host (Render...)

  // CORS: chỉ cho phép các origin trong danh sách trắng (KHÔNG dùng cors() mở cho mọi origin)
  const allowed = (process.env.CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || allowed.includes(origin)),
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Authorization", "Content-Type", "If-None-Match"],
      exposedHeaders: ["Location", "ETag", "Retry-After"],
      maxAge: 600,
    })
  );
  app.use(express.json({ limit: "100kb" }));

  // Kiểm tra sống (cho dịch vụ host)
  app.get("/health", (req, res) => res.json({ status: "ok" }));

  // Routes
  app.use("/api/v1", require("./routes/auth")); // /auth/tokens, /me
  app.use("/api/v1/users", require("./routes/users"));
  app.use("/api/v1/roles", require("./routes/roles"));
  app.use("/api/v1/permissions", require("./routes/permissions"));

  // 404 cho endpoint không tồn tại (JSON, không phải trang HTML mặc định)
  app.use((req, res) => fail(res, 404, "ENDPOINT_NOT_FOUND", `Không có endpoint ${req.method} ${req.path}.`));

  // Error handler chung
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed") return fail(res, 400, "MALFORMED_JSON", "Body không phải JSON hợp lệ.");
    if (err.type === "entity.too.large") return fail(res, 413, "PAYLOAD_TOO_LARGE", "Body vượt quá 100kb.");
    if (err.name === "ValidationError") {
      const details = Object.values(err.errors).map((e) => detail(e.path, e.kind === "required" ? "REQUIRED" : "INVALID_VALUE", e.message));
      return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
    }
    if (err.name === "CastError") return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", [detail(err.path, "INVALID_TYPE", "Sai kiểu dữ liệu.")]);
    if (err.code === 11000) {
      // Xác định trường bị trùng từ keyPattern
      const field = Object.keys(err.keyPattern || {})[0];
      if (field === "email") return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");
      if (field === "code") return fail(res, 409, "ROLE_CODE_EXISTS", "Mã vai trò đã tồn tại.");
      return fail(res, 409, "CONFLICT", "Dữ liệu bị trùng.");
    }
    console.error(err); // chi tiết chỉ ghi log phía server
    fail(res, 500, "INTERNAL_ERROR", "Đã có lỗi phía server. Vui lòng thử lại sau.");
  });

  return app;
}

async function start() {
  if (!process.env.JWT_SECRET) {
    console.error("Thiếu JWT_SECRET trong .env");
    process.exit(1);
  }
  const PORT = Number(process.env.PORT || 3001);
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log("Connected to MongoDB");
  } catch (err) {
    console.error("MongoDB Error:", err.message);
    process.exit(1);
  }
  return createApp().listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
}

if (require.main === module) start();

module.exports = { createApp, start };
