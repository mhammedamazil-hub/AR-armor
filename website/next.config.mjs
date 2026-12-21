/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  // GitHub Pages serves static files only -> emit a fully static export.
  // CI sets NEXT_PUBLIC_BASE_PATH=/<repo> (project pages live under a
  // sub-path); local builds leave it unset so the app is served at "/".
  output: "export",
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",
  // GH Pages: emit /cpp as cpp/index.html (a stray cpp.html next to a cpp/
  // directory makes Pages 404 the route)
  trailingSlash: true,
  // Large static assets (armour.glb) are served from /public as-is.
};

export default nextConfig;
