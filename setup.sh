#!/bin/bash
# setup.sh — Run once on Day 1
set -e

echo "🚀 FlowTask Day 1 Setup (Next.js)"
echo "==================================="

echo ""
echo "📦 Backend dependencies..."
cd backend && npm install && cd ..

echo ""
echo "📦 Frontend dependencies..."
cd frontend && npm install && cd ..

if [ ! -f backend/.env ]; then
  echo ""
  echo "📝 Creating backend/.env..."
  cp backend/.env.example backend/.env
  echo "   ⚠️  Add your ANTHROPIC_API_KEY to backend/.env"
fi

#echo ""
#echo "🐘 Starting Postgres + pgvector..."
#docker compose up -d
#sleep 4

echo ""
echo "🔧 Generating Prisma client + running migrations..."
cd backend
npx prisma generate
npx prisma migrate dev --name init
cd ..

echo ""
echo "✅ Done!"
echo ""
echo "Next steps:"
echo "  1. Edit backend/.env  →  add ANTHROPIC_API_KEY"
echo "  2. Terminal 1: cd backend && npm run dev   (port 3001)"
echo "  3. Terminal 2: cd frontend && npm run dev  (port 3000)"
echo "  4. Open: http://localhost:3000"
echo "  5. Health: http://localhost:3001/api/health"
echo ""
echo "Kilocode:"
echo "  1. Install 'Kilocode' extension in VS Code"
echo "  2. Open this folder in VS Code"
echo "  3. Kilocode will read .kilocode/memory.md automatically"
