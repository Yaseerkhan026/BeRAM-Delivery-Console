# BeRAM Delivery Management Console

Full-Stack Delivery Management Console built for the **BeRAM Pvt Ltd** Round 2 internship assignment.

## Technology Stack

- **Frontend:** React + Vite, React Router DOM, Axios, Leaflet + React Leaflet, Lucide React
- **Backend:** Node.js + Express, `mysql2/promise`, `bcrypt`, `csv-parse`, `dotenv`
- **Database:** MySQL (`beram_delivery`, InnoDB, `utf8mb4`)
- **Authentication:** JWT *(upcoming milestone)* + `bcrypt` password hashing

## Project Structure

```text
BeRAM-Delivery-Console/
├── backend/
│   ├── data/                  # Local CSV seed files (*.csv gitignored) + README.txt
│   └── src/
│       ├── config/            # env.js and MySQL connection pool (database.js)
│       ├── controllers/       # Route handlers
│       ├── database/
│       │   ├── migrations/    # SQL schema migrations + runMigrations.js
│       │   └── seeds/         # Idempotent CSV seed script (seedFromCsv.js)
│       ├── middleware/        # Auth and error middleware (upcoming)
│       ├── models/            # Data models (upcoming)
│       ├── routes/            # Express API routes
│       ├── services/          # Business logic services (upcoming)
│       └── server.js          # Express app entrypoint (port 5000)
├── frontend/                  # React + Vite app (port 5173)
├── .gitignore                 # Excludes .env, node_modules, dist, and demo CSV files
└── README.md                  # Project overview and setup documentation
```

## Database Setup & Commands

1. Ensure MySQL is running locally and create the database:
   ```sql
   CREATE DATABASE IF NOT EXISTS beram_delivery;
   ```
2. Copy `backend/.env.example` to `backend/.env` and configure your local `DB_*` credentials and demo seed passwords (`SEED_ADMIN_PASSWORD`, `SEED_RIDER_PASSWORD`).
3. Run pending database schema migrations:
   ```bash
   cd backend
   npm.cmd run db:migrate
   ```
4. Seed initial stores, admin & rider accounts, rider profiles, orders, and status history from `backend/data/*.csv` (idempotent & transactional):
   ```bash
   cd backend
   npm.cmd run db:seed
   ```

## Dataset Provenance & Local Setup

- The demo seed files (`backend/data/stores.csv`, `backend/data/riders.csv`, `backend/data/orders.csv`) are derived from a user-provided Kaggle `amazon_delivery.csv` dataset sampled for the Jaipur, Rajasthan, India bounding box (`5` stores, `10` riders, `200` orders).
- Because the original Kaggle dataset license has not yet been confirmed for public redistribution, **`backend/data/*.csv` files are excluded from Git** via `.gitignore`. See [`backend/data/README.txt`](backend/data/README.txt) for dataset rules, structure, and provenance details.

**A fresh clone currently requires the existing local CSV dataset.** Place all three files in `backend/data/`; keep their headers and identifiers intact. The source Kaggle listing and redistribution license remain unverified. Before final submission, provide either an independently generated synthetic fallback or verified redistribution permission. Do not publish these CSV files until permission is established.

Required CSV headers:

- `stores.csv`: `id,name,address,latitude,longitude`
- `riders.csv`: `id,name,email,phone,current_latitude,current_longitude,is_available`
- `orders.csv`: `order_number,store_id,rider_id,customer_name,customer_phone,customer_address,customer_latitude,customer_longitude,amount,status,category,source_order_date`

The sample contains 5 stores, 10 riders and 200 orders: 10 placed, 10 accepted, 5 rider-assigned, 5 picked-up, 160 delivered and 10 cancelled. Source-derived fields include order identifiers, coordinates, category and source dates. Names, addresses, phone placeholders, amounts, rider details and operational states are synthetic. Phone placeholders are deliberately non-dialable.

## Migration Tracking and Recovery

The runner records successfully applied filenames and UTC application times in `schema_migrations`, runs pending SQL files in filename order, and skips recorded files. A database-specific advisory lock prevents concurrent migration runners.

For an existing database without migration history, the initial migration verifies existing columns (including types, defaults and nullability), indexes, foreign keys, the positive-amount constraint, engine and collation. It creates missing initial tables using `CREATE TABLE IF NOT EXISTS`, verifies the complete initial schema, and only then records `001_init_schema.sql`. Incompatible tables cause an error; existing records are never dropped, truncated or rewritten. Keep the initial migration immutable and add new numbered migrations for future changes.

MySQL DDL implicitly commits. A failed migration is **not** recorded, but earlier statements may already have taken effect. Inspect the schema and the failed statement before retrying; do not assume rollback restored the schema or manually mark an unchecked migration complete. The simple runner supports semicolon-separated SQL statements, not stored routines or `DELIMITER` scripts. Migration checksums and automatic repair are not implemented.

## Seed Validation and Repeatability

Seeding validates CSV identifiers, natural keys, dates, coordinates, positive amounts, references, status rules and rider capacity. Existing users must have the expected roles; existing profiles must reference riders; store mappings must agree with the dataset. Initial and final database checks validate bcrypt hash format, references, history chains/timestamps, current status, rider capacity and availability. The final check includes existing operational orders and new inserts together.

All seed inserts use one transaction. A failure rolls back its inserts and reports the inconsistency. Existing records are skipped rather than updated: passwords, rider locations, availability, operational order states and timestamps are preserved. Existing order store mappings must agree; operational rider assignments may have changed since the CSV was created. Repeating seeding does not repair inconsistent records or missing history. Resolve such issues explicitly after investigation.

Run migrations and seeding as maintenance commands while application writers are stopped. Advisory locks serialize these tools with other instances of themselves, not arbitrary application writes. The current validator loads the small demo dataset into memory; it is not intended as a large production-data audit.

## Environment Requirements

Configure the local backend environment using the committed example; never commit actual values:

| Variables | Purpose |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | MySQL connection; target database must already exist |
| `PORT`, `NODE_ENV`, `CORS_ORIGIN` | Backend runtime and allowed frontend origin |
| `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL` | Demo administrator identity; email must differ from all riders |
| `SEED_ADMIN_PASSWORD`, `SEED_RIDER_PASSWORD` | Required nonempty seed passwords, hashed with bcrypt |
| `BCRYPT_SALT_ROUNDS` | bcrypt work factor, default 10 |
| `VITE_API_BASE_URL` | Frontend environment: backend API base URL |

Use a database account with permissions appropriate to migrations and seeding. Integration tests additionally require CREATE/DROP DATABASE and TRIGGER privileges for their disposable databases. On PowerShell, use `npm.cmd` if `npm.ps1` is blocked; on other shells `npm` is equivalent. No new dependency is required for the tests.

## UTC Timestamp Policy

Operational columns remain MySQL `DATETIME`: store UTC wall-clock values without implicit timezone conversion. The pool sets mysql2's `timezone: 'Z'` for JavaScript Date serialization/parsing and sets every new MySQL session to `+00:00` so `CURRENT_TIMESTAMP` defaults also use UTC. Seed histories and operational event timestamps are generated explicitly in UTC. `source_order_date` remains a provenance-only `DATE`, not an operational clock.

No historical timestamp conversion or rewrite is performed. Existing seed event timestamps were already generated in UTC. Older metadata defaults such as user/store `created_at` and `updated_at` may reflect the previous server session timezone; preserve them unless their origin is established. Future two-minute cancellation logic should compare operational `orders.created_at` against a UTC clock, and serialize API instants with an explicit `Z` offset. Do not use source dates or infer timezones from local display time.

## Database Verification

From `backend`, run:

```bash
npm.cmd run test:db
```

Tests use the configured server credentials, generate random `beram_m5_test_*` databases, and drop only databases they successfully created. They never migrate, seed, clear or drop the configured application database. The local CSV files and seed password environment variables are required. If CREATE DATABASE is denied, obtain permission before rerunning; do not point destructive tests at the application database. Abrupt process termination may leave a test database that needs manual cleanup after confirming its generated name.

Coverage includes fresh/repeated migrations, verified legacy adoption, schema mismatch rejection, partial DDL failure tracking, fresh/repeated seeds, operational-record preservation, invalid CSV rejection, transaction rollback, role/reference checks, bcrypt verification, history consistency, combined rider capacity and UTC behavior on multiple pool connections.

## Running Backend & Frontend

- **Backend (port `5000`):**
  ```bash
  cd backend
  npm run dev
  ```
- **Frontend (port `5173`):**
  Copy `frontend/.env.example` to `frontend/.env`, then run:
  ```bash
  cd frontend
  npm run dev
  ```

## Security & Environment Rules

- Environment variables (`DB_PASSWORD`, `SEED_ADMIN_PASSWORD`, `SEED_RIDER_PASSWORD`, future `JWT_SECRET`) live only in local `.env` files and are **never committed** to Git.
- Passwords are hashed using `bcrypt` before storage in MySQL.
