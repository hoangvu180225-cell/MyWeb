// Chạy backend với MongoDB in-memory (không cần Atlas) để thử Frontend:
//   node test/dev-memory.js
// Dữ liệu được seed lại mỗi lần chạy và mất khi tắt.
const { MongoMemoryServer } = require("mongodb-memory-server");
const mongoose = require("mongoose");

(async () => {
  const mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri("it4409_rbac");
  process.env.JWT_SECRET = process.env.JWT_SECRET || "dev-secret-" + Math.random().toString(36).slice(2);
  process.env.CORS_ORIGINS = process.env.CORS_ORIGINS || "http://127.0.0.1:5500,http://localhost:5500";
  const PORT = Number(process.env.PORT || 3001);

  const { createApp } = require("../server");
  const { seed } = require("../seed");
  await mongoose.connect(process.env.MONGODB_URI);
  await seed();
  createApp().listen(PORT, () => console.log(`Server (in-memory DB) running on http://localhost:${PORT}`));
})();
