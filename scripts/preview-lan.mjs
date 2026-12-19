import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { preview } from 'vite'

// Phones must measure over https. WebKit runs scripts and WebAssembly far
// slower on insecure pages such as http://10.x, which distorts every timing.
// The Surge script accepts list requests only from these private ranges.
const lan = Object.values(networkInterfaces()).flat()
  .filter(address => address?.family === 'IPv4' && !address.internal)
  .map(address => address.address)
  .filter(ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
if (!existsSync('dist-pages/index.html')) throw Error('先运行 pnpm run build')

const dir = join('node_modules', '.cache', 'lan-https')
const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem'), names = join(dir, 'names')
const subject = ['DNS:localhost', ...lan.map(ip => `IP:${ip}`)].join(',')
if (!existsSync(cert) || !existsSync(names) || readFileSync(names, 'utf8') !== subject) {
  mkdirSync(dir, { recursive: true })
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365',
    '-subj', '/CN=redditMatrix LAN', '-addext', `subjectAltName=${subject}`, '-keyout', key, '-out', cert], { stdio: 'ignore' })
  writeFileSync(names, subject)
}

const port = 4443
await preview({
  mode: 'production',
  logLevel: 'warn',
  preview: { host: true, port, strictPort: true, https: { key: readFileSync(key), cert: readFileSync(cert) } }
})
console.log('手机与本机连同一网络，打开（版块换成实际名字）：')
for (const ip of lan) console.log(`  https://${ip}:${port}/redditMatrix/r/pics?debug=1`)
console.log('Safari 提示「此连接非私人连接」时，点「显示详细信息」→「访问此网站」。Ctrl+C 停止。')
