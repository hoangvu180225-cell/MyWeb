// Chạy toàn bộ Postman collection (T01–T24 + bổ sung) trên MongoDB in-memory:
//   npm test
// Không cần MongoDB Atlas hay file .env: dùng CSDL tạm, seed lại từ đầu, chạy newman, rồi dọn dẹp.
const path = require("path");
const { MongoMemoryServer } = require("mongodb-memory-server");
const mongoose = require("mongoose");
const newman = require("newman");

(async () => {
  const mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri("it4409_rbac");
  process.env.JWT_SECRET = "test-secret-" + Math.random().toString(36).slice(2);
  process.env.ACCESS_TOKEN_TTL = "3600";

  const { createApp } = require("../server");
  const { seed } = require("../seed");
  await mongoose.connect(process.env.MONGODB_URI);
  await seed();

  const server = createApp().listen(0);
  const port = server.address().port;

  const summary = await new Promise((resolve, reject) =>
    newman.run(
      {
        collection: require(path.join(__dirname, "..", "..", "postman", "rbac.postman_collection.json")),
        envVar: [{ key: "baseUrl", value: `http://localhost:${port}/api/v1` }],
        reporters: ["cli", "json"],
        reporter: { json: { export: path.join(__dirname, "results", "newman-report.json") } },
      },
      (err, s) => (err ? reject(err) : resolve(s))
    )
  );

  server.close();
  await mongoose.disconnect();
  await mongod.stop();
  const failures = summary.run.failures.length;
  console.log(failures ? `\n${failures} assertion thất bại.` : "\nTất cả assertion đều đạt.");
  process.exit(failures ? 1 : 0);
})();
