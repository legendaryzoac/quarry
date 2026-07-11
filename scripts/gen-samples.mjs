// Deterministic sample-dataset generator. Regenerate with: node scripts/gen-samples.mjs
// Output lands in web/public/samples/ and is committed — the script exists so the
// data can be tweaked and rebuilt, not because it runs at build time.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/public/samples')
mkdirSync(OUT, { recursive: true })

// mulberry32 — tiny deterministic PRNG so the samples never churn in git
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rand = rng(20260711)
const pick = (arr) => arr[Math.floor(rand() * arr.length)]
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1))
const round2 = (x) => Math.round(x * 100) / 100

function csv(rows) {
  const esc = (v) =>
    typeof v === 'string' && /[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : String(v)
  const header = Object.keys(rows[0]).join(',')
  return header + '\n' + rows.map((r) => Object.values(r).map(esc).join(',')).join('\n') + '\n'
}

// ---------------------------------------------------------------- products
const CATEGORIES = {
  'Climbing Gear': ['Cam Set', 'Quickdraw', 'Belay Device', 'Chalk Bag', 'Crash Pad', 'Harness', 'Rope 60m', 'Helmet'],
  'Camp Kitchen': ['Stove', 'Cook Set', 'French Press', 'Spork Pack', 'Cooler 20L', 'Water Filter'],
  Shelter: ['Tent 2P', 'Tent 4P', 'Tarp', 'Bivy Sack', 'Hammock', 'Groundsheet'],
  Apparel: ['Rain Shell', 'Down Jacket', 'Trail Pants', 'Wool Base Layer', 'Sun Hoodie', 'Gaiters'],
  Navigation: ['Compass', 'GPS Beacon', 'Topo Map Pack', 'Altimeter Watch'],
}
const BRANDS = ['Cairn', 'Talus', 'Scree & Co', 'North Fork', 'Bergwerk', 'Moraine']

const products = []
let pid = 1
for (const [category, names] of Object.entries(CATEGORIES)) {
  for (const base of names) {
    const cost = round2(int(8, 240) + rand())
    products.push({
      product_id: pid++,
      name: `${pick(BRANDS)} ${base}`,
      category,
      cost,
      list_price: round2(cost * (1.4 + rand() * 1.1)),
    })
  }
}
writeFileSync(path.join(OUT, 'products.csv'), csv(products))

// ---------------------------------------------------------------- customers
const FIRST = ['Ada', 'Bram', 'Cleo', 'Dmitri', 'Esme', 'Farid', 'Greta', 'Hugo', 'Iris', 'Jonas', 'Kira', 'Liam', 'Mona', 'Nils', 'Opal', 'Priya', 'Quentin', 'Rosa', 'Silas', 'Tessa', 'Umar', 'Vera', 'Wes', 'Xenia', 'Yara', 'Zeno']
const LAST = ['Alvarez', 'Brandt', 'Chen', 'Dupont', 'Eriksen', 'Fontaine', 'Garcia', 'Haugen', 'Ivanov', 'Jansen', 'Kimura', 'Lindqvist', 'Moreau', 'Novak', 'Okafor', 'Petrov', 'Quiroga', 'Rossi', 'Sato', 'Tanaka', 'Ueda', 'Vasquez', 'Weber', 'Yilmaz', 'Zhang']
const CITIES = [
  ['Seattle', 'United States'], ['Denver', 'United States'], ['Portland', 'United States'],
  ['Vancouver', 'Canada'], ['Calgary', 'Canada'], ['Oslo', 'Norway'], ['Bergen', 'Norway'],
  ['Munich', 'Germany'], ['Innsbruck', 'Austria'], ['Chamonix', 'France'], ['Geneva', 'Switzerland'],
  ['Queenstown', 'New Zealand'], ['Sapporo', 'Japan'], ['Boulder', 'United States'], ['Zermatt', 'Switzerland'],
]
const SEGMENTS = ['hobbyist', 'hobbyist', 'hobbyist', 'enthusiast', 'enthusiast', 'guide']

const dateStr = (d) => d.toISOString().slice(0, 10)
const START = Date.UTC(2023, 0, 1)

const customers = []
for (let i = 1; i <= 300; i++) {
  const first = pick(FIRST)
  const last = pick(LAST)
  const [city, country] = pick(CITIES)
  customers.push({
    customer_id: i,
    name: `${first} ${last}`,
    email: `${first.toLowerCase()}.${last.toLowerCase()}${int(1, 99)}@example.com`,
    city,
    country,
    segment: pick(SEGMENTS),
    signup_date: dateStr(new Date(START + int(0, 700) * 86400000)),
  })
}
writeFileSync(path.join(OUT, 'customers.csv'), csv(customers))

// ---------------------------------------------------------------- orders
const CHANNELS = ['web', 'web', 'web', 'store', 'phone']
const orders = []
for (let i = 1; i <= 2500; i++) {
  const product = pick(products)
  const customer = pick(customers)
  const placed = new Date(
    Math.max(Date.parse(customer.signup_date), START) + int(0, 500) * 86400000,
  )
  const qty = int(1, 4)
  const discount = rand() < 0.25 ? pick([0.05, 0.1, 0.15, 0.2]) : 0
  orders.push({
    order_id: 10000 + i,
    customer_id: customer.customer_id,
    product_id: product.product_id,
    order_date: dateStr(placed),
    quantity: qty,
    unit_price: product.list_price,
    discount,
    channel: pick(CHANNELS),
    // ~4% of orders get refunded — gives the data a fun wrinkle to find
    refunded: rand() < 0.04,
  })
}
orders.sort((a, b) => (a.order_date < b.order_date ? -1 : 1))
writeFileSync(path.join(OUT, 'orders.csv'), csv(orders))

console.log(`wrote ${products.length} products, ${customers.length} customers, ${orders.length} orders to ${OUT}`)
