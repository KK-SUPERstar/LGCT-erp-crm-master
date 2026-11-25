import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 部署产物：standalone 自包含服务，便于以单 Node 进程上线
  output: "standalone",
  // 关闭实验性特性：cacheComponents 会引入「instant navigation」校验，
  // 对依赖客户端登录态/客户端 fetch 的 ERP 后台页面不适用，统一关闭。
  cacheComponents: false,
  partialPrefetching: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
