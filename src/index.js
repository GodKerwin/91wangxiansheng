export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname.startsWith("wxq.")) {
      if (url.pathname === "/" || url.pathname === "/index.html") {
        url.pathname = "/wxq/";
        return env.ASSETS.fetch(new Request(url, request));
      }
    }
    return env.ASSETS.fetch(request);
  },
};
