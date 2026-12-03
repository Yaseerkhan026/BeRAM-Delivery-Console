# BeRAM Delivery Management Console

Full-Stack Delivery Management Console built for the **BeRAM Pvt Ltd** Round 2 internship assignment.

## Technology Stack

- **Frontend:** React + Vite
- **Backend:** Node.js + Express
- **Database:** MySQL
- **Mapping:** Leaflet + OpenStreetMap
- **Authentication:** JWT (`jsonwebtoken`)
- **Password Hashing:** `bcryptjs`

## Project Structure

```text
BeRAM-Delivery-Console/
├── backend/       # Node.js + Express API server and MySQL integration
├── frontend/      # React + Vite web application and Leaflet map UI
├── .gitignore     # Excludes .env files, dependencies, build artifacts, and logs
└── README.md      # Project overview and setup documentation
```

## Security & Environment Rules

- Environment variables (database credentials, JWT secrets, API keys) are stored in local `.env` files and are **never committed** to Git.
- Passwords will be hashed using `bcryptjs` and authentication handled via signed JWTs.

## Development Workflow

This repository is built incrementally in small, independent milestones:
1. Initial repository and folder structure setup *(current milestone)*
2. Backend scaffolding, health check, and MySQL connection setup
3. Database schema and authentication endpoints (JWT + `bcryptjs`)
4. Delivery management APIs and validation
5. Frontend scaffolding, authentication UI, and protected routes
6. Delivery console dashboard and Leaflet + OpenStreetMap integration
7. End-to-end verification and documentation polish
