# Ex3. Fullstack RBAC – Quản lý người dùng và phân quyền

IT4409 – Lập trình Web, học kỳ 2026.1 · Phan Hoàng Vũ · MSSV 20235462

| | |
|---|---|
| Frontend online | https://12345678.id.vn/bai-tap/ex3-fullstack-rbac/frontend/ |
| Backend online | https://rbac-api-20235462.onrender.com/api/v1 |
| Báo cáo | https://12345678.id.vn/bai-tap/ex3-fullstack-rbac/bao-cao.html |

## Cấu trúc

```
ex3-fullstack-rbac/
├── backend/            Node.js + Express 5 + Mongoose
│   ├── server.js       app, CORS, routes, error handler
│   ├── seed.js         10 quyền, 5 vai trò (4 hệ thống + tro-giang), dữ liệu tối thiểu
│   ├── models/         Permission, Role, User
│   ├── middleware/     authenticate, requirePermission
│   ├── routes/         auth, users, roles, permissions
│   ├── utils/          http.js (fail, phân trang, view), rbac.js (leo thang, super-admin cuối)
│   ├── test/           run-e2e.js (newman + MongoDB in-memory), dev-memory.js
│   └── .env.example
├── frontend/index.html React 18 (CDN) + Axios
├── postman/rbac.postman_collection.json   T01–T24 + kiểm thử bổ sung (66 request)
├── screenshots/        giao diện theo từng vai trò
└── bao-cao.html        báo cáo
```

## Chạy local

```bash
cd backend
npm install
cp .env.example .env     # điền MONGODB_URI, JWT_SECRET
node seed.js             # XÓA và tạo lại dữ liệu mẫu
npm start                # http://localhost:3001/api/v1
```

Mở `frontend/index.html` bằng VS Code Live Server (`http://127.0.0.1:5500`), không mở bằng `file://`.

Không có MongoDB? `node test/dev-memory.js` chạy backend trên CSDL in-memory đã seed sẵn.

## Kiểm thử

- `npm test`: tạo MongoDB in-memory, seed, chạy toàn bộ Postman collection bằng newman (66 request, 137 assertion).
- Hoặc import `postman/rbac.postman_collection.json` vào Postman, chạy *Run collection* theo thứ tự sau `node seed.js`; đổi biến `baseUrl` để chạy với server online.

## Tài khoản mẫu

| Vai trò | Email | Mật khẩu |
|---|---|---|
| super-admin | 20235462@sis.hust.edu.vn | Admin@2026 |
| user-manager | thanhvien1@sis.hust.edu.vn | Manager@2026 |
| auditor | thanhvien2@sis.hust.edu.vn | Auditor@2026 |
| member | banbencanh1@sis.hust.edu.vn | Member@2026 |
| member + tro-giang | banbencanh2@sis.hust.edu.vn | Member@2026 |

## Triển khai

- **CSDL**: MongoDB Atlas, user/password = MSSV, database `it4409_rbac`; Network Access cho phép `0.0.0.0/0` (Render không có IP cố định).
- **Backend**: Render → New → Blueprint → chọn repo (dùng `render.yaml` ở gốc repo), điền `MONGODB_URI`. Chạy seed một lần từ máy local trỏ tới Atlas: `node seed.js`.
- **Frontend**: GitHub Pages của repo; `API_BASE` tự chọn `localhost` khi chạy local, ngược lại dùng `DEPLOYED_API`.
