/** @type {import('next').NextConfig} */
const nextConfig = {
  // Proxy /api calls to the Express backend
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: 'http://localhost:3001/api/:path*',
      },
    ];
  },
};

export default nextConfig;
