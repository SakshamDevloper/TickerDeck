# TickerDeck — Real-Time NSE Market Monitor

TickerDeck is a real-time stock market dashboard for NSE (National Stock Exchange, India) built with Node.js, Express, Socket.io, React, Vite, Prisma, and PostgreSQL. It provides live market data, interactive candlestick/line charts, user authentication, and persistent dashboards.

> ⚠️ **Note:** The default configuration uses Yahoo Finance demo/simulated data labeled "DEMO". For real NSE live data, integrate DhanHQ or Upstox API tokens.

---

## Table of Contents

1. [Features](#features)
2. [Architecture](#architecture)
3. [Tech Stack](#tech-stack)
4. [Project Structure](#project-structure)
5. [Prerequisites](#prerequisites)
6. [Local Development Setup](#local-development-setup)
7. [Environment Variables](#environment-variables)
8. [Database Setup](#database-setup)
9. [AWS Deployment Guide](#aws-deployment-guide)
10. [Authentication](#authentication)
11. [API Endpoints](#api-endpoints)
12. [Market Data Providers](#market-data-providers)
13. [Troubleshooting](#troubleshooting)
14. [Security](#security)
15. [License](#license)

---

## Features

- **Real-time market data** via WebSocket (Socket.io)
- **Interactive charts** — Candlestick and Line views with volume
- **User authentication** — Email/password signup/login with JWT + HTTP-only cookies
- **Persistent dashboards** — Save stocks, chart types, timeframes per user (PostgreSQL + Prisma)
- **Auto-save** — Dashboard state saved to database; restored on login
- **Multi-page dashboard** — 10 pages of NSE instruments (80+ stocks)
- **Market status** — Live/Closed/Pre-open indicator with IST clock
- **Stale data detection** — Badges shown when quotes are older than threshold
- **Demo mode** — Simulated data for testing without API keys
- **Responsive UI** — Dark theme, works on desktop and mobile
- **Logo & branding** — SVG logo in header and browser tab favicon

---

## Architecture

```
┌─────────────┐      HTTPS/WSS      ┌──────────────────┐
│   Client    │ ◄──────────────────► │  CloudFront/S3   │
│  (React)    │      (React App)     │  (Frontend)      │
└─────────────┘                      └──────────────────┘
         │                                 │
         │ REST + Socket.io                │ CORS
         ▼                                 ▼
┌─────────────────────────────────────────────────────┐
│           Application Load Balancer (ALB)           │
│              HTTPS:443 / HTTP:80                    │
└─────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────┐
│         ECS Fargate (Node.js + Express)             │
│  • Socket.io WebSocket server                       │
│  • REST API                                         │
│  • Prisma ORM                                       │
└─────────────────────────────────────────────────────┘
         │
    ┌────┴────┐
    ▼         ▼
┌─────────┐ ┌──────────────┐
│ RDS     │ │ ElastiCache  │
│ Postgres│ │   Redis      │
│ (DB)    │ │ (Cache/PubSub)│
└─────────┘ └──────────────┘
```

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| **Frontend** | React 18, Vite, TypeScript, Socket.io-client |
| **Charts** | Custom SVG candlestick & line components |
| **Backend** | Node.js, Express 4, TypeScript |
| **Real-time** | Socket.io 4 |
| **Database** | PostgreSQL + Prisma ORM |
| **Cache** | Redis (ElastiCache) — optional |
| **Auth** | JWT + HTTP-only cookies + bcryptjs |
| **Infrastructure** | AWS ECS Fargate, RDS, S3, CloudFront, Route 53, ACM |

---

## Project Structure

```
TickerDeck/
├── apps/
│   ├── server/                 # Node.js + Express backend
│   │   ├── src/
│   │   │   ├── auth/           # JWT, password hashing, cookies
│   │   │   ├── cache/          # Redis cache layer
│   │   │   ├── config.ts       # Environment config (Zod)
│   │   │   ├── context.ts      # App context (store, service, config)
│   │   │   ├── domain/         # Domain types & enums
│   │   │   ├── market/         # Market data providers (Yahoo, Dhan, Upstox)
│   │   │   ├── realtime/       # Socket.io gateway & event bus
│   │   │   ├── routes/         # REST API routes (auth, market, stocks, dashboard, watchlists)
│   │   │   ├── store/          # Data store abstraction (Prisma, JSON, Memory)
│   │   │   ├── time/           # IST timezone helpers
│   │   │   └── utils/          # Errors, logging, rate limiting
│   │   ├── prisma/
│   │   │   └── schema.prisma   # Database schema
│   │   ├── Dockerfile          # Backend container
│   │   ├── tsup.config.ts      # Build config
│   │   └── package.json
│   └── web/                    # React + Vite frontend
│       ├── src/
│       │   ├── App.tsx         # Main app (auth + dashboard + socket)
│       │   ├── components/     # Charts, candle-builder
│       │   ├── index.css       # Styles
│       │   ├── index.html      # Entry HTML (with favicon)
│       │   ├── main.tsx        # React entry
│       │   └── types.ts        # Frontend TypeScript types
│       ├── vite.config.ts
│       └── package.json
├── Dockerfile                  # Root Dockerfile
├── dockerignore
├── package.json                # Workspace root (concurrently)
├── tsconfig.base.json
└── README.md
```

---

## Prerequisites

- **Node.js** ≥ 20
- **npm** or **yarn**
- **Docker** (for containerized deployment)
- **AWS CLI** configured (for AWS deployment)
- **PostgreSQL** database (local or RDS)
- **Redis** (optional, for caching/pub-sub)

---

## Local Development Setup

### 1. Clone the repository

```bash
git clone https://github.com/SakshamDevloper/TickerDeck.git
cd TickerDeck
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment

Copy the example environment file:

```bash
cp .env.example .env
```

Edit `.env` with your settings:

```env
NODE_ENV=development
PORT=4000
FRONTEND_ORIGIN=http://localhost:3000,http://localhost:3001
LOG_LEVEL=debug

# Auth — change this in production!
JWT_SECRET=your-32-char-min-secret-key-here

# Database (PostgreSQL)
DATABASE_URL=postgresql://postgres:password@localhost:5432/tickerdeck?schema=public

# Redis (optional)
# REDIS_URL=redis://localhost:6379

# Market data provider: demo | dhan | upstox | yahoo
MARKET_DATA_PROVIDER=yahoo
ALLOW_DEMO_IN_PRODUCTION=false

# DhanHQ (requires Data API subscription)
# DHAN_CLIENT_ID=your_client_id
# DHAN_ACCESS_TOKEN=your_access_token

# Upstox (requires OAuth access token)
# UPSTOX_ACCESS_TOKEN=your_access_token

MARKET_TIMEZONE=Asia/Kolkata
TICK_BROADCAST_MS=1000
STALE_QUOTE_MS=45000
MAX_DASHBOARD_STOCKS=120
SEED_DASHBOARD_SYMBOLS=RELIANCE,TCS,INFY
DATA_DIR=./data
SENTRY_DSN=
```

### 4. Set up the database

Start PostgreSQL locally, then run:

```bash
# Generate Prisma client
npm run db:generate

# Push schema to database
npm run db:push

# Or run migrations (if you have migration files)
npm run db:migrate
```

### 5. Run in development

```bash
npm run dev
```

This starts both backend (port 4000) and frontend (port 3000) concurrently.

- **Frontend:** http://localhost:3000
- **Backend API:** http://localhost:4000
- **WebSocket:** ws://localhost:4000/socket.io

### 6. Build for production

```bash
npm run build
```

---

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `PORT` | No | `4000` | Backend port |
| `FRONTEND_ORIGIN` | No | `http://localhost:3000` | Comma-separated allowed CORS origins |
| `JWT_SECRET` | Yes | — | Minimum 32 chars in production |
| `DATABASE_URL` | No | — | PostgreSQL connection string |
| `REDIS_URL` | No | — | Redis connection (optional) |
| `MARKET_DATA_PROVIDER` | No | `demo` | `demo`, `dhan`, `upstox`, `yahoo` |
| `ALLOW_DEMO_IN_PRODUCTION` | No | `false` | Allow demo data in production |
| `DHAN_CLIENT_ID` | No | — | DhanHQ client ID |
| `DHAN_ACCESS_TOKEN` | No | — | DhanHQ access token (24h expiry) |
| `UPSTOX_ACCESS_TOKEN` | No | — | Upstox OAuth access token |
| `MARKET_TIMEZONE` | No | `Asia/Kolkata` | Market timezone |
| `TICK_BROADCAST_MS` | No | `1000` | Tick broadcast interval (ms) |
| `STALE_QUOTE_MS` | No | `45000` | Stale quote threshold (ms) |
| `MAX_DASHBOARD_STOCKS` | No | `120` | Max stocks per dashboard |
| `SEED_DASHBOARD_SYMBOLS` | No | `RELIANCE,TCS,INFY` | Default symbols |
| `DATA_DIR` | No | `./data` | Local data directory |
| `SENTRY_DSN` | No | — | Sentry error monitoring |

---

## Database Setup

The project uses **Prisma ORM** with **PostgreSQL**.

### Schema Overview

Key models:
- **User** — Authentication (email, password hash)
- **Instrument** — Stock instruments (symbol, company name, exchange)
- **Dashboard** — User dashboards (name, layout)
- **DashboardStock** — Stocks on dashboards (chart type, timeframe, position)
- **Watchlist** — User watchlists
- **WatchlistStock** — Stocks in watchlists
- **ChartPreference** — User chart preferences

### Commands

```bash
# Generate Prisma client
npm run db:generate

# Push schema to DB (development)
npm run db:push

# Run migrations (production)
npm run db:migrate

# Reset database (development only)
npx prisma migrate reset
```

---

## AWS Deployment Guide

TickerDeck is designed to deploy on AWS using only AWS services (no domain required for basic deployment).

### Architecture (AWS-only)

| Component | AWS Service |
|-----------|-------------|
| DNS | Route 53 (optional, for custom domain) |
| SSL Certificate | ACM (requires domain) |
| Frontend | S3 + CloudFront |
| Backend | ECS Fargate + Application Load Balancer |
| Container Registry | ECR |
| Database | RDS PostgreSQL |
| Cache | ElastiCache Redis (optional) |
| Secrets | Secrets Manager / Parameter Store |

### Step-by-Step Deployment

#### 1. Configure AWS CLI

```bash
aws configure
# Enter your Access Key ID, Secret Access Key, region (e.g., ap-southeast-2), and output format
```

#### 2. Create RDS PostgreSQL

```bash
aws rds create-db-instance \
  --db-instance-identifier tickerdeck-db \
  --db-instance-class db.t3.micro \
  --engine postgres \
  --master-username postgres \
  --master-user-password <your-password> \
  --allocated-storage 20 \
  --publicly-accessible \
  --db-name tickerdeck \
  --region ap-southeast-2
```

Wait for it to become available (~10 minutes), then get the endpoint:

```bash
aws rds describe-db-instances --db-instance-identifier tickerdeck-db \
  --query 'DBInstances[0].Endpoint.Address' --output text
```

#### 3. Create Security Group Rule for RDS

```bash
aws ec2 authorize-security-group-ingress \
  --group-id <rds-security-group-id> \
  --protocol tcp --port 5432 --cidr 0.0.0.0/0
```

#### 4. Run Prisma Migrations

Create a temporary `.env` in `apps/server/` with your RDS `DATABASE_URL`, then:

```bash
cd apps/server
npm install
npx prisma migrate deploy
npx prisma generate
```

#### 5. Build and Push Backend to ECR

```bash
# Login to ECR
aws ecr get-login-password --region ap-southeast-2 | \
  docker login --username AWS --password-stdin <account-id>.dkr.ecr.ap-southeast-2.amazonaws.com

# Create repository
aws ecr create-repository --repository-name tickerdeck-server --region ap-southeast-2

# Build image
docker build -t tickerdeck-server -f apps/server/Dockerfile .

# Tag and push
docker tag tickerdeck-server:latest <account-id>.dkr.ecr.ap-southeast-2.amazonaws.com/tickerdeck-server:latest
docker push <account-id>.dkr.ecr.ap-southeast-2.amazonaws.com/tickerdeck-server:latest
```

#### 6. Create ECS Cluster

```bash
aws ecs create-cluster --cluster-name tickerdeck-cluster --region ap-southeast-2
```

#### 7. Create IAM Execution Role

```bash
aws iam create-role --role-name ecsTaskExecutionRole \
  --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]}'

aws iam attach-role-policy --role-name ecsTaskExecutionRole \
  --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy
```

#### 8. Register Task Definition

Create `task-def.json` (see example in repo root), then:

```bash
aws logs create-log-group --log-group-name ecs-tickerdeck-server --region ap-southeast-2

aws ecs register-task-definition --cli-input-json file://task-def.json --region ap-southeast-2
```

#### 9. Create VPC, Subnets, Security Group

Get default VPC and subnets, create a security group allowing port 4000.

#### 10. Create ECS Service

```bash
aws ecs create-service \
  --cluster tickerdeck-cluster \
  --service-name tickerdeck-server \
  --task-definition tickerdeck-server \
  --desired-count 1 \
  --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[subnet-1,subnet-2],securityGroups=[sg-xxx],assignPublicIp=ENABLED}" \
  --region ap-southeast-2
```

#### 11. Create Application Load Balancer

Create an ALB with listener on port 80/443 targeting the ECS service on port 4000.

#### 12. Deploy Frontend to S3 + CloudFront

```bash
cd apps/web
npm install
npm run build

aws s3 mb s3://tickerdeck-web-frontend-<unique-name> --region ap-southeast-2
aws s3 website s3://<bucket-name> --index-document index.html
aws s3 sync dist s3://<bucket-name> --delete
aws s3api put-bucket-policy --bucket <bucket-name> --policy '{"Version":"2012-10-17","Statement":[{"Sid":"PublicReadGetObject","Effect":"Allow","Principal":"*","Action":"s3:GetObject","Resource":"arn:aws:s3:::<bucket-name>/*"}]}'
```

Disable S3 Block Public Access if needed:

```bash
aws s3api put-public-access-block --bucket <bucket-name> \
  --public-access-block-configuration "BlockPublicAcls=false,IgnorePublicAcls=false,BlockPublicPolicy=false,RestrictPublicBuckets=false"
```

Optionally create a CloudFront distribution for HTTPS (requires ACM certificate + domain).

### 13. Get Live URLs

- **Frontend:** `http://<bucket-name>.s3-website-<region>.amazonaws.com`
- **Backend API:** `http://<alb-dns-name>:4000` or `http://<ecs-task-public-ip>:4000`

---

## Authentication

TickerDeck uses email/password authentication with JWT stored in HTTP-only cookies.

### Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/auth/register` | POST | Create new account |
| `/api/auth/login` | POST | Sign in (returns JWT cookie) |
| `/api/auth/logout` | POST | Sign out (clears cookie) |
| `/api/auth/me` | GET | Get current user (requires auth) |

### Registration

```json
POST /api/auth/register
{
  "email": "user@example.com",
  "password": "securepassword123"
}
```

### Login

```json
POST /api/auth/login
{
  "email": "user@example.com",
  "password": "securepassword123"
}
```

### Demo Account

For testing without registering:
- **Email:** `demo@tickerdeck.local`
- **Password:** `demo1234`

### Auto-Save

- Email and password are saved to browser `localStorage` for convenience
- Dashboard stocks are saved to PostgreSQL per user
- On login, the user's saved dashboard is automatically loaded

---

## API Endpoints

### Market Data

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/api/market/status` | GET | No | Get market open/closed status |
| `/api/market/config` | GET | No | Get provider config & timeframes |
| `/api/config` | GET | No | Get server config |
| `/api/health` | GET | No | Health check |

### Stocks

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/api/stocks/:symbol/history` | GET | No | Get historical candles |
| `/api/stocks/search` | GET | No | Search instruments |

### Dashboard (Auth Required)

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/api/dashboard` | GET | Yes | Get user dashboard with stocks |
| `/api/dashboard/stocks` | POST | Yes | Add stock to dashboard |
| `/api/dashboard/stocks/:id` | PUT | Yes | Update stock (chart type, timeframe) |
| `/api/dashboard/stocks/:id` | DELETE | Yes | Remove stock from dashboard |
| `/api/dashboard/layout` | PUT | Yes | Update dashboard layout |

### Watchlists (Auth Required)

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/api/watchlists` | GET | Yes | Get user watchlists |
| `/api/watchlists` | POST | Yes | Create watchlist |
| `/api/watchlists/:id` | DELETE | Yes | Delete watchlist |

---

## Market Data Providers

| Provider | Cost | Data Type | Setup |
|----------|------|-----------|-------|
| **Demo** | Free | Simulated | Default, labeled "DEMO" |
| **Yahoo** | Free | Delayed/Real-time | No API key needed |
| **DhanHQ** | Paid (subscription) | Real-time NSE | Requires Data API subscription |
| **Upstox** | Paid (subscription) | Real-time NSE | Requires OAuth access token |

### Configure Provider

```env
MARKET_DATA_PROVIDER=dhan
DHAN_CLIENT_ID=your_client_id
DHAN_ACCESS_TOKEN=your_24h_token
ALLOW_DEMO_IN_PRODUCTION=false
```

> ⚠️ DhanHQ access tokens expire every 24 hours. Upstox tokens expire daily. You must rotate them.

---

## Troubleshooting

### Socket connection fails

1. Verify backend is running: `curl http://<alb-ip>:4000/`
2. Check security group allows port 4000
3. Verify `FRONTEND_ORIGIN` includes your frontend URL
4. Check browser console for CORS errors

### Blank page after login

1. Hard refresh (Ctrl + F5)
2. Clear browser `localStorage`: `localStorage.clear()`
3. Check backend `/api/auth/me` endpoint returns user
4. Verify cookies are being sent (`credentials: "include"`)

### No market data showing

1. Check if market is open (NSE: 9:15 AM – 3:30 PM IST)
2. Verify `MARKET_DATA_PROVIDER` is set correctly
3. Check backend logs: `aws logs get-log-events --log-group-name ecs-tickerdeck-server`
4. Ensure RDS security group allows port 5432 from ECS

### Database connection fails

1. Verify RDS instance is `available`
2. Check security group allows port 5432
3. Verify `DATABASE_URL` is correct in ECS task definition
4. Run `npx prisma migrate deploy` against RDS

### Build fails

1. Ensure Node.js ≥ 20
2. Run `npm install` in workspace root and both `apps/server` and `apps/web`
3. Check `tsup` build output for TypeScript errors

---

## Security

### Current Limitations (No Domain)

- **HTTP only** — Without a custom domain, AWS ACM cannot issue free SSL certificates
- **S3 website endpoint** — Publicly accessible via HTTP
- **ALB** — Can be configured for HTTP or HTTPS (HTTPS requires ACM cert + domain)

### Recommendations for Production

1. **Buy a domain** (~$10-15/year) in Route 53
2. **Request ACM certificate** (free) for `*.yourdomain.com`
3. **Create CloudFront distribution** with ACM certificate
4. **Update Socket.io URL** to `wss://yourdomain.com`
5. **Update API base URL** to `https://yourdomain.com`
6. **Restrict security groups** — Don't leave port 4000 open to `0.0.0.0/0`
7. **Rotate JWT_SECRET** regularly
8. **Enable RDS encryption** and backup retention

---

## License

MIT License — see [LICENSE](LICENSE) for details.

---

## Support

For issues or feature requests, open a GitHub issue at:  
https://github.com/SakshamDevloper/TickerDeck/issues

---

**Built with ❤️ by Saksham**

*TickerDeck — Real-time NSE market monitoring made simple.*
