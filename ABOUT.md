# About TickerDeck

## Project Description

**TickerDeck** is a real-time multi-stock market monitoring dashboard for NSE (National Stock Exchange, India). It provides live stock quotes, interactive candlestick and line charts, persistent user dashboards, and secure authentication — all deployed on AWS.

## Key Features

- **Real-time Market Data** — WebSocket-powered live stock quotes via Socket.io
- **Interactive Charts** — Candlestick and line views with volume, hover OHLCV
- **User Authentication** — Email/password signup/login with JWT + HTTP-only cookies
- **Persistent Dashboards** — Save stocks, chart types, and timeframes per user (PostgreSQL + Prisma)
- **Auto-save** — Dashboard state saved to database; restored on login
- **Multi-page Dashboard** — 10 pages covering 80+ NSE instruments
- **Market Status** — Live/Closed/Pre-open indicator with IST clock
- **Stale Data Detection** — Badges shown when quotes are outdated
- **Demo Mode** — Simulated data for testing without API keys
- **Responsive UI** — Dark theme, works on desktop and mobile

## Live Demo

- **Frontend:** `https://d2efqmpd42d0kk.cloudfront.net` (HTTPS via AWS CloudFront)
- **Backend API:** `http://13.236.84.160:4000` (ECS Fargate + ALB)
- **Database:** RDS PostgreSQL

## Login Credentials (Demo)

| Field | Value |
|-------|-------|
| Email | `demo@tickerdeck.local` |
| Password | `demo1234` |

Or register your own account.

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | React 18, Vite, TypeScript, Socket.io-client |
| Backend | Node.js, Express 4, TypeScript |
| Real-time | Socket.io 4 |
| Database | PostgreSQL + Prisma ORM |
| Cache | Redis (ElastiCache) — optional |
| Infrastructure | AWS ECS Fargate, RDS, S3, CloudFront, Route 53, ACM |

## Deployment

TickerDeck is deployed entirely on AWS:
- **Frontend:** S3 + CloudFront (free HTTPS via `*.cloudfront.net`)
- **Backend:** ECS Fargate + Application Load Balancer
- **Container Registry:** ECR
- **Database:** RDS PostgreSQL
- **DNS:** Route 53

## Repository

- **GitHub:** https://github.com/SakshamDevloper/TickerDeck
- **Owner:** Saksham Sethi (@SakshamDevloper)

## License

MIT License

---

> ⚠️ **Note:** Default configuration uses Yahoo Finance demo/simulated data labeled "DEMO". For real NSE live data, integrate DhanHQ or Upstox API tokens.
