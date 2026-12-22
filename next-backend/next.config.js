/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  // 纯 API 后端，不需要页面渲染的某些优化
  output: 'standalone',
};

module.exports = nextConfig;
