# GuardGate

> 🚧 **Project Status:** > 🚧 This project is actively being developed. Features, architecture, and documentation will continue to evolve as new functionality is implemented.

GuardGate is a production-inspired API Gateway built with **Node.js**, **Express**, **Redis**, **PostgreSQL**, and **Docker**. It is designed to explore backend system design concepts such as authentication, rate limiting, request logging, and scalable API gateway architecture.

---

## Features

- API Key Authentication
- Sliding Window Rate Limiter
- Token Bucket Rate Limiter
- Request Logging
- Admin APIs
- Dockerized Development Environment
- Redis Integration
- PostgreSQL Integration

---

## Tech Stack

- Node.js
- Express.js
- Redis
- PostgreSQL
- Docker
- Docker Compose

---

## Project Structure

```
GuardGate/
├── gateway/
├── db/
├── migrations/
├── docker-compose.yml
└── ...
```

---

## Getting Started

### Clone the repository

```bash
git clone <repo-url>
```

### Install dependencies

```bash
cd gateway
npm install
```

### Configure environment

Create a `.env` file using `.env.example`.

### Run

```bash
docker compose up --build
```

---

## Roadmap

- [x] API Key Authentication
- [x] Sliding Window Algorithm
- [x] Token Bucket Algorithm
- [x] Request Logging

### Upcoming

- [ ] JWT Authentication
- [ ] Unit Testing
- [ ] Prometheus Metrics
- [ ] Grafana Dashboard
- [ ] CI/CD Pipeline
- [ ] Load Balancing
- [ ] Circuit Breaker
- [ ] API Documentation

---

## License

MIT