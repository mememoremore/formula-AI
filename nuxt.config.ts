import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export default defineNuxtConfig({
  modules: ['@nuxt/eslint'],
  compatibilityDate: '2026-10-20',
  devtools: { enabled: false },
  nitro: {
    externals: {
      external: ['@mathjax/src', '@mathjax/mathjax-newcm-font'],
      // MathJax loads local font ranges dynamically; static tracing cannot see every range.
      traceInclude: [
        '@mathjax/src/package.json',
        '@mathjax/mathjax-newcm-font/package.json',
        ...readdirSync(
          new URL('./node_modules/@mathjax/mathjax-newcm-font/mjs/', import.meta.url),
          {
            recursive: true,
            encoding: 'utf8',
          },
        )
          .filter((path) => path.endsWith('.js'))
          .map((path) =>
            fileURLToPath(
              new URL(
                './node_modules/@mathjax/mathjax-newcm-font/mjs/' + path.replaceAll('\\', '/'),
                import.meta.url,
              ),
            ),
          ),
      ],
    },
  },
  css: ['katex/dist/katex.min.css', '~/assets/css/main.css'],
  typescript: { strict: true },
  vite: {
    optimizeDeps: { include: ['@lucide/vue', 'katex', 'better-auth/vue'] },
    server: {
      allowedHosts: process.env.FORMULA_METRICS_ENABLED === 'true' ? ['host.docker.internal'] : [],
    },
  },
  runtimeConfig: {
    // Private fields are only readable by server routes. Never move keys into public.
    databaseUrl: '',
    authSecret: '',
    authBaseUrl: '',
    storageEndpoint: '',
    storageRegion: 'us-east-1',
    storageBucket: '',
    storageAccessKeyId: '',
    storageSecretAccessKey: '',
    recognitionServiceUrl: '',
    recognitionApiKey: '',
    recognitionProvider: 'mock',
    aiApiKey: '',
    aiProvider: 'mock',
    aiModel: 'deepseek-flash',
    aiBaseUrl: 'https://api.deepseek.com',
    recognitionDailyLimit: 50,
    chatDailyLimit: 30,
    exportDailyLimit: 20,
    public: { appName: '墨析', observabilityEnabled: false },
  },
  app: {
    head: {
      title: '墨析 · 让每一个手写公式都能被理解',
      htmlAttrs: { lang: 'zh-CN' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'description', content: '识别、整理与理解你的数学公式。墨析 开发预览。' },
        { name: 'theme-color', content: '#f6f7fc' },
      ],
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    },
  },
})
