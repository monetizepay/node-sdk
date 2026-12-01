// Checks the SDK against the API's OpenAPI document:
// 1. every request the SDK sends is an operation the document has, with the same method;
// 2. the SDK sends an Idempotency-Key exactly where the document declares one;
// 3. the fields of the main object types match the document's schemas.
// Default: the snapshot in scripts/openapi.snapshot.json. `--live` reads
// https://api.monetize.pay/openapi.json instead (a public document; no key is sent).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MonetizePay } from '../dist/esm/index.js';
import { routes } from '../test/routes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const live = process.argv.includes('--live');
const doc = live
  ? await (await fetch('https://api.monetize.pay/openapi.json', { redirect: 'error' })).json()
  : JSON.parse(readFileSync(join(root, 'scripts', 'openapi.snapshot.json'), 'utf8'));
const problems = [];

const operations = [];
for (const [template, ops] of Object.entries(doc.paths)) {
  const pattern = new RegExp(`^${template.replace(/\{[^}]+\}/g, '[^/]+')}$`);
  for (const [method, op] of Object.entries(ops)) {
    if (!['get', 'post', 'patch', 'delete', 'put'].includes(method)) continue;
    const keyed = (op.parameters ?? []).some((p) => p.in === 'header' && p.name === 'Idempotency-Key');
    operations.push({ template, pattern, method: method.toUpperCase(), keyed });
  }
}

for (const [name, run, , , , object] of routes) {
  const sent = [];
  const fetch = async (url, init) => {
    sent.push({ url: new URL(url), method: init.method, keyed: Boolean(init.headers['Idempotency-Key']) });
    const body = { object, id: 'x_1', platform_reference: 'ord_1', amount_cents: 100, data: [], has_more: false, next_cursor: null };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  await run(new MonetizePay('zp_test_check', { fetch, maxRetries: 0 }));
  for (const request of sent) {
    const op = operations.find((o) => o.method === request.method && o.pattern.test(request.url.pathname));
    if (!op) problems.push(`${name}: ${request.method} ${request.url.pathname} is not in the document`);
    else if (op.keyed !== request.keyed) problems.push(`${name}: sends a key=${request.keyed}, document declares one=${op.keyed} (${op.template})`);
  }
}

// Object fields: interface in src/types.ts -> schema in the document.
const types = readFileSync(join(root, 'src', 'types.ts'), 'utf8');
function fields(name) {
  const m = new RegExp(String.raw`(?:export )?interface ${name}(?:<[^{]*>)?(?: extends (\w+))? \{([\s\S]*?)\n\}`).exec(types);
  if (!m) throw new Error(`no interface ${name}`);
  const own = [...m[2].matchAll(/^ {2}(\w+)\??:/gm)].map((x) => x[1]);
  return m[1] ? [...fields(m[1]), ...own] : own;
}
// Fields left out on purpose (Stripe-compatibility switches; not part of this library).
const OMITTED = new Set(['stripe_signature_header', 'stripe_compatible_payload', 'api_version', 'stripe_id', 'billing_details',
  // Billing (test clocks) comes in 0.2.0.
  'test_clock']);
const pairs = {
  Payment: 'PaymentOut', Refund: 'RefundOut', Merchant: 'MerchantOut', Terminal: 'TerminalOut',
  Customer: 'CustomerOut', PaymentMethod: 'PaymentMethodOut', Event: 'EventOut', Delivery: 'DeliveryOut',
  WebhookEndpoint: 'WebhookEndpointOut', WebhookEndpointWithSecret: 'WebhookEndpointCreated', Platform: 'PlatformOut',
  CollectConfig: 'CollectConfigOut', PartialApproval: 'PartialApprovalOut', ProcessorConnection: 'ProcessorConnectionOut',
  PaymentCreateParams: null, MerchantCreateParams: 'MerchantCreate', TerminalCreateParams: 'TerminalCreate',
  CustomerCreateParams: 'CustomerCreate', PaymentMethodCreateParams: 'PaymentMethodCreate',
  WebhookEndpointCreateParams: 'WebhookCreate', WebhookEndpointUpdateParams: 'WebhookUpdate',
};
const schemas = doc.components.schemas;
for (const [iface, schemaName] of Object.entries(pairs)) {
  if (!schemaName) continue;
  const schema = schemas[schemaName];
  if (!schema) { problems.push(`schema ${schemaName} is gone`); continue; }
  const ours = new Set(fields(iface));
  const theirs = new Set(Object.keys(schema.properties ?? {}).filter((f) => !OMITTED.has(f) || ours.has(f)));
  for (const f of theirs) if (!ours.has(f)) problems.push(`${iface} lacks ${schemaName}.${f}`);
  for (const f of ours) if (!(schema.properties ?? {})[f]) problems.push(`${iface}.${f} is not in ${schemaName}`);
}
// Payment create: the union of the three method shapes against PaymentCreate.
const create = new Set([...fields('TerminalPaymentCreateParams'), ...fields('KeyedPaymentCreateParams'), ...fields('CardOnFilePaymentCreateParams')]);
for (const f of Object.keys(schemas.PaymentCreate.properties)) if (!create.has(f)) problems.push(`payment create lacks ${f}`);
for (const f of create) if (!schemas.PaymentCreate.properties[f]) problems.push(`payment create field ${f} is not in PaymentCreate`);

const version = doc.info?.version;
if (problems.length) {
  console.error(`OpenAPI ${version} (${live ? 'live' : 'snapshot'}): ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`OpenAPI ${version} (${live ? 'live' : 'snapshot'}): ${routes.length} routes and ${Object.keys(pairs).length} types match`);
